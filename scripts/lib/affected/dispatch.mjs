import {isTestBatch} from './batches.mjs';
import {admit} from './workers.mjs';
import {setTimeout as delay} from 'node:timers/promises';

// Unclassified commands are barriers. JVM batches write a shared target;
// read-only renderer groups use separate Vitest processes with result caching
// disabled. Nested workers consume the same budget.
function resources(step,serial) {
  // These workspace commands write only their own package. Dependencies
  // on upstream outputs are declared by proofPlan. Unknown scripts and all
  // shared Docker, database setup and fixture writers stay barriers.
  if(!serial&&step.tool==='pnpm'&&step.args[0]==='-C'&&step.args.length===3&&
    /^(packages\/(plugin-sdk|core|execution|cli)|apps\/(share-viewer|collaboration-runtime|desktop|runner-agent|admin-web))$/.test(step.args[1])&&
    /^(build|build:electron|typecheck|typecheck:vue|check:java-input-schema|check:java-sync-schema)$/.test(step.args[2]))
    return {cost:2,locks:['package:'+step.args[1]]};
  if(!serial && step.env?.APICC_BATCH_GROUP==='ordinary')
    return {cost:Number(step.env.APICC_BATCH_WORKERS),locks:[]};
  if(!serial && step.tool==='mvn'&&isTestBatch(step)&&
    !/Restart|Lifecycle|Timeout|Webhook|Worker|[pP]rocess|Real|Stress/.test(step.args.join(' ')))
    return {cost:2,locks:['server/target','database']};
  if(step.args[0]==='--test'&&step.env?.APICC_NODE_TEST_CONCURRENCY)
    return {cost:Number(step.env.APICC_NODE_TEST_CONCURRENCY),exclusive:true,locks:[]};
  return {cost:step.tool==='mvn'?2:1,exclusive:true,locks:[]};
}

export function dependencyGraph(steps,plan) {
  const active=new Set(steps.map(step=>plan.checks.indexOf(step)));
  if(active.has(-1)||active.size!==steps.length)throw Error('依赖计划的命令身份冲突');
  const graph=new Map();
  const serial=plan.workerPolicy?.schedule!=='auto';
  let lastBarrier;
  for(const step of steps) {
    const index=plan.checks.indexOf(step);
    const row=plan.proofPlan[index];
    if(!row||row.dependencies.some(i=>!Number.isInteger(i)||i<0||i>=index))throw Error('命令依赖成环或引用无效');
    const deps=new Set(row.dependencies.filter(i=>active.has(i)));
    if(lastBarrier!==undefined)deps.add(lastBarrier);
    const requirements=resources(step,serial);
    if(requirements.exclusive) {
      for(const key of graph.keys())deps.add(key);
      lastBarrier=index;
    }
    graph.set(index,{index,step,deps,...requirements});
  }
  return graph;
}

const flexibleStep=step=>step.env?.APICC_BATCH_GROUP==='ordinary'||!!step.env?.APICC_NODE_TEST_CONCURRENCY;
const halted=lease=>lease.cancelled()||lease.quarantine||lease.paused?.();

// A single busy interval can otherwise serialize an entire multi-file suite.
// Only reconsider CPU-only pressure while alone. Keep the lower grant unless
// two consecutive real samples allow the requested concurrency.
async function confirmCapacity(requested,initial,info,lease,sample,phase,pause) {
  if(requested<=1||!Number.isFinite(initial.busy)||initial.busy<.9||
     admit(requested,{...initial,busy:0}).workers<requested)
    return {sample:initial};
  const observation={phase,requested,initial,samples:[],recovered:false};
  (info.pressureChecks??=[]).push(observation);
  info.firstPressure??=initial;
  let current=initial,stable=0;
  while(observation.samples.length<3&&info.capacitySamples<60&&info.capacityWaitMs<120000){
    if(halted(lease))return null;
    const start=performance.now();
    info.capacitySamples++;
    await pause(Math.min(1000,120000-info.capacityWaitMs));
    info.capacityWaitMs+=performance.now()-start;
    if(halted(lease))return null;
    current=sample();
    observation.samples.push(current);
    const grant=admit(requested,current);
    if(grant.blocked||!Number.isFinite(current.busy)||admit(requested,{...current,busy:0}).workers<requested)break;
    stable=grant.workers===requested?stable+1:0;
    if(stable===2){
      observation.recovered=true;
      return {sample:current};
    }
  }
  return {sample:current,limit:1};
}

export async function startupAdmission(requested,budget,forced,initial,info,lease,sample,pause=delay) {
  const solo=info.dispatches.filter(d=>d.end===undefined).length===1;
  const check=!forced&&solo&&budget>=requested?
    await confirmCapacity(requested,initial,info,lease,sample,'startup',pause):{sample:initial};
  if(!check||halted(lease))return null;
  const grant={...admit(requested,check.sample,forced),sample:check.sample,requested};
  const cap=Math.min(budget,check.limit??requested);
  if(grant.workers>cap){
    grant.workers=cap;
    grant.reason=check.limit?'CPU 负载未稳定恢复':'同机并发配额';
    if(forced)grant.blocked=true;
  }
  return grant;
}

export async function dispatch(steps,plan,execute,lease,sample,pause=delay) {
  const graph=dependencyGraph(steps,plan);
  const pending=new Map(graph),running=new Map(),done=new Set(),errors=[];
  const info=plan.scheduling={peak:0,peakCost:0,dispatches:[],mode:plan.stopOnFailure?'stop':plan.forcedChecks.length?'repair':'collect'};
  let stopped=false,failed=false;
  const launch=(task,capacity)=>{
    pending.delete(task.index);
    const mark={index:task.index,start:Date.now(),capacity,cost:task.cost,usage:task.usage};
    info.dispatches.push(mark);
    const promise=Promise.resolve().then(()=>execute(task.step,lease.child(task.index),task.cost))
      .then(result=>({task,result}),error=>({task,error})).then(value=>{mark.end=Date.now();return value;});
    running.set(task.index,{task,promise});
    info.peak=Math.max(info.peak,running.size);
    info.peakCost=Math.max(info.peakCost,[...running.values()].reduce((n,v)=>n+v.task.cost,0));
  };
  info.capacityWaitMs=0;
  info.capacitySamples=0;
  scheduling: while((pending.size&&!stopped)||running.size) {
    try {
      if(halted(lease))stopped=true;
      if(!stopped&&pending.size){
        const waiting=plan.forcedChecks.filter(i=>graph.has(i)&&!done.has(i));
        const first=pending.values().next().value;
        const initial=sample();
        const check=!running.size&&!waiting.length&&flexibleStep(first.step)?
          await confirmCapacity(first.cost,initial,info,lease,sample,'dispatch',pause):{sample:initial};
        if(!check||halted(lease)){stopped=true;continue;}
        const spec=check.sample;
        const ceiling=Math.min(8,Math.max(1,spec.cpu-2));
        const grant=admit(ceiling,spec);
        if(check.limit)grant.workers=Math.min(grant.workers,check.limit);
        if(grant.blocked){
          plan.blocked.push(grant.reason);
          info.denied=spec;
          stopped=true;
          continue;
        }
        const ahead=new Set(waiting);
        for(const i of ahead)for(const dep of graph.get(i).deps)ahead.add(dep);
        for(const task of pending.values()){
          if(waiting.length&&!ahead.has(task.index)||[...task.deps].some(i=>!done.has(i)))continue;
          const live=[...running.values()].map(x=>x.task);
          if(live.length&&(task.exclusive||live.some(x=>x.exclusive||x.locks.some(k=>task.locks.includes(k)))||
            live.reduce((n,x)=>n+x.cost,task.cost)>grant.workers))continue;
          const flexible=!waiting.length&&flexibleStep(task.step);
          if(task.cost>grant.workers&&!flexible){
            // Never reserve above capacity. A temporary CPU spike alone can
            // clear. Bound the wait across the whole run and recheck the lease.
            if(!running.size&&Number.isFinite(spec.busy)&&spec.busy>=.9&&info.capacitySamples<60&&
                info.capacityWaitMs<120000&&admit(ceiling,{...spec,busy:0}).workers>=task.cost) {
              const start=performance.now();
              info.capacitySamples++;
              info.firstPressure??=spec;
              await pause(Math.min(2000,120000-info.capacityWaitMs));
              info.capacityWaitMs+=performance.now()-start;
              continue scheduling;
            }
            plan.blocked.push('资源预算不足以维持原并发或进程隔离');
            info.denied=spec;
            stopped=true;
            break;
          }
          launch({...task,usage:spec,cost:Math.min(task.cost,grant.workers)},grant.workers);
          if(task.exclusive||waiting.length)break;
        }
        if(!running.size&&!stopped)throw Error('命令依赖无法就绪');
      }
    } catch(e) {errors.push(e);stopped=true;}
    if(!running.size)break;
    const {task,result,error}=await Promise.race([...running.values()].map(x=>x.promise));
    running.delete(task.index);
    done.add(task.index);
    if(error){errors.push(error);stopped=true;continue;}
    if(result.stop)stopped=true;
    if(result.error||result.signal||result.status!==0){
      failed=true;
      info.firstFailureAt??=Date.now();
      if(result.error||result.signal||result.status!==1||!isTestBatch(task.step)||
         plan.forcedChecks.includes(task.index)||plan.stopOnFailure)stopped=true;
    }
  }
  info.pending=[...pending.keys()];
  if(errors.length)throw errors.length===1?errors[0]:new AggregateError(errors,'并行命令异常，已等待在途任务退出');
  // Missing proof can stop dispatch after a zero exit. Block the final output
  // sweep if producers never ran, while keeping failed for real command failures.
  if(info.pending.length&&!failed&&!plan.blocked?.length&&!lease.cancelled())
    (plan.blocked??=[]).push('派发提前停止，仍有 '+info.pending.length+' 条命令未执行');
  return failed;
}

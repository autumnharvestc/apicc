import {track,settledFamily} from './descendants.mjs';
// These Node tests import the compiled package outside a workspace test runner.
const coreScripts = new Set(['scripts/tests/acceptance-workspace.test.mjs', 'scripts/tests/ci160-contract-practice.test.mjs']);
export const readsBuiltCore = files => files.some(file => coreScripts.has(file));

// Only tests are independent. Failed builds, fixtures and interrupted processes
// cannot provide a valid basis for continuing the remaining commands.
export function isTestBatch({tool, args}) {
  return (tool === 'node' && ['--test', 'scripts/lib/affected/vitest.mjs'].includes(args[0])) ||
    (tool === 'mvn' && args.at(-1) === 'test' && args.some(a => a.startsWith('-Dtest=')));
}

export function runChecks(checks, execute) {
  let failed = false;
  for (const step of checks) {
    const result = execute(step);
    if (result.error || result.signal || result.status === null) return true;
    if (result.status === 0) continue;
    failed = true;
    if (!isTestBatch(step) || result.status !== 1) break;
  }
  return failed;
}

export {acquire} from './coordinator.mjs';
const processRisk=/runner-agent|privateServer|f7[defg]-acceptance|e2e-server|gitSsh|stress(Process|Child|Worker|\.test)|online\/execution|singleInstance|process.test|sharedMock|coldStart|serviceRestart/i;
const diskRisk=/create-plugin|cli-package|platform-artifact|workspace|asset|export|import|report|admin-web|online\/local|syncCheck|fileSystem|directory/i;
export function heavy(report) {
  if(report.checks.length===report.reusedChecks.length) return false;
  if(report.checks.some((s,i)=>Number(s.env?.APICC_NODE_TEST_CONCURRENCY)>1&&
      !report.reusedChecks.some(r=>r.index===i)))return true;
  if(report.workerPolicy?.schedule==='auto'&&report.checks.length>1&&
      (report.checks.some(s=>s.tool==='pnpm')||report.checks.filter(isTestBatch).length>1))return true;
  const files=Object.keys({...report.tests,...report.pending});
  return report.allAffected || files.length>40 || files.filter(f=>f.endsWith('.java')).length>12 ||
    files.some(f=>processRisk.test(f)) || report.checks.some(s=>s.tool==='docker'||s.env?.APICC_BATCH_GROUP==='exclusive'||s.args.includes('scripts/prepare-git-fixture.mjs'));
}
export function orderChecks(checks,plan) {
  const files=step=>step.args.find(a=>a.startsWith('-Dtest='))?.slice(7).split(',').map(
    n=>'server/src/test/java/'+n.replaceAll('.','/')+'.java')??step.args;
  const priority=step=>{
    if(plan.localFailures?.length && step.args[0]==='--test'&&!readsBuiltCore(step.args)&&files(step).some(f=>plan.localFailures.includes(f)))return -2;
    if(!isTestBatch(step)) return -1;
    const names=files(step);
    if(names.some(f=>plan.localFailures?.includes(f))) return -0.5;
    if(names.some(f=>plan.ciFailures?.includes(f)&&plan.newCiFailures?.includes(f))) return -0.25;
    if(names.some(f=>plan.ciFailures?.includes(f))) return 0;
    if((plan.localFailures?.length||plan.ciFailures?.length)&&
       names.some(f=>plan.tests[f]?.includes('手工补充')))return 0.5;
    if(names.some(f=>plan.tests[f]?.some(reason=>reason.startsWith('历史CI')))) return 1;
    if(names.some(f=>processRisk.test(f))) return 2;
    return names.some(f=>diskRisk.test(f))?3:4;
  };
  return [...checks].sort((a,b)=>priority(a)-priority(b));
}

async function confirmExit(result,lease) {
  if(result.unconfirmed)return false;
  const neverStarted=result.error&&result.started===false;
  const exited=!result.signal&&Number.isInteger(result.status)&&result.status>=0&&result.status<128;
  if(!neverStarted&&!exited) return false;
  if(lease.dirty?.()===false) return true;
  try {await lease.update({starting:false,child:null});}
  catch(cleanup) {
    if(!result.error) throw cleanup;
    throw new AggregateError([result.error,cleanup],result.error.message+' / '+cleanup.message);
  }
  return true;
}

export async function runChild(launch,lease,family) {
  await lease.update({starting:true});
  let proc;
  try {proc=launch();} catch(error) {
    await confirmExit({error,started:false},lease);
    throw error;
  }
  // Register listeners before any fallible bookkeeping. Even when recording
  // the PID fails the child owns the working directory until it closes.
  let error;
  const closed=new Promise(resolve=>{
    proc.once('error',cause=>{error??=cause;});
    proc.once('close',(status,signal)=>resolve({status,signal}));
  });
  if(proc.pid) {
    try {await lease.update({child:proc.pid,starting:false,...family?.receipt?{receipt:family.receipt}:{}});}
    catch(cause) {error??=cause;lease.pause?.();}
  }
  const confirm=proc.pid&&lease.pause&&!family?.receipt?track(proc.pid,lease,family?.subreaper):undefined;
  const exit=await closed;
  if(proc.pid&&family?.receipt)try {
    const {total,pids,active}=settledFamily(family.receipt,proc.pid,exit.status);
    exit.processTree={pid:proc.pid,descendants:pids,active,total,exitedAt:Date.now()};
  } catch(cause) {
    lease.pause();
    return {...exit,error:cause,unconfirmed:true};
  }
  if(confirm)try {
    exit.processTree={pid:proc.pid,descendants:await confirm(),exitedAt:Date.now()};
  } catch(cause) {
    lease.pause();
    return {...exit,error:cause,unconfirmed:true};
  }
  const result=error ? {...exit,error,started:!!proc.pid} : exit;
  // Record the observed exit even if interpreting the process output later fails.
  await confirmExit(result,lease);
  return result;
}

// Keep the main thread free for lease heartbeats. Cancellation does not
// detach a live command: it drains that command and suppresses successors.
export async function supervisedChecks(steps,execute,lease) {
  let failed=false;
  for(const step of steps) {
    if(lease.cancelled()) break;
    const result=await execute(step);
    if(lease.quarantine||!await confirmExit(result,lease)||result.error) return true;
    if(result.stop&&result.status===0)break;
    if(result.status!==0) {
      failed=true;
      if(result.stop||!isTestBatch(step)||result.status!==1) break;
    }
  }
  return failed;
}

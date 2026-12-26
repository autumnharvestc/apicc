import {availableParallelism,cpus,freemem} from 'node:os';
import {statfsSync} from 'node:fs';

// The runner's effective concurrency is part of the verification cache key.
export const affectedWorkers = env =>
  env.APICC_AFFECTED_VITEST_WORKERS === '1' || env.VITEST_MAX_WORKERS === '1' ? 1 : 2;

export function configureWorkers(env) {
  const batch=Number(env.APICC_BATCH_WORKERS);
  const count = affectedWorkers(env)===1?1:
    Math.min([1,2,3,4].includes(batch)?batch:2,workerPolicy(env).ordinary);
  // Vitest reads this environment variable after applying its programmatic options.
  env.VITEST_MAX_WORKERS = String(count);
  return count;
}

export function workerPolicy(env) {
  const schedule=env.APICC_AFFECTED_SCHEDULE??'auto';
  const limit=env.APICC_AFFECTED_ORDINARY_WORKERS??'2';
  if(!['serial','auto'].includes(schedule)||!['1','2','3','4'].includes(limit))
    throw Error('未知增量并发设置');
  const serial=schedule==='serial'||affectedWorkers(env)===1;
  const single=serial||limit==='1';
  return {schedule:single?'serial':schedule,ordinary:serial?1:Number(limit),
    node:single?1:Math.min(6,Math.max(1,availableParallelism()-2))};
}

export function workload(file) {
  if(/runner-agent|f7[defg]-acceptance|stress[-_]?subprocess|stress(?:Process|Worker|Child|\.test)|e2e|sourceHost|git(?:Https|Ssh)|singleInstance|privateServer|online\/execution|coldStart|serviceRestart|sharedMock|process\.test|cli-package|platform-artifact/i.test(file))return 'exclusive';
  if(/workspace|directory|fileSystem|syncCheck|export|import|persistence/i.test(file))return 'disk';
  if(/^(apps\/(desktop\/tests\/renderer|admin-web\/tests|share-viewer\/tests)|packages\/(plugin-sdk|core)\/tests)\//.test(file))
    return 'ordinary';
  return 'unknown';
}

export const chooseWorkers=(group,policy)=>group==='ordinary'?policy.ordinary:1;
const GiB=2**30;

export function admit(requested,{free,cpu,disk,busy},required=false) {
  if((Number.isFinite(free)&&free<0.5*GiB)||(Number.isFinite(disk)&&disk<0.25*GiB))
    return {blocked:true,workers:0,reason:'内存或可用磁盘不足'};
  if(![free,cpu,disk,busy].every(Number.isFinite))return {blocked:required&&requested>1,workers:1,reason:'资源采样不完整'};
  const budget=Math.max(1,Math.floor(Math.min(cpu-1,free/GiB-2)));
  const workers=Math.min(requested,budget,busy>=0.9||disk<2*GiB?1:requested);
  return {workers,blocked:required&&workers<requested,reason:workers<requested?'主机负载或可用资源限制':undefined};
}

export function resourceMonitor(root) {
  const ticks=()=>cpus().reduce(({total,idle},{times})=>({
    total:total+Object.values(times).reduce((a,b)=>a+b,0),idle:idle+times.idle
  }),{total:0,idle:0});
  let last=ticks(),busy;
  return ()=>{
    const now=ticks();
    if(now.total-last.total>100) {
      busy=1-(now.idle-last.idle)/(now.total-last.total);
      last=now;
    }
    let disk;
    try {const s=statfsSync(root);disk=s.bavail*s.bsize;} catch { /* limit to one */ }
    return {free:freemem(),cpu:availableParallelism(),disk,busy};
  };
}

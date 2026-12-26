import {mkdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {hash} from './git.mjs';
import {checkJavaReports} from './plan.mjs';
import {members,commandId} from './receipts.mjs';
import {checkOfflineXML} from './adapters.mjs';
import {caseComplete} from './cases.mjs';

export function workerFact(info,worker) {
  if(!worker||worker.test!==info.test||worker.run!==info.run||worker.head!==info.head||
     !worker.run||!worker.head||worker.node!==info.node||worker.node!==process.version||
     !Number.isSafeInteger(worker.pid)||worker.pid<1||!Number.isSafeInteger(info.coordinator)||
     !Number.isSafeInteger(worker.thread)||worker.thread<0||worker.pid===info.coordinator&&!worker.thread||
     !Number.isSafeInteger(worker.begin)||!Number.isSafeInteger(worker.end)||worker.end<worker.begin||
     !Array.isArray(worker.sources))throw Error('缺少对应的 Vitest 工作进程观测');
  const {pid,thread,begin,end,node}=worker;
  return {pid,thread,begin,end,node};
}

export function runtimeStep(root,home,id,step,index,limit=step.env?.APICC_NODE_TEST_CONCURRENCY) {
  if (step.tool==='docker' && step.args[0]==='build') {
    mkdirSync(join(home,'runs'),{recursive:true});
    const iid=join(home,'runs',id+'-'+index+'.iid');
    return {...step,iid,args:['build','--iidfile',iid,...step.args.slice(1)]};
  }
  if (step.args[0]!=='--test') return step;
  const out=join(home,'runs',id+'-'+index+'.ndjson');
  const reporter=pathToFileURL(join(root,'scripts/lib/affected/node-reporter.mjs')).href;
  return {...step, args:['--test',...limit?['--test-concurrency='+limit]:[],
    '--test-reporter=spec','--test-reporter-destination=stdout',
    '--test-reporter='+reporter,'--test-reporter-destination='+out,...step.args.slice(1)],out};
}
export function observation(root,step,runtime,index,start,result) {
  const problems=[], files=members(step);
  let counts=[];
  if (step.args[0]==='--test') {
    try {
      counts=readFileSync(runtime.out,'utf8').trim().split(/\r?\n/).filter(Boolean).map(s=>JSON.parse(s));
    } catch { problems.push('无法确认 Node 测试结果'); }
    for(const f of files){
      const rows=counts.filter(c=>c.file===f);
      if(rows.length!==1 || rows[0].cancelled ||
          !(result.status===1 && rows[0].failed>0) && (!(rows[0].passed>0) || rows[0].failed))
        problems.push('没有本轮成功且实际执行的 Node 测试 '+f);
    }
  }
  if (step.args[0]==='scripts/lib/affected/vitest.mjs') {
    for(const f of files) {
      try {
        const info=JSON.parse(readFileSync(join(root,'local/affected/observations',hash(f)+'.result.json'),'utf8'));
        if(info.run!==process.env.APICC_AFFECTED_RUN||info.head!==process.env.APICC_AFFECTED_HEAD||info.test!==f||
          !['passed','failed','skipped'].every(k=>Number.isSafeInteger(info.counts?.[k])&&info.counts[k]>=0))throw Error('incomplete');
        if(runtime.env?.APICC_BATCH_WORKERS&&Number(runtime.env.APICC_BATCH_WORKERS)!==info.workerLimit)
          throw Error('工作进程设置与子进程记录不符');
        let worker;
        try {
          worker=workerFact(info,JSON.parse(readFileSync(join(root,'local/affected/observations',hash(f)+'.json'),'utf8')));
        } catch { /* Never eligible for proof without an independent observation. */ }
        counts.push({file:f,...info.counts,node:info.node,workerLimit:info.workerLimit,worker});
        if(result.status===1 && info.status==='failed' && info.counts.failed>0)continue;
        if(info.status!=='passed'||!info.counts.passed||info.counts.failed)throw Error('incomplete');
      }catch{problems.push('无法确认本次 Vitest 实跑 '+f);}
    }
  }
  if (step.tool==='mvn') {
    for (const name of checkJavaReports(root,step.args,start,counts,result.status)) problems.push('未找到本轮实际执行的 Surefire 报告 '+name);
    if(runtime.logicalArgs&&result.status===0) {
      try {
        const path=join(root,'server/target/surefire-reports/TEST-com.autumnharvestc.server.core.RoleEnumsTest.xml');
        const names=checkOfflineXML(readFileSync(path,'utf8'));
        if(counts.length!==1||counts[0].passed!==names.length)throw Error('不符');
        counts[0].methods=names;
      }catch {problems.push('本次离线 Surefire 报告未完整确认全部方法');}
    }
  }
  for(const c of counts)if(c.todo||c.cancelled||c.skipped!==(c.conditional??0)||
      result.status===0&&!caseComplete(c))problems.push('用例未执行或出现未登记的跳过 '+c.file);
  return {...step,index,members:files.length,commandId:commandId(step),startedAt:start,endedAt:Date.now(),ms:Date.now()-start,
    code:result.status,signal:result.signal,error:result.error?.message,processTree:result.processTree,counts,problems};
}

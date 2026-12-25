import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {checkJavaReports} from './plan.mjs';
import {members,commandId} from './receipts.mjs';

export function runtimeStep(root,home,id,step,index) {
  if (step.args[0]!=='--test') return step;
  const out=join(home,'runs',id+'-'+index+'.ndjson');
  const reporter=pathToFileURL(join(root,'scripts/lib/affected/node-reporter.mjs')).href;
  return {...step, args:['--test','--test-reporter=spec','--test-reporter-destination=stdout',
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
      if(rows.length!==1 || !(rows[0].passed>0) || rows[0].failed || rows[0].cancelled)
        problems.push('没有本轮成功且实际执行的 Node 测试 '+f);
    }
  }
  if (result.status===0 && step.tool==='mvn') {
    for (const name of checkJavaReports(root,step.args,start)) problems.push('未找到本轮实际执行的 Surefire 报告 '+name);
  }
  return {...step,index,commandId:commandId(step),startedAt:start,endedAt:Date.now(),ms:Date.now()-start,
    code:result.status,signal:result.signal,error:result.error?.message,counts,problems};
}

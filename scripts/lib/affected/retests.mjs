import {join} from 'node:path';
import {hash} from './git.mjs';
import {caseObligations,confirmsCases} from './cases.mjs';
import {load,save,members,ordinaryFailure,success} from './receipts.mjs';
const sha = /^[0-9a-f]{40}$/;

export function verifiedHead(info) {
  if (info?.compared === true && ['passed', 'covered', 'incomplete'].includes(info.reportStatus) &&
      info.heads?.length === 1 && sha.test(info.heads[0]) && Array.isArray(info.failures)) return info.heads[0];
}

const key=r=>hash(JSON.stringify([r.branch,r.deliveryBaseline?.sha??r.base]));
const file=(home,r)=>join(home,'repairs',key(r)+'.json');
export const repairToken=(home,r)=>hash(JSON.stringify(load(file(home,r))??null));
const context=r=>hash(JSON.stringify([r.environment,process.platform,process.arch,process.env.APICC_RUNNER_E2E_HOST,process.env.APICC_RUNNER_E2E_PACKAGED_EXE,
  process.env.APICC_AFFECTED_VITEST_WORKERS,process.env.VITEST_MAX_WORKERS,
  process.env.APICC_AFFECTED_ORDINARY_WORKERS,process.env.APICC_AFFECTED_SCHEDULE]));
const networkSuites=['apps/runner-agent/tests/e2e-server.test.ts','apps/runner-agent/tests/f7d-acceptance.test.ts',
  'apps/runner-agent/tests/f7f-acceptance.test.ts','packages/cli/tests/f7e-acceptance.test.ts'];
export function relatedFailures(files) {
  const selected=new Set(files);
  if(files.some(f=>networkSuites.includes(f)))for(const f of networkSuites)selected.add(f);
  return [...selected].sort();
}

export function repairVerified(row,attempt) {
  if(row.admission && row.admission.workers!==row.admission.requested ||
     (attempt.grouped||row.args[0]!=='--test')&&attempt.workers&&row.admission?.workers!==attempt.workers)return false;
  if(!success(row)||!confirmsCases(row.counts,attempt.cases,attempt.grouped)||!attempt.files.every(f=>members(row).includes(f))||
      attempt.grouped&&JSON.stringify(members(row))!==JSON.stringify(attempt.files))return false;
  if(row.tool==='mvn'&&!row.counts.length)return false;
  return attempt.files.every(file=>{
    const counts=row.counts.filter(c=>c.file===file);
    if(counts.length!==1||!counts[0].passed||counts[0].failed||counts[0].todo||counts[0].cancelled)return false;
    const {skipped,conditional}=counts[0];
    return !skipped || skipped===conditional;
  });
}

// Never trust a success pointer as a failure ledger. A failed command may
// have run before an interrupt, a later commit or an unrelated validation.
export function repairSet(home,r) {
  const data=load(file(home,r))??{version:1,scope:key(r),attempts:[]};
  if(data.version!==1||data.scope!==key(r)||!Array.isArray(data.attempts)||
    data.attempts.some(a=>!a.run||!Array.isArray(a.files)||!a.files.length||
      a.files.some(f=>typeof f!=='string'||!f)))throw Error('本地复验记录损坏，需核查原运行');
  const attempts=data.attempts.filter(a=>!a.confirmed?.includes(context(r)));
  return {...data,attempts,required:relatedFailures(attempts.flatMap(a=>a.files))};
}

export function updateRepairs(home,r) {
  const active=repairSet(home,r);
  const data=load(file(home,r))??active;
  const before=JSON.stringify(data.attempts);
  for(const row of r.results) {
    if(row.code===0&&!row.error&&!row.signal&&!row.problems.length)continue;
    const batch=members(row);
    if(!batch.length||data.attempts.some(a=>a.run===r.id&&a.index===row.index))continue;
    // Keep JVM cohorts together. For a missing report no individual result
    // can localize the failure, so replay every member of the batch.
    const cases=caseObligations(row.counts);
    const exact=ordinaryFailure(row)&&row.args[0]==='--test'&&!cases.some(c=>c.unknown);
    const files=exact?row.counts.filter(c=>c.failed>0).map(c=>c.file):batch;
    data.attempts.push({run:r.id,head:r.head,environment:context(r),index:row.index,files,
      batch,grouped:!exact,workers:row.admission?.workers,failedAt:row.endedAt,
      cases});
  }
  if(!r.quick&&['passed','covered'].includes(r.status)) {
    data.attempts=data.attempts.filter(a=>{
      if(!r.results.some(row=>repairVerified(row,a)))return true;
      if(a.environment===context(r))return false;
      a.confirmed=[...new Set([...(a.confirmed??[]),context(r)])];
      return true;
    });
  }
  if(before!==JSON.stringify(data.attempts))save(file(home,r),{version:1,scope:data.scope,attempts:data.attempts,last:r.id});
}

export function repairChecks({checks,proofPlan,ciFailures,repair,extra=[]}) {
  const required=[...ciFailures,...repair.required];
  if(required.length)required.push(...extra);
  return forcedChecks(checks,proofPlan,required);
}

export function forcedChecks(steps,proof,required) {
  const force=new Set(),missing=new Set(required);
  function add(i) {
    if(force.has(i))return;
    force.add(i);
    for(const dep of proof[i].dependencies)add(dep);
  }
  steps.forEach((step,i)=>{
    for(const f of members(step))if(missing.delete(f))add(i);
  });
  return missing.size?steps.map((_,i)=>i):[...force].sort((a,b)=>a-b);
}

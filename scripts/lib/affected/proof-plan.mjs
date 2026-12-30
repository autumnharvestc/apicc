import {readFileSync,existsSync, mkdirSync, renameSync, mkdtempSync, rmSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {readsBuiltCore} from './batches.mjs';
import {digest,inventory,deposit,scriptInput} from './candidate.mjs';

const core='packages/core',sdk='packages/plugin-sdk',execution='packages/execution';
const roots=new Map([
  [sdk,[]],[core,[sdk]],[execution,[core,sdk]],['apps/share-viewer',[core,sdk]],
  ['packages/cli',[sdk,core,execution]],['apps/runner-agent',[sdk,core,execution]],
  ['apps/admin-web',[sdk,core,execution]],['apps/collaboration-runtime',[sdk,core,execution]],
  ['apps/desktop',[sdk,core,execution,'apps/share-viewer']],
]);
const pkgOf=s=>s.tool==='pnpm'&&s.args[0]==='-C'||s.args[0]==='scripts/lib/affected/vitest.mjs'?s.args[1]:null;
export const outputDir=s=>s.tool==='pnpm'&&s.args[2]==='build:electron' ? s.args[1]+'/dist-electron' : s.tool==='pnpm'&&s.args[0]==='-C'&&s.args[2]==='build'?s.args[1]+'/dist':null;

// Only conventions owned by this runner can be mapped. Keep order and arbitrary paths intact.
export function logicalCommand(step,run) {
  if (!run || !/^[a-f0-9-]{36}$/.test(run)) return step;
  const suffix='../local/affected/acceptance/'+run+'/maven';
  if (step.tool==='mvn' && step.args.at(-1)==='package')
    return {...step,args:step.args.map(x=>x==='-Dapicc.build.directory='+suffix?'-Dapicc.build.directory=<run>/maven':x)};
  return step;
}
export function proofPlan(frozen,checks,run) {
  const all=Object.entries(frozen.entries).filter(([path])=>!path.startsWith('docs/archives/')).sort(([a],[b])=>a<b?-1:a>b?1:0);
  return checks.map((step,index)=>{
    const pkg=pkgOf(step);
    const targets=roots.has(pkg)?[pkg,...roots.get(pkg)]:null;
    if(pkg==='apps/runner-agent'&&step.args.some(f=>/\/(e2e-server|f7f-acceptance)\.test\.ts$/.test(f)))
      targets.push('apps/desktop','apps/share-viewer');
    if(pkg==='apps/runner-agent'&&step.args.some(f=>f.endsWith('/f7f-acceptance.test.ts')))
      targets.push('apps/collaboration-runtime');
    const producers = step.args[0]==='--test' ? (readsBuiltCore(step.args) ? [sdk,core] : []) : targets;
    const deps=checks.slice(0,index).flatMap((s,i)=>outputDir(s)&&(!producers||producers.includes(pkgOf(s)))?[i]:[]);
    const scope=all.filter(([file])=>{
      // Keep helpers and imported fixtures. Omitted siblings are never placed
      // in the isolated checkout, so an import cannot silently bypass the key.
      if(step.args[0]==='--test') return scriptInput(step,file);
      if(!targets) return true;
      const owner=file.split('/').slice(0,2).join('/');
      // An unregistered workspace or a test with dynamic imports gets the full manifest.
      if(!roots.has(owner)||targets.includes(owner)||file.endsWith('package.json')) return true;
      if(step.tool!=='pnpm' || step.args[2]!=='build') return true;
      return false;
    });
    const semantic=logicalCommand(step,run);
    const adapter=step.tool==='mvn'?'maven':step.args[0]==='--test'?'node':'vitest';
    const key=digest([3,scope,frozen.identity.host??frozen.identity.runtime,frozen.adapters?.[adapter],
      semantic.tool,semantic.args,semantic.env]);
    return {index,key,adapter,dependencies:deps,output:outputDir(step),fileCount:scope.length};
  });
}

export function product(path,kind='directory') {
  const entries=inventory(path);
  const files=Object.keys(entries);
  if(!files.length || kind==='jar' && files.filter(f=>/^apitern-server-.+\.jar$/.test(f)).length!==1)
    throw Error('构建产物缺失或不唯一');
  return {kind,entries,hash:digest(entries)};
}
export function restore(from,to,fact) {
  if(existsSync(to)||digest(product(from,fact.kind))!==digest(fact)) throw Error('原始制品已改变或目标已存在');
  mkdirSync(dirname(to),{recursive:true});
  const tmp=mkdtempSync(join(dirname(to),'.restore-'));
  try {
    deposit(from,tmp,fact.entries);
    if(digest(product(tmp,fact.kind))!==digest(fact)) throw Error('制品就位核对失败');
    renameSync(tmp,to);
  } finally {rmSync(tmp,{force:true,recursive:true});}
}

// A late hit on a mixed consumer still has to verify the producer in the
// real checkout. No private repository or installation is needed for it.
export function needsPrivateRoot(step,row,frozen,state) {
  if(!frozen.isolatedIndexes.includes(row.index)||step.args[0]==='--test')return false;
  return state!=='reuse'||!!row.output||row.dependencies.some(i=>frozen.isolatedIndexes.includes(i));
}

export function checkInputs(root,row,plan,actual) {
  for(const index of row.dependencies) {
    const output=plan[index].output;
    const prior=actual.get(index);
    const expected=prior?.product?.hash??prior?.builtHash;
    if(output&&(!expected||product(join(root,output)).hash!==expected))
      throw Error('消费目录中的制品缺失或已改变 '+output);
  }
}

export function decide(row,executions,records) {
  if(row.dependencies.some(i=>!executions.has(i))) return {state:'pending',reason:'先核对前置产物'};
  const upstream=row.dependencies.map(i=>executions.get(i)?.product?.hash??executions.get(i)?.builtHash);
  // A real checkout can run a build without archiving its output. There is
  // nothing left to wait for, but no safe input key for borrowing or lending.
  if(upstream.some(v=>!v)) return {state:'execute',reason:'前置产物缺少独立凭证，需实际执行'};
  const key=digest([row.key,upstream]);
  const match=records.find(r=>r.input===key);
  return match ? {state:'reuse',reason:'命令、依赖与实跑证明一致',key,match} :
    {state:'execute',reason:'输入或前置产物变化，或缺少有效原件',key};
}

export function builtImage(step,current) {
  const id=readFileSync(step.iid,'utf8').trim();
  pinImage({},id,current);
  return id;
}

export function pinImage(step,id,current) {
  if (!/^sha256:[a-f0-9]{64}$/.test(id) || current!==id) throw Error('执行代理镜像已改变或无法确认');
  const env={...step.env};
  for(const name of ['APICC_RUNNER_E2E_IMAGE','APICC_AFFECTED_ACCEPTANCE_IMAGE']) if(env[name]) env[name]=id;
  return {...step,env};
}

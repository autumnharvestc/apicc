import {execFileSync} from 'node:child_process';
import {existsSync,lstatSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {ancestor,digest} from './candidate.mjs';
import {change,epochs,exact,lineage,recordFailures} from './lineage.mjs';
import {verifiedHead} from './retests.mjs';
import {hash,snapshot} from './git.mjs';

const requiredJobs=['SDK 与各包 build + test','服务端测试','品牌中立门禁','Windows 打包冒烟','Linux 新镜像与局部 CA 部署冒烟'];
// Only remove Git's line ending. Whitespace can be part of a local remote path.
const git=(root,...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,stdio:'pipe'}).replace(/\r?\n$/,'');
const positive=n=>Number.isSafeInteger(n)&&n>0;
const sha=value=>typeof value==='string'&&/^[0-9a-f]{40}$/.test(value);
const branchOf=root=>git(root,'branch','--show-current');
const homeOf=root=>join(root,'local','affected');
const pinFile=(root,branch)=>join(lineage(homeOf(root)),'delivery-'+hash(branch)+'.json');
const missing='未核实交付基线，请运行 node scripts/affected-baseline.mjs --sync';
const former='autumnharvestc/apicc',renamed='autumnharvestc/apitern';

function repository(root,remote='origin') {
  if(!git(root,'remote').split(/\r?\n/).includes(remote)) return;
  const url=git(root,'remote','get-url','--all',remote);
  if(git(root,'remote','get-url','--push','--all',remote)!==url) throw Error('交付基线要求唯一且相同的读写远端');
  const match=/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+)$/i.exec(url);
  if(!match) {
    if(/github\.com/i.test(url)) throw Error('交付基线不能识别远端地址');
    return;
  }
  const project=match[1].replace(/\.git$/i,'').toLowerCase();
  if(project.split('/').some(part=>!part||/^\.+$/.test(part))) throw Error('无效的 GitHub 项目');
  return project;
}

// Only a dedicated sync reads GitHub. Validation, previews and fixtures stay offline.
export function readBaseline(root,branch=branchOf(root)) {
  return readPin(root,branch);
}

// A previous name is accepted only inside an explicit, online rename check.
function readPin(root,branch,previousName) {
  if(!branch) return;
  const file=pinFile(root,branch);
  if(!existsSync(file)) return;
  if(!exact(file)) throw Error('交付基线不是本地记录');
  const {value,checksum}=JSON.parse(readFileSync(file,'utf8'));
  if(!value||value.version!==1||value.branch!==branch||value.project!==(previousName??repository(root))||
      ![branch,'main'].includes(value.source)||!sha(value.sha)||digest(value)!==checksum||
      ![value.run,value.number,value.attempt,value.workflow,value.repoId].every(positive))
    throw Error('交付基线已损坏或项目不匹配');
  if(!ancestor(root,value.sha,'HEAD')) throw Error('交付基线不在当前提交历史中，请核实分支和检出深度');
  return value;
}

function proof(run,project,branch,source) {
  if(run.name!=='CI'||run.path!=='.github/workflows/ci.yml'||run.event!=='push'||
      run.head_branch!==source||run.repository?.full_name?.toLowerCase()!==project||
      run.head_repository?.full_name?.toLowerCase()!==project||run.head_repository.id!==run.repository.id||
      ![run.id,run.run_number,run.run_attempt,run.workflow_id,run.repository.id].every(positive)||
      !sha(run.head_sha)||run.status!=='completed'||run.conclusion!=='success')
    throw Error('拒绝以未核实的 CI 结果推进交付基线');
  return {version:1,project,branch,source,sha:run.head_sha,run:run.id,number:run.run_number,
    attempt:run.run_attempt,workflow:run.workflow_id,repoId:run.repository.id};
}

async function confirmRun(value,get) {
  const {project,branch,source}=value;
  const path='actions/runs/'+value.run;
  const {jobs,total_count}=await get(project,path+'/jobs?filter=latest&per_page=100');
  if(!Array.isArray(jobs)||jobs.length!==total_count||
      !jobs.every(j=>j.run_id===value.run&&j.head_sha===value.sha&&j.run_attempt===value.attempt&&
        j.status==='completed'&&j.conclusion==='success')||
      !requiredJobs.every(name=>jobs.some(j=>j.name===name))) throw Error('CI 作业不全、跳过或未成功，保留原交付基线');
  const confirmed=proof(await get(project,path),project,branch,source);
  if(digest(confirmed)!==digest(value)) throw Error('CI 复核期间发生变化');
  return confirmed;
}

async function latest(root,project,branch,source,get) {
  for(let page=1;page<=10;page++) {
    const query=new URLSearchParams({branch:source,event:'push',status:'success',per_page:'100',page:String(page)});
    const list=await get(project,'actions/workflows/ci.yml/runs?'+query);
    if(!Array.isArray(list.workflow_runs)||!Number.isSafeInteger(list.total_count)||list.total_count<0)
      throw Error('无法核实 CI 记录');
    for(const run of list.workflow_runs) {
      if(run.conclusion!=='success') continue;
      const value=proof(run,project,branch,source);
      // A newly created branch may only inherit a green main commit it contains.
      if(!ancestor(root,value.sha,'HEAD')) {
        if(branch!==source) continue;
        throw Error('远端成功提交在当前分支不可达，请先同步并核实历史');
      }
      return confirmRun(value,get);
    }
    if(page*100>=list.total_count) return;
  }
  throw Error('未能在查询范围内核实交付基线');
}

function renameSource(project,direction) {
  if(direction===undefined) return;
  if(direction==='forward'&&project===renamed) return former;
  if(direction==='rollback'&&project===former) return renamed;
  throw Error('仓库名称或迁移方向不符，请核实 origin 和原交付记录');
}

async function confirmRename(previous,project,get) {
  if(!previous) throw Error('缺少当前分支原交付基线，不能迁移仓库名');
  // Never follow a redirect with a token. A 200, a 404 or an unrecognized
  // Location does not prove that the former address still identifies this repo.
  const redirect=await get(previous.project,'',{redirect:'manual'});
  if(redirect.status!==301||!['https://api.github.com/repositories/'+previous.repoId,
      'https://api.github.com/repos/'+project].includes(redirect.location?.toLowerCase()))
    throw Error('旧仓库地址未指向原仓库，可能已被占用，请核实后再迁移');
  const repo=await get(project,'');
  if(repo.id!==previous.repoId||repo.full_name?.toLowerCase()!==project||
      repo.owner?.login?.toLowerCase()!==previous.project.split('/')[0])
    throw Error('GitHub 仓库数字 ID、名称或所有者不匹配');
  const workflow=await get(project,'actions/workflows/ci.yml');
  if(workflow.id!==previous.workflow||workflow.path!=='.github/workflows/ci.yml'||
      workflow.name!=='CI'||workflow.state!=='active') throw Error('CI 工作流已变化或未启用');
  // A newer green run cannot substitute for the original proof, including
  // when the branch inherited main and has no successful push of its own yet.
  return confirmRun({...previous,project},get);
}

function failureLedger(db,branch) {
  const record=value=>value && typeof value==='object'&&!Array.isArray(value);
  const index=db.ciRetests;
  if(index!==undefined&&!record(index)) throw Error('CI 失败记录已损坏');
  const rows=index?.[hash(branch)];
  if(rows!==undefined&&(!record(rows)||Object.entries(rows).some(([head,markers])=>
      !sha(head)||!record(markers)||!Object.keys(markers).length||
      Object.entries(markers).some(([file,id])=>!file||typeof id!=='string'||!id))))
    throw Error('当前分支的 CI 失败记录已损坏');
  return digest([db.nonce,rows]);
}

// Freeze the original range, including files that have not reached the shared
// ledger yet. Import the very same bytes compared under the publication lock.
function failureReceipts(home,base,renameHead) {
  const {branch}=base;
  const heads=retestHeads(home,renameHead??'HEAD',base.sha,base);
  const names=['feedback.json',...heads.map(h=>'ci-retest-'+h+'.json')];
  const suffix='-'+hash(branch)+'.json';
  if(renameHead) names.push(...heads.map(h=>'ci-retest-'+h+suffix));
  const fingerprints=[],rows=[];
  for(const name of names) {
    const path=join(home,name);
    if(renameHead) {
      if(!lstatSync(path,{throwIfNoEntry:false})) { fingerprints.push([name,null]); continue; }
      if(!exact(path)) throw Error('CI 失败记录不是本地普通文件');
    } else if(!existsSync(path)) continue;
    const bytes=readFileSync(path);
    if(renameHead) fingerprints.push([name,hash(bytes)]);
    const receipt=JSON.parse(bytes.toString('utf8')),head=verifiedHead(receipt);
    if(renameHead&&name!=='feedback.json'&&(!head||!name.startsWith('ci-retest-'+head)||
       name.endsWith(suffix)&&receipt.branch!==branch||
       receipt.failures.some(file=>typeof file!=='string'||!file))) throw Error('无法核实 CI 失败记录');
    if(head&&(!receipt.branch||receipt.branch===branch)&&heads.includes(head)) rows.push([head,receipt.failures]);
  }
  return {rows,checksum:renameHead&&digest(fingerprints)};
}

export async function syncBaseline(root,get,{rename}={}) {
  const branch=branchOf(root),project=repository(root);
  if(!branch||!project||git(root,'rev-parse','--is-shallow-repository')==='true')
    throw Error('交付基线需要完整检出、当前分支和 GitHub origin');
  const home=homeOf(root);
  const from=renameSource(project,rename);
  const old=readPin(root,branch,from);
  const head=from&&git(root,'rev-parse','HEAD');
  const ledger=from&&old&&failureLedger(epochs(home),branch);
  const receipts=from&&old&&failureReceipts(home,old,head).checksum;
  const verified=from ? await confirmRename(old,project,get) : old;
  let value=await latest(root,project,branch,branch,get);
  if(!value&&branch!=='main'&&!old) value=await latest(root,project,branch,'main',get);
  if(!value&&verified?.source==='main'&&(!from||branch!=='main')) value=verified;
  if(!value) throw Error(missing);
  change(home,db=>{
    if(branchOf(root)!==branch||repository(root)!==project||!ancestor(root,value.sha,'HEAD'))
      throw Error('同步期间交付目标发生变化');
    const prior=readPin(root,branch,from);
    if(from&&(!prior||digest(prior)!==digest(old)||head!==git(root,'rev-parse','HEAD')||
        ledger!==failureLedger(db,branch))) throw Error('仓库迁移期间原交付基线、提交或 CI 失败记录已变化');
    if(prior) {
      if(prior.repoId!==value.repoId||prior.workflow!==value.workflow||
         !ancestor(root,prior.sha,value.sha)||prior.source===branch&&value.source!==branch||
         (prior.source===value.source||from)&&prior.number>value.number||
         from&&prior.number===value.number&&prior.run!==value.run||
         prior.run===value.run&&(prior.sha!==value.sha||prior.attempt>value.attempt))
        throw Error('拒绝交付基线倒退或切换归属');
    }
    // Migrate verified legacy feedback once. This only adds obligations; it
    // never turns a foreign execution into a local success.
    const local=failureReceipts(home,from?prior:value,head);
    if(from&&local.checksum!==receipts) throw Error('仓库迁移期间本地 CI 失败记录已变化');
    for(const [failed,files] of local.rows) recordFailures(db,branch,failed,files,true);
    if(prior&&digest(prior)===digest(value)) return;
    const file=pinFile(root,branch),tmp=file+'.'+randomUUID();
    return ()=>{
      writeFileSync(tmp,JSON.stringify({value,checksum:digest(value)}),{flag:'wx',mode:0o600,flush:true});
      renameSync(tmp,file);
    };
  });
  return value;
}

export function verificationSnapshot(root,ref,tools,allAffected) {
  const branch=branchOf(root);
  const deliveryBaseline=readBaseline(root,branch);
  if(allAffected&&!deliveryBaseline&&repository(root)) {
    if(!branch) throw Error('交付基线需要检出目标分支，不能使用分离的 HEAD');
    throw Error(missing);
  }
  // Even an older base can hide a revert. Only the exact green tree defines
  // the delivery delta. The caller's -Base belongs to development.
  const selected=allAffected&&deliveryBaseline?deliveryBaseline.sha:ref||deliveryBaseline?.sha;
  const current=snapshot(root,selected,tools);
  if(!deliveryBaseline) return current;
  if(current.branch!==branch||!ancestor(root,deliveryBaseline.sha,current.head)||
      (allAffected&&current.base!==deliveryBaseline.sha)) throw Error('验证期间交付基线已变化');
  return {...current,deliveryBaseline,developmentRef:ref};
}

export function checkDeliveryBaseline(root,report,remote) {
  const target=repository(root,remote);
  const pin=readBaseline(root,report.branch);
  if(!target&&!pin&&!report.deliveryBaseline) return;
  if(!pin||pin.project!==target||!report.deliveryBaseline||digest(pin)!==digest(report.deliveryBaseline)||
     report.scope!=='delivery'||report.base!==pin.sha) throw Error('交付基线不匹配，需重新核对完整增量');
}

export function checkpoint(home,{branch,base,deliveryBaseline,allAffected}) {
  const suffix=deliveryBaseline&&allAffected ? ':delivery' : '';
  return join(home,hash(branch+base+suffix)+'.json');
}

// Only consider actual feedback from commits in the pending delivery, never
// unrelated history, old green commits or arbitrary files in another tree.
export function retestHeads(home,head,base,deliveryBaseline) {
  if(!deliveryBaseline) return [...new Set([head,base])];
  const commits=git(join(home,'../..'),'rev-list',deliveryBaseline.sha+'..'+head);
  return commits.split('\n').filter(sha).sort();
}

export function sharedRetests(home,heads,deliveryBaseline) {
  if(!deliveryBaseline) return [];
  const index=epochs(home).ciRetests?.[hash(deliveryBaseline.branch)];
  return heads.flatMap(h=>index?.[h]?[index[h]]:[]);
}

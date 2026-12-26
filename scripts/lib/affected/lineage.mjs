import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync,lstatSync,mkdirSync,readFileSync,realpathSync,renameSync,rmdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {hash} from './git.mjs';

function git(root,...args) {
  return execFileSync('git',args,{cwd:root,stdio:'pipe',windowsHide:true,encoding:'utf8'});
}
const common=new Map();
export function lineage(home) {
  if(!common.has(home)) {
    const root=resolve(home,'../..');
    const dir=resolve(root,git(root,'rev-parse','--git-common-dir').trim());
    common.set(home,join(dir,'local','affected','lineage'));
  }
  return common.get(home);
}
export function trees(root,repository) {
  const paths=git(root,'worktree','list','--porcelain','-z').split('\0').filter(f=>f.startsWith('worktree '));
  return paths.flatMap(line=>{
    const path=resolve(line.slice(9));
    if(path===root||!existsSync(path)||realpathSync.native(path)!==path) return [];
    try {
      if(hash(resolve(path,git(path,'rev-parse','--git-common-dir').trim()))!==repository) return [];
      return [join(path,'local','affected')];
    } catch {return [];}
  });
}
export function exact(file) {
  return lstatSync(file).isFile()&&realpathSync.native(file)===resolve(file);
}
const registry=home=>join(lineage(home),'index.json');
export function epochs(home) {
  const file=registry(home);
  if(!exact(file)) throw Error('无效的失效索引');
  const db=JSON.parse(readFileSync(file,'utf8'));
  if(db.version!==1||!db.nonce||!Number.isSafeInteger(db.serial)||!db.rows) throw Error('失效索引损坏');
  return db;
}
// The mutex covers one local atomic replacement. Never hold it across tests.
export function change(home,fn,readOnly=false) {
  const dir=lineage(home);
  const gate=join(dir,'lock');
  for(const p of [resolve(dir,'../..'),resolve(dir,'..'),dir]) {
    if(!existsSync(p)) mkdirSync(p,{recursive:true,mode:0o700});
    if(realpathSync.native(p)!==p) throw Error('拒绝重定向的索引目录');
  }
  const start=Date.now();
  for(;;) {
    try {mkdirSync(gate);break;}
    catch(e) {
      if(e.code!=='EEXIST'||Date.now()-start>4000)throw Error('失效索引被占用，需核实占用者');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20);
    }
  }
  try {
    const dest=registry(home);
    const db=existsSync(dest)?epochs(home):{version:1,serial:0,nonce:randomUUID(),rows:{}};
    const publish=fn(db);
    if(readOnly) return publish;
    const tmp=dest+'.'+randomUUID();
    writeFileSync(tmp,JSON.stringify(db),{mode:0o600,flag:'wx',flush:true});
    renameSync(tmp,dest);
    if(publish) publish();
  } finally {rmdirSync(gate);}
}
export function live(db,run,result) {
  const e=result?.epoch, row=db.rows[e?.key];
  return !!row && e.nonce===db.nonce && row.serial===e.serial && row.serial<=db.serial &&
    row.id===run && row.state==='verified' && row.input===result.input;
}

const slot=(r,i)=>hash(JSON.stringify([r.candidate.worktree,r.proofPlan[i].key]));
export function canBorrow(db,r,index) {
  const row=db.rows[slot(r,index)];
  if(row && row.state!=='verified') return false;
  const prev=db.links?.[slot(r,index)];
  if(prev && (prev.nonce!==db.nonce || db.rows[prev.key]?.serial!==prev.serial || db.rows[prev.key].state!=='verified')) return false;
  return true;
}
function invalidate(db,key,state) {
  const link=db.links?.[key];
  if(link && db.rows[link.key]?.serial===link.serial) {
    db.rows[link.key]={serial:++db.serial,state};
  }
  if(db.links)delete db.links[key];
}
export function begin(home,r,indexes) {
  const tickets=new Map();
  if(indexes.length) change(home,db=>{
    for(const i of indexes) {
      const key=slot(r,i);
      invalidate(db,key,'checking');
      const serial=++db.serial;
      db.rows[key]={id:r.id,head:r.head,serial,state:'checking'};
      tickets.set(i,{key,serial,nonce:db.nonce});
    }
  });
  return tickets;
}
export function finishEpochs(db,r) {
  for(const row of r.results) {
    const e=row.epoch, record=db.rows[e?.key];
    if(!record||e.nonce!==db.nonce||record.id!==r.id||record.serial!==e.serial) {
      if(r.status==='covered'||r.passed) throw Error('新验证已取代本轮凭证');
      continue;
    }
    record.state=r.passed||r.status==='covered'||r.independent?.includes(row.index)?'verified':r.status;
    record.input=row.input;
  }
  for(const row of Object.values(db.rows)) {
    if(row.id===r.id && row.state==='checking') row.state='not-run';
  }
  if(r.status==='covered') {
    db.links??={};
    for(const link of r.reusedChecks) {
      const key=slot(r,link.index);
      if(!canBorrow(db,r,link.index)) throw Error('目标存在未解除的复验要求');
      if(key!==link.epoch.key) db.links[key]={...link.epoch,head:r.head};
    }
  }
}
export function recordFailures(db,branch,head,files,legacy=false) {
  if(!branch||!files.length)return;
  db.ciRetests??={};
  const byHead=db.ciRetests[hash(branch)]??={};
  const markers=byHead[head]??={};
  for(const f of files)if(!legacy||!Object.hasOwn(markers,f)) markers[f]=randomUUID();
}

export function revoke(home,report,heads=[],failures=[],affected=null) {
  if(!report?.proofPlan&&!heads.length) return;
  change(home,db=>{
    if(report&&heads.includes(report.head))recordFailures(db,report.branch,report.head,failures);
    const keys=report?.proofPlan ? report.proofPlan.flatMap((_,i)=>!affected||affected.includes(i)?[slot(report,i)]:[]):
      [...new Set([db.rows,db.links??{}].flatMap(map=>Object.keys(map).filter(k=>heads.includes(map[k].head))))];
    for(const key of keys) {
      invalidate(db,key,'ci-failed');
      db.rows[key]={id:report?.id??null,serial:++db.serial,state:'ci-failed'};
    }
    for(const link of report?.reusedChecks??[]) {
      if(affected&&!affected.includes(link.index))continue;
      const source=db.rows[link.epoch?.key];
      if(source && source.serial===link.epoch.serial) source.state='ci-failed';
    }
  });
}

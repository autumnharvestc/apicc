import {closeSync,fstatSync,lstatSync,mkdirSync,openSync,readSync,realpathSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {review} from './metrics.mjs';

const uuid=s=>typeof s==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(s);
const hash=s=>createHash('sha256').update(s).digest('hex');
const ensure=ok=>{if(!ok)throw Error('统计输入不符合本地脱敏约定');};
const exact=p=>realpathSync.native(p)===resolve(p);
const natural=v=>Number.isSafeInteger(v)&&v>=0;
const small=rows=>Array.isArray(rows)&&rows.length<=10000;
export const enabled=()=>!['0','false','off'].includes(process.env.APICC_METRICS?.toLowerCase());

// mkdir of the round itself is the commit point. Leave the reservation even
// after a failure. The directory contains only a bounded aggregate, no input.
export function emitOnce(home,{project,round},r,on=enabled()) {
  if(!on)return 'disabled';
  if(!uuid(round)||typeof project!=='string'||!/^[0-9a-f]{64}$/.test(project))return 'skipped';
  try {
    let folder=home;
    ensure(exact(folder));
    for(const part of ['metrics','rounds',hash(project+'/'+round)]) {
      folder=join(folder,part);
      try { mkdirSync(folder,{mode:0o700}); }
      catch(error) {
        if(error.code!=='EEXIST')throw error;
        if(part!=='metrics'&&part!=='rounds')return 'duplicate';
      }
      ensure(exact(folder));
    }
    ensure(small(r.results)&&small(r.reusedChecks)&&small(r.checks)&&r.coverageComplete===true &&
      ['passed','covered'].includes(r.status)&&r.results.length+r.reusedChecks.length===r.checks.length);
    const summary={schemaVersion:1,planned:r.checks.length,executed:r.results.length,covered:r.reusedChecks.length,
      waitMs:Number.isFinite(r.queue?.waitMs)&&r.queue.waitMs>=0?r.queue.waitMs:null,elapsedMs:natural(r.elapsedMs)?r.elapsedMs:null,
      fresh:r.fresh===true,ci:'unknown'};
    writeFileSync(join(folder,'summary.json'),JSON.stringify(summary),{flag:'wx',mode:0o600});
    return 'saved';
  } catch {return 'unavailable';}
}

function readLocal(file,limit) {
  ensure(exact(file));
  const before=lstatSync(file);
  ensure(before.isFile()&&before.nlink===1&&before.size>0&&before.size<=limit);
  const fd=openSync(file,'r');
  try {
    const now=fstatSync(fd);
    ensure(before.ino===now.ino&&before.dev===now.dev&&before.size===now.size&&now.isFile()&&now.nlink===1);
    const bytes=Buffer.alloc(now.size+1);
    ensure(readSync(fd,bytes,0,bytes.length,0)===now.size);
    return JSON.parse(bytes.subarray(0,now.size).toString('utf8'));
  } finally {closeSync(fd);}
}
const shape={
  cycles:'id field risk size phase mode regression review verified ci natural missing incorrect peak repair ms units workers order effort mechanical authorized',
  tasks:'start end owner phase',waits:'start end',commands:'start end',
  responses:'root thread model effort id at input cached output reasoning kind reentry inherited',
  cumulative:'input cached output',skills:'start end mixed adjacentUnits',
  tests:'root selection condition assertion total start end code cleanup interrupted expectedFailure',
  coordination:'kind direction started',net:'file add del rename generated',
  ci:'kind severity wait repair',delivery:'request local transfer remote recheck ci',
  windows:'window first last shared delayed',cost:'currency amount',
};
const scalar=['available','reserve','load','task','authorized','availableTier','regressed'];
function clean(row,fields) {
  ensure(row && typeof row==='object'&&!Array.isArray(row));
  const allowed=fields.split(' ');
  for(const [key,v] of Object.entries(row)) {
    ensure(allowed.includes(key));
    if(key==='file') ensure(typeof v==='string'&&v.length<500&&!v.includes('..')&&!/[:\\\x00-\x1f]|^\//.test(v));
    else if(['phase','kind','order','effort','direction','ci','currency','load','task'].includes(key))
      ensure(typeof v==='string'&&/^[a-zA-Z_-]{1,30}$/.test(v));
    else if(['mixed','reentry','inherited','started','cleanup','interrupted','expectedFailure','rename','generated',
        'shared','delayed','mechanical','review','verified','natural','authorized','availableTier','regressed'].includes(key))ensure(typeof v==='boolean');
    else if(['amount','first','last','available','reserve'].includes(key))ensure(Number.isFinite(v)&&v>=0);
    else ensure(natural(v));
  }
}
function validate(data) {
  ensure(data&&typeof data==='object'&&!Array.isArray(data));
  for(const [key,val] of Object.entries(data)){
    if(key==='cycles')ensure(small(val)&&val.length<=3);
    if(scalar.includes(key))clean({[key]:val},key);
    else if(key==='commits') {
      ensure(small(val));
      for(const commit of val){ensure(small(commit));for(const item of commit)clean(item,shape.net);}
    } else {
      ensure(Object.hasOwn(shape,key));
      const rows=['cost','delivery','cumulative'].includes(key)?[val]:val;
      ensure(small(rows));
      for(const row of rows)clean(row,shape[key]);
    }
  }
  return data;
}

// Counts here are observations, never credentials for verification.
export function observed(r) {
  ensure([2,3].includes(r.schemaVersion)&&uuid(r.id)&&small(r.results)&&small(r.checks)&&small(r.decisions)&&small(r.reusedChecks));
  ensure(r.notRunChecks===undefined||small(r.notRunChecks)&&r.notRunChecks.every(natural));
  ensure(r.confirmedReuse===undefined||small(r.confirmedReuse)&&r.confirmedReuse.every(natural));
  if(r.confirmedReuse!==undefined) {
    const selected=new Set(r.reusedChecks.map(row=>row.index));
    ensure(new Set(r.confirmedReuse).size===r.confirmedReuse.length &&
      r.confirmedReuse.every(i=>i<r.checks.length&&r.decisions[i]?.index===i&&
        r.decisions[i].eligible===true&&r.decisions[i].state==='reuse'&&selected.has(i)));
  }
  const attempted=r.results.length>0||r.reusedChecks.length>0;
  const key=r.proofPlan?.map(row=>row.key);
  const bad=r.results.filter(s=>s.code!==0||s.error||s.signal||s.problems?.length);
  const counted=attempted&&bad.every(s=>small(s.counts)&&s.members===s.counts.length&&s.counts.length&&s.counts.every(c=>natural(c.failed)));
  const decisions=r.decisions;
  // Early V2 receipts could retain the preview's pending state after execution.
  // Correct only this read-only projection, never the sealed record or eligibility.
  const executed=new Map(r.results.map(s=>[s.index,s.commandId]));
  const pending=d=>d.state==='pending'&&!(natural(d.index)&&d.index<r.checks.length&&
    typeof d.commandId==='string'&&d.commandId.length&&executed.get(d.index)===d.commandId);
  const reasons=decisions.filter(d=>d.state!=='reuse').map(d=>pending(d)?'pending':
    r.fresh?'fresh':r.ciFailures?.length?'ci':r.limitations?.length?'unsupported':d.previous?'changed':'missing');
  const liveStart=r.queue?.acquiredAt??r.startedAt;
  ensure([r.startedAt,liveStart,r.finishedAt].every(natural));
  return {base:r.base,candidate:hash(JSON.stringify([r.candidate?.inputs,r.candidate?.runtime,r.base,key??r.planKey])),
    start:liveStart,end:r.finishedAt,queued:r.queue?.waitMs,heavy:r.queue?.heavy,obsoleteAt:r.queue?.obsoleteAt,
    executed:r.results.length,full:r.allAffected===true&&attempted,fresh:r.fresh,complete:r.coverageComplete===true,
    failedCommands:attempted?bad.length:null,failedCases:counted?bad.reduce((n,s)=>n+s.counts.reduce((a,c)=>a+c.failed,0),0):null,
    firstFailure:natural(bad[0]?.endedAt)?bad[0].endedAt:null,notRun:r.notRunChecks?.length,
    eligible:decisions.every(d=>typeof d.eligible==='boolean')?decisions.filter(d=>d.eligible).length:null,
    hits:r.confirmedReuse?.length??(r.coverageComplete===true?r.reusedChecks.length:null),
    pending:decisions.filter(pending).length,invalid:reasons.length,
    skipped:r.results.every(s=>s.members===0 || small(s.counts)&&s.counts.length===s.members&&s.counts.every(c=>natural(c.skipped)))?
      r.results.reduce((n,row)=>n+(row.counts??[]).reduce((s,c)=>s+c.skipped+(natural(c.todo)?c.todo:0),0),0):null,reasons};
}
export function detail(home,{input,runs=[],enabled:on=enabled()}) {
  if(!on)return null;
  try {
    ensure((input||runs.length)&&runs.length<=16&&new Set(runs).size===runs.length&&runs.every(uuid));
    if(input!==undefined)ensure(uuid(input));
    const data=input?validate(readLocal(join(home,'metrics','input',input+'.json'),1024*1024)):{};
    if(runs.length)data.runs=runs.map(id=>{
      const record=readLocal(join(home,'runs',id+'.json'),2*1024*1024);
      ensure(record.id===id);
      return observed(record);
    });
    return review(data);
  } catch {throw Error('统计输入缺失、非预期或超限，仅接受明确指定的本地脱敏材料');}
}

import {lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {performance} from 'node:perf_hooks';
import {freemem,loadavg} from 'node:os';
import {randomUUID} from 'node:crypto';
import {validId} from './receipts.mjs';

const ticketFile=(dir,id)=>join(dir,id+'.ticket');
const read=f=>JSON.parse(readFileSync(f,'utf8'));
function write(file,value) {
  const tmp=file+'.'+randomUUID();
  writeFileSync(tmp,JSON.stringify(value),{flag:'wx'});
  renameSync(tmp,file);
}
function exists(pid) {
  if(!Number.isSafeInteger(pid)||pid<1)return true;
  try {process.kill(pid,0);return true;} catch(e) {return e.code!=='ESRCH';}
}
export const conflicts=(a,b)=>a.tree===b.tree || a.heavy&&b.heavy;
export function leaseDecision(ticket,now,alive) {
  if(ticket.state==='quarantine'||!(now-ticket.heartbeat>30000)||alive(ticket.pid))return 'keep';
  return ticket.child||ticket.starting||Object.keys(ticket.children??{}).length?'quarantine':'abandon';
}
const blocked=(message,status='blocked')=>Object.assign(Error(message),{queueStatus:status});
async function guard(dir,change) {
  const gate=join(dir,'gate');
  const start=performance.now();
  for(;;) {
    try { mkdirSync(gate); break; }
    catch(e) {
      if(e.code!=='EEXIST'||performance.now()-start>5000) throw blocked('协调目录不可用或短锁遗留，请核实持有者');
      await sleep(25);
    }
  }
  try {return change();} finally {rmdirSync(gate);}
}
function tickets(dir) {
  const active=[];
  for(const name of readdirSync(dir).filter(s=>s.endsWith('.ticket'))) {
    const file=join(dir,name);
    const v=read(file);
    if(!validId(v.id)||name!==v.id+'.ticket'||!Number.isSafeInteger(v.sequence)||!v.tree||
       !['waiting','running','quarantine','publishing'].includes(v.state)||typeof v.heavy!=='boolean') throw blocked('排队记录损坏');
    const action=leaseDecision(v,Date.now(),exists);
    if(action==='abandon') {renameSync(file,file+'.abandoned');continue;}
    if(action==='quarantine') {
      // A detached descendant or cleanup might still be running. Never steal that slot.
      v.state='quarantine';
      write(file,v);
    }
    active.push(v);
  }
  return active.sort((a,b)=>a.sequence-b.sequence);
}
export async function acquire({dir,id,tree,heavy,chain,replace,signal,timeout=7200000,log=()=>{}}) {
  if(!validId(id)||!tree||typeof heavy!=='boolean'||!dir) throw blocked('队列参数不完整');
  mkdirSync(dir,{recursive:true});
  if(lstatSync(dir).isSymbolicLink()) throw blocked('请核实协调目录');
  const file=ticketFile(dir,id), start=performance.now();
  const ticket={id,tree,chain,heavy,queuedAt:Date.now(),pid:process.pid,processStart:performance.timeOrigin,
    state:'waiting',heartbeat:Date.now()};
  await guard(dir,()=>{
    const queue=tickets(dir);
    const seqFile=join(dir,'sequence');
    let seq=0;
    try {seq=read(seqFile);} catch(e){if(e.code!=='ENOENT'||queue.length) throw blocked('排队序号缺失');}
    if(!Number.isSafeInteger(seq)||queue.some(t=>t.sequence>seq||t.id===id)) throw blocked('排队代次冲突');
    if(replace) {
      const old=queue.find(t=>t.id===replace);
      if(!old||!chain||old.chain!==chain||tree!==old.tree||!['waiting','running'].includes(old.state)) throw blocked('无法确认替代关系');
      write(fileForStop(dir,old.id),{by:id,at:Date.now()});
    }
    ticket.sequence=seq+1;
    write(seqFile,ticket.sequence);
    write(file,ticket);
  });
  let timer,closed=false,fault=false,lastLog=0,info,stopDispatch=false;
  // All replacements, including heartbeat and PID writes, share the readers'
  // gate. Windows cannot replace a ticket while a queue scan has it open.
  const updateLocked=patch=>{
    const latest=read(file);
    if(latest.id!==id||latest.sequence!==ticket.sequence||closed) throw blocked('执行权已变化');
    const next={...ticket,...patch,heartbeat:Date.now()};
    write(file,next);
    Object.assign(ticket,next);
  };
  const cancelled=()=>{
    if(fault) throw blocked('心跳写入失败，停止派发');
    if(signal?.aborted) return 'cancelled';
    try {const stop=read(fileForStop(dir,id));if(info)info.obsoleteAt=stop.at;return 'superseded';} catch(e){if(e.code!=='ENOENT') throw e;}
    return null;
  };
  const update=patch=>guard(dir,()=>{
    if(patch.starting) {
      const state=cancelled();
      if(state) throw blocked('派发已取消或替代',state);
    }
    updateLocked(patch);
  });
  const child=index=>{
    if(!Number.isSafeInteger(index)||index<0)throw Error('无效的命令序号');
    return {
      pause:()=>{stopDispatch=true;},
      cancelled,dirty:()=>!!ticket.children?.[index],
      update:patch=>guard(dir,()=>{
        if(patch.starting) {
          const state=cancelled();
          if(state||stopDispatch)throw blocked('派发已取消或替代',state||'blocked');
        }
        const children={...ticket.children};
        const next={...children[index],...patch};
        if(next.starting||next.child)children[index]=next;
        else delete children[index];
        // Legacy readers see at least one outstanding owner as well.
        const entries=Object.values(children);
        updateLocked({children,starting:entries.some(x=>x.starting),child:entries.find(x=>x.child)?.child??null});
      })
    };
  };
  async function close({quarantine=false}={}) {
    if(closed) return;
    clearInterval(timer);
    await guard(dir,()=>{
      updateLocked({state:quarantine?'quarantine':'finished'});
      if(!quarantine) unlinkSync(file);
      try {unlinkSync(fileForStop(dir,id));} catch(e) {if(e.code!=='ENOENT') throw e;}
      closed=true;
    });
  }
  async function publish(fn) {
    return guard(dir,()=>{
      const state=cancelled();
      if(state) throw blocked('交付已取消或替代',state);
      updateLocked({state:'publishing'});
      return fn();
    });
  }
  try {
    timer=setInterval(()=>{
      void guard(dir,()=>{if(!closed)updateLocked({});}).catch(()=>{fault=true;});
    },5000);
    timer.unref();
    for(;;) {
      const waiting=await guard(dir,()=>{
        const cancel=cancelled();
        if(cancel) throw blocked(cancel==='superseded'?'请求已被替代':'已取消等待',cancel);
        const prior=tickets(dir).find(t=>t.sequence<ticket.sequence&&conflicts(ticket,t));
        if(!prior) updateLocked({state:'running',acquiredAt:Date.now(),waitMs:performance.now()-start});
        return prior;
      });
      if(!waiting) break;
      if(waiting.state==='quarantine') throw blocked('重验证清理未决，资源已隔离 '+waiting.id);
      if(Date.now()-lastLog>15000) {
        log('等待',waiting.id,waiting.tree===tree?'同工作树':'同机重验证','已等待',Math.round(performance.now()-start),'ms，Ctrl+C 仅退出本请求');
        lastLog=Date.now();
      }
      if(performance.now()-start>=timeout) throw blocked('排队超时','timed-out');
      await sleep(100);
    }
    info={id,contended:!!lastLog,sequence:ticket.sequence,heavy,queuedAt:ticket.queuedAt,acquiredAt:ticket.acquiredAt,waitMs:ticket.waitMs};
    try {info.availableBytes=freemem();info.load1m=process.platform==='win32'?null:loadavg()[0];} catch {info.load1m=null;}
    return {id,info,cancelled,close,update,publish,child,paused:()=>stopDispatch,dirty:()=>!!(ticket.child||ticket.starting||Object.keys(ticket.children??{}).length)};
  } catch(e) {await close();throw e;}
}
function fileForStop(dir,id) {return join(dir,id+'.stop');}

import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFileSync,readdirSync,unlinkSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

export function contained(tool,args,observe=false) {
  if(process.platform==='win32'){
    const receipt=observe?join(tmpdir(),'apicc-job-'+randomUUID()+'.json'):undefined;
    return {tool:'pwsh',receipt,args:['-NoProfile','-NonInteractive','-File',
      join(import.meta.dirname,'family.ps1'),Buffer.from(JSON.stringify({tool,args,receipt})).toString('base64')]};
  }
  if(process.platform==='linux')return {tool:'python3',args:['-c',`
import ctypes, os, subprocess, sys, time
if ctypes.CDLL(None).prctl(36, 1, 0, 0, 0) != 0:
    sys.exit(197)
rc = subprocess.call(sys.argv[1:])
deadline = time.monotonic()+30
while True:
    try:
        pid, _ = os.waitpid(-1, os.WNOHANG)
    except ChildProcessError:
        break
    if not pid:
        if time.monotonic() > deadline:
            sys.exit(197)
        time.sleep(.04)
sys.exit(rc if rc >= 0 else 128-rc)
`,tool,...args]};
  throw Error('当前平台不能核实独立后代进程退出，不能签发验证凭证');
}

// Windows may reassign a numeric PID during the same long-running test.
// The handle remains bound to the job, including orphaned grandchildren.
export function settledFamily(path,root,status) {
  const row=JSON.parse(readFileSync(path,'utf8'));
  if(row.launcher!==root||row.active!==1||row.code!==status||
    !Number.isSafeInteger(row.total)||row.total<2||!Array.isArray(row.pids)||
    !row.pids.includes(row.child)||row.pids.some(p=>!Number.isSafeInteger(p)||p<=0||p===root))
    throw Error('系统作业退出记录缺失或不匹配');
  unlinkSync(path);
  return row;
}

export async function childrenOf(parents) {
  if(!parents.length)return [];
  if(!parents.every(p=>Number.isSafeInteger(p)&&p>0)||parents.length>256)
    throw Error('无法核实进程树范围');
  if(process.platform==='win32'){
    const where=parents.map(p=>'ParentProcessId='+p).join(' OR ');
    const cmd="$ErrorActionPreference='Stop';Get-CimInstance Win32_Process -Filter '"+where+
      "' -Property ProcessId | Where-Object ProcessId -ne $PID | Select-Object -ExpandProperty ProcessId";
    const {stdout}=await promisify(execFile)('pwsh',['-NoProfile','-NonInteractive','-Command',cmd],
      {timeout:15000,windowsHide:true,encoding:'utf8'});
    const result=stdout.trim().split(/\s+/).filter(Boolean).map(Number);
    if(result.some(p=>!Number.isSafeInteger(p)||p<1))throw Error('子进程清单不完整');
    return result;
  }
  if(process.platform==='linux'){
    const observed=new Set();
    for(const p of parents)try {
      for(const t of readdirSync('/proc/'+p+'/task'))try{
        const rows=readFileSync('/proc/'+p+'/task/'+t+'/children','utf8').trim();
        if(rows)for(const pid of rows.split(/\s+/))observed.add(Number(pid));
      } catch(e){if(e.code!=='ENOENT')throw e;}
    } catch(e){if(e.code!=='ENOENT')throw e;}
    return [...observed];
  }
  const {stdout}=await promisify(execFile)('ps',['-axo','pid=,ppid=']);
  return stdout.trim().split('\n').flatMap(s=>{
    const [pid,ppid]=s.trim().split(/\s+/).map(Number);
    return parents.includes(ppid)?[pid]:[];
  });
}

const exists=pid=>{
  try {process.kill(pid,0);return true;}
  catch(e){if(e.code==='ESRCH')return false;throw e;}
};

// Only track identities observed below our own launcher. PID reuse or
// uncertain ownership blocks release. This observer never terminates a PID.
export function track(root,slot) {
  const seen=new Set([root]);
  let pending,fault;
  const observe=async()=>{
    let frontier=[...seen];
    while(frontier.length){
      frontier=(await childrenOf(frontier)).filter(pid=>!seen.has(pid));
      for(const pid of frontier)seen.add(pid);
      if(seen.size>256)throw Error('子进程观测超过上限');
    }
    await slot.update({descendants:[...seen].slice(1),child:root});
  };
  const timer=setInterval(()=>{
    if(!pending&&!fault)pending=observe().catch(e=>{fault=e;slot.pause();}).finally(()=>{pending=undefined;});
  },10000);
  timer.unref();
  return async()=>{
    clearInterval(timer);
    await pending;
    if(fault)throw fault;
    if(process.platform==='win32')await observe();
    if((process.platform!=='win32'&&exists(-root))||[...seen].some(exists))
      throw Error('子进程树退出尚未核实，保留隔离现场');
    return [...seen].slice(1);
  };
}

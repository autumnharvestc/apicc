import { randomUUID,createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createConnection } from 'node:net';
import { lstatSync,readFileSync,realpathSync,renameSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';

const labelKey='com.apicc.acceptance.session';
const statePath=root=>join(root,'cleanup-state.json');
const rootKey=root=>createHash('sha256').update(realpathSync(root)).digest('hex');
const validPort=port=>Number.isInteger(port)&&port>0&&port<=65535;
const prefixPattern=/^apicc-check-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function state(root){
  const file=statePath(root);
  if(!lstatSync(file).isFile())throw new Error('无法核对本场回收记录。');
  const row=JSON.parse(readFileSync(file,'utf8'));
  if(row.format!==1||!prefixPattern.test(row.prefix)||row.rootKey!==rootKey(root)||
      !Array.isArray(row.ports)||!row.ports.every(validPort))throw new Error('本场回收记录与目录不匹配。');
  return row;
}

export function assertRunning(root){
  if(state(root).status!=='running')throw new Error('本场在线会话已结束或正在回收，请使用新会话。');
}

function callDocker(args){
  const command=spawnSync('docker',args,{encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:4*1024*1024});
  if(command.error||command.status!==0)throw new Error('Docker 回收或清点失败。');
  return command.stdout.trim();
}

function closedPort(port){
  return new Promise(resolve=>{
    const socket=createConnection({host:'127.0.0.1',port});
    const done=value=>{socket.destroy();resolve(value);};
    socket.setTimeout(1500,()=>done(false));
    socket.once('connect',()=>done(false));
    socket.once('error',error=>done(error.code==='ECONNREFUSED'));
  });
}

function save(root,record){
  const temporary=statePath(root)+'.'+randomUUID()+'.tmp';
  writeFileSync(temporary,JSON.stringify(record),{flag:'wx',mode:0o600});
  renameSync(temporary,statePath(root));
}

const lines=value=>value.split(/\r?\n/).map(entry=>entry.trim()).filter(Boolean);
const kinds=['container','volume','network'];
const ownedName=(prefix,name)=>name===prefix||name.startsWith(prefix+'-')&&/^[a-zA-Z0-9_-]+$/.test(name);

async function cleanup(record,{root,docker=callDocker,closed=closedPort},{remote,admin,git}={}){
  const {prefix,ports}=record;
  const label=labelKey+'='+prefix;
  const problems=new Set();
  async function attempt(name,action){
    try {await action();}catch{problems.add(name);}
  }
  const list=(kind,filter)=>lines(docker([kind,'ls',...(kind==='container'?['--all']:[]),'--filter',filter,
    '--format',kind==='container'?'{{.Names}}':'{{.Name}}']));
  record.status='closing';
  await attempt('回收记录',()=>save(root,record));
  if(remote)await attempt('远程入口',()=>remote.close());
  if(admin)await attempt('管理入口',async()=>{
    const done=new Promise((resolve,reject)=>admin.close(error=>error?reject(error):resolve()));
    admin.closeAllConnections();await done;
  });
  if(git)await attempt('Git 夹具',()=>git.close());
  for(const kind of kinds){
    let signed=[];
    await attempt(kind+' 清点',()=>{signed=list(kind,'label='+label);});
    for(const name of signed.reverse()){
      if(!ownedName(prefix,name)){problems.add(kind+' 归属不明');continue;}
      await attempt(kind+' '+name,()=>{
        // Match the per-session label again immediately before removal. A similar name alone is insufficient.
        const field=kind==='container'?'.Config.Labels':'.Labels';
        const format=labelKey+'={{index '+field+' "'+labelKey+'"}}';
        if(docker([kind,'inspect','--format',format,name])!==label)throw new Error('归属变化');
        if(kind==='container'){
          try {docker([kind,'stop','--time','12',name]);}catch{problems.add(name+' 停止异常');}
          try {
            const log=docker(['logs',name]);
            if(log)writeFileSync(join(root,name+'.log'),log+'\n',{mode:0o600,flag:'wx'});
          } catch { /* Diagnostic logs never prevent removal or overwrite existing evidence. */ }
        }
        docker([kind,'rm',...(kind==='container'?['--force','--volumes']:[]),name]);
      });
    }
  }
  for(const kind of kinds)await attempt(kind+' 复核',()=>{
    const remaining=new Set([...list(kind,'label='+label),...list(kind,'name='+prefix).filter(name=>ownedName(prefix,name))]);
    if(remaining.size)problems.add(kind+' 残留 '+remaining.size);
  });
  for(const port of ports)await attempt('本机端口 '+port,async()=>{
    if(!await closed(port))throw new Error('仍可连接或不可核对');
  });
  record.status=problems.size?'failed':'stopped';
  record.problems=[...problems];
  save(root,record);
  if(problems.size)throw new Error('本场回收未完成。前缀 '+prefix+'。'+record.problems.join('、')+
    '。修复后仅重试本场，运行 node session-cleanup.mjs "'+root+'"。');
}

export function createLifecycle({root,docker,closed}){
  const prefix='apicc-check-'+randomUUID();
  const record={format:1,rootKey:rootKey(root),prefix,ports:[],status:'running'};
  writeFileSync(statePath(root),JSON.stringify(record),{mode:0o600,flag:'wx'});
  let pending;
  return {
    prefix,label:labelKey+'='+prefix,
    track(...origins){
      for(const origin of origins.filter(Boolean)){
        const url=new URL(origin),port=Number(url.port);
        if(url.hostname!=='127.0.0.1'||!validPort(port))throw new Error('验收入口必须使用本场回环端口。');
        if(!record.ports.includes(port))record.ports.push(port);
      }
      save(root,record);
    },
    finish(services){return pending??=cleanup(record,{root,docker,closed},services);},
  };
}

export async function retryCleanup(root,{docker,closed}={}){
  const record=state(root);
  if(record.status!=='failed')throw new Error('仅允许重试已记录回收失败的本场会话。');
  await cleanup(record,{root,docker,closed});
}

if(import.meta.main){
  try{
    if(process.argv.length!==3)throw new Error('请指定一个回收失败的合成会话目录。');
    await retryCleanup(process.argv[2]);
    console.log('本场容器、卷、网络及已登记端口复查通过。');
  }catch(error){console.error(error.message);process.exitCode=1;}
}

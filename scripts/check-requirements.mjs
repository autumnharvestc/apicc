import {createHash} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

const [dir,...args]=process.argv.slice(2);
const close=args.includes('--close');
const modes=new Set(['本地','在线','本机','代理','工具','管理端','分享页','离线']);
const present=value=>value && !/^(?:未|尚未|没有|待|CI\s*\d*\s*通过|检查失败|测试失败)/i.test(value) && !/^(?:[-—…]+|待.*|未验.*|未实施.*|TODO.*|TBD.*|N\/A|无|不适用|通过|OK)$/i.test(value);
const verified=value=>present(value) && !/^(?:失败|阻塞|跳过|取消|部分|失败项|未执行|禁用|pass(?:ed)?|fail(?:ed|ure)?|skip(?:ped)?|block(?:ed)?|pending|cancel(?:l?ed)?)$/i.test(value);

function readTable(file,width){
  const rows=[];
  for(const raw of readFileSync(join(dir,file),'utf8').split(/\r?\n/)){
    const line=raw.trim();
    if(!line.startsWith('|') || /^\|\s*(?:编号\s*\||:?-{3})/.test(line)) continue;
    const cells=line.slice(1,-1).split('|').map(x=>x.trim());
    if(!line.endsWith('|')||cells.length!==width||cells.some(x=>!x))throw Error(file+' 范围或证据列不完整 '+raw);
    if(!/^[A-Z][A-Z0-9]*-\d+$/.test(cells[0]))throw Error('非法编号 '+cells[0]);
    rows.push(cells);
  }
  if(!rows.length)throw Error('空范围或证据 '+file);
  return rows;
}

function check(){
  if(close&&args.includes("--init"))throw Error("禁止同时冻结与关闭范围");
  if(!dir)throw Error('请提供需求清单目录');
  let expected;
  for(let i=0;i<args.length;i++){
    if(args[i]==='--expect' && args[i+1])expected=args[++i];
    else if(!['--close','--init'].includes(args[i]))throw Error('未知参数 '+args[i]);
  }
  const scope=readTable('requirements.md',4);
  const baseline=file=>readFileSync(join(dir,file),'utf8').match(/基线 +([\da-f]{7,40})\b/i)?.[1];
  const base=baseline('requirements.md');
  if(!base||baseline('evidence.md')!==base)throw Error('范围与证据基线不一致或缺失');
  const hash=createHash('sha256').update(JSON.stringify([base,scope])).digest('hex');
  const lock=join(dir,'scope.sha256');
  if(!existsSync(lock)&&(!args.includes('--init')||close))throw Error('缺少冻结范围 scope.sha256');
  if(existsSync(lock)&&readFileSync(lock,'utf8').trim()!==hash || expected!==undefined&&expected!==hash)
    throw Error('范围变化，请逐项复核差异并记录变更原因。当前摘要 '+hash);
  const ids=new Set(), four=new Set(), pending=new Set(), open=[];
  for(const [id,source,required,condition] of scope){
    if(ids.has(id)||!present(source)||!present(condition))throw Error('重复编号或范围不明 '+id);
    ids.add(id);
    if(condition.includes('四证'))four.add(id);
    for(const mode of required.split('、')){
      if(!modes.has(mode)||pending.has(id+' '+mode))throw Error(id+' 模式无效或重复 '+mode);
      pending.add(id+' '+mode);
    }
  }
  const rows=readTable('evidence.md',7);
  for(const [id,mode,state,implementation,test,actual,reason] of rows){
    const name=id+' '+mode;
    if(!pending.delete(name))throw Error('重复或计划外证据 '+name);
    if(state==='已验'){
      if(![implementation,test,actual].every(verified)||!implementation.includes(base)||four.has(id)&&!['选择=','收件=','定义=','历史='].every(key=>actual.split('；').some(field=>field.startsWith(key)&&verified(field.slice(key.length).trim()))))throw Error(name+' 证据不足，需实现版本、定向和实测结果');
    }else{
      if(!['待实施','部分','待验','阻塞'].includes(state)||!reason||/^(?:无|[-—]+)$/.test(reason))
        throw Error(name+' 证据状态无效或缺少原因');
      open.push([name,state,reason].join(' '));
    }
  }
  if(pending.size)throw Error('缺少证据 '+[...pending].join('、'));
  if(args.includes('--init')&&!existsSync(lock))writeFileSync(lock,hash+'\n',{flag:'wx'});
  for(const line of open)console.log(line);
  console.log(ids.size+' 个编号，'+rows.length+' 条路径，未关闭 '+open.length+' 条。范围摘要 '+hash);
  if(close&&open.length)process.exitCode=2;
}
try{check()}catch(error){console.error(error.message);process.exitCode=1}

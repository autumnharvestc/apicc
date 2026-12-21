import {createHash} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

const [dir,...args]=process.argv.slice(2);
const close=args.includes('--close');
const modes=new Set(['本地','在线','本机','代理','工具','管理端','分享页','离线']);
const openStates=new Set(['待实施','部分','部分实现','替代实现','主动延期','待验','阻塞']);
const present=value=>value && !/^(?:未|尚未|没有|待|CI\s*\d*\s*通过|检查失败|测试失败)/i.test(value) && !/^(?:[-—…]+|待.*|未验.*|未实施.*|TODO.*|TBD.*|N\/A|无|不适用|通过|OK)$/i.test(value);
const verified=value=>present(value) && !/^(?:失败|阻塞|跳过|取消|部分|失败项|未执行|禁用|pass(?:ed)?|fail(?:ed|ure)?|skip(?:ped)?|block(?:ed)?|pending|cancel(?:l?ed)?)$/i.test(value);

function readTable(file,...widths){
  const rows=[];
  for(const raw of readFileSync(join(dir,file),'utf8').split(/\r?\n/)){
    const line=raw.trim();
    if(!line.startsWith('|') || /^\|\s*(?:编号\s*\||:?-{3})/.test(line)) continue;
    const cells=line.slice(1,-1).split('|').map(x=>x.trim());
    if(!line.endsWith('|')||!widths.includes(cells.length)||cells.some(x=>!x))throw Error(file+' 范围或证据列不完整 '+raw);
    if(!/^[A-Z][A-Z0-9]*-\d+$/.test(cells[0]))throw Error('非法编号 '+cells[0]);
    rows.push(cells);
  }
  if(!rows.length)throw Error('空范围或证据 '+file);
  return rows;
}

function observation(actual,entry){
  if(!entry)return actual;
  const [route,boundary,...results]=actual.split('；').map(field=>field.trim()).filter(Boolean);
  if(route!=='入口='+entry || !boundary?.startsWith('边界=') || !verified(boundary.slice(3).trim())
    || openStates.has(boundary.slice(3).trim())
    || results.some(field=>openStates.has(field)||/^(入口|边界)=/.test(field)))return '';
  return results.join('；');
}

function check(){
  if(close&&args.includes("--init"))throw Error("禁止同时冻结与关闭范围");
  if(!dir)throw Error('请提供需求清单目录');
  let expected;
  for(let i=0;i<args.length;i++){
    if(args[i]==='--expect' && args[i+1])expected=args[++i];
    else if(!['--close','--init'].includes(args[i]))throw Error('未知参数 '+args[i]);
  }
  const lock=join(dir,'scope.sha256');
  // Preserve the hash and evidence format of previously frozen four-column scopes.
  const scope=readTable('requirements.md',4,6);
  const legacy=scope[0].length===4;
  if(scope.some(row=>row.length!==scope[0].length)||legacy&&!existsSync(lock))
    throw Error('新范围需为每个独立入口填写能力边界和验收条件，不可混用新旧列');
  const baseline=file=>readFileSync(join(dir,file),'utf8').match(/基线 +([\da-f]{7,40})\b/i)?.[1];
  const base=baseline('requirements.md');
  if(!base||baseline('evidence.md')!==base)throw Error('范围与证据基线不一致或缺失');
  const hash=createHash('sha256').update(JSON.stringify([base,scope])).digest('hex');
  if(!existsSync(lock)&&(!args.includes('--init')||close))throw Error('缺少冻结范围 scope.sha256');
  if(existsSync(lock)&&readFileSync(lock,'utf8').trim()!==hash || expected!==undefined&&expected!==hash)
    throw Error('范围变化，请逐项复核差异并记录变更原因。当前摘要 '+hash);
  const entries=new Map(), four=new Set(), pending=new Set(), open=[];
  for(const row of scope){
    const [id,source,required]=row;
    const condition=row.at(-1);
    if(entries.has(id)||!present(source)||!present(condition))throw Error('重复编号或范围不明 '+id);
    if(!legacy&&(!present(row[3])||row[3].includes('；')||!present(row[4])))throw Error('范围缺少入口或能力边界 '+id);
    entries.set(id,legacy?null:row[3]);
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
      const result=observation(actual,entries.get(id));
      const fields=result.split('；');
      const complete=!four.has(id)||['选择=','收件=','定义=','历史='].every(key=>
        fields.some(field=>field.startsWith(key)&&verified(field.slice(key.length).trim())));
      if(![implementation,test,result].every(verified)||!implementation.includes(base)||!complete)
        throw Error(name+' 证据不足，需实现版本、定向、对应入口、边界观察和实测结果');
    }else{
      if(!openStates.has(state)||!reason||/^(?:无|[-—]+)$/.test(reason))
        throw Error(name+' 证据状态无效或缺少原因');
      open.push([name,state,reason].join(' '));
    }
  }
  if(pending.size)throw Error('缺少证据 '+[...pending].join('、'));
  if(args.includes('--init')&&!existsSync(lock))writeFileSync(lock,hash+'\n',{flag:'wx'});
  for(const line of open)console.log(line);
  console.log(entries.size+' 个编号，'+rows.length+' 条路径，未关闭 '+open.length+' 条。范围摘要 '+hash);
  if(close&&open.length)process.exitCode=2;
}
try{check()}catch(error){console.error(error.message);process.exitCode=1}

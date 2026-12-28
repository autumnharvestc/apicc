import { isDeepStrictEqual } from 'node:util';

function check(condition,message){
  if(!condition)throw new Error('未核对。'+message);
}
const sameNames=(actual,expected)=>Array.isArray(actual)&&isDeepStrictEqual([...actual].sort(),[...expected].sort());

export async function verifyCatalog(client,expected){
  const entries=[],cursors=new Set();
  let cursor;
  do {
    const page=await client.listTools(cursor?{cursor}:undefined);
    entries.push(...page.tools);
    cursor=page.nextCursor;
    check(!cursor||!cursors.has(cursor),'工具页游标重复。');
    if(cursor)cursors.add(cursor);
  } while(cursor);
  check(entries.length&&sameNames(entries.map(item=>item.name),expected),'工具集合存在多余、重复或缺失项。');
  check(entries.every(item=>item.annotations?.readOnlyHint===true&&item.annotations.destructiveHint!==true),
    '工具未声明只读，或仍声明可破坏数据。');
}

export async function verifyCapabilities(project,expectedRemote){
  const facts=await project.operation('capabilities');
  const p=facts?.permissions;
  check(facts?.projectRef===project.projectRef&&p?.read===true&&p.run===false&&p.write===false&&p.stress===false&&p.ai===false,
    '当前项目执行、写入、压测或生成权限超出只读范围。');
  check(Array.isArray(facts.locations)&&facts.locations.every(row=>row.run===false),'存在未确认的执行位置。');
  if(expectedRemote)check(sameNames(p.tools,expectedRemote),'远程能力与本次批准的只读工具不一致。');
  else {
    const local=facts.locations.filter(row=>row.kind==='local');
    check(local.length===1&&local[0].runtime?.node===process.versions.node&&local[0].runtime?.v8===process.versions.v8,
      '未核对本机执行位置及实际运行时。');
  }
}

export async function checkIsolation(main,other,assetRef){
  const initial=await main.asset(assetRef);
  check(initial?.revision,'主项目资产没有版本。');
  let rejected=false;
  try { await other.asset(assetRef); } catch(error) {
    check(error?.code==='target-unavailable','跨项目读取未返回目标不属于项目的准确拒绝。');
    rejected=true;
  }
  check(rejected,'对照项目不应读到主项目资产。');
  const after=await main.asset(assetRef);
  check(isDeepStrictEqual(initial,after),'原项目资产或版本已改变。');
  return initial;
}

// A discarded ticket must leave even the private history unchanged. Capture
// the baseline before preparation, not after a possibly side-effecting reply.
export async function historySnapshot(project){
  const entries=[],seen=new Set(),cursors=new Set();
  let cursor;
  do {
    const page=await project.runs({limit:10,...(cursor?{cursor}:{})});
    check(Array.isArray(page?.items)&&Array.isArray(page.diagnostics)&&
      page.diagnostics.every(row=>row?.count===0),'运行历史缺失或含无法读取、归属不明的记录。');
    for(const row of page.items){
      check(typeof row?.runId==='string'&&row.runId&&typeof row.state==='string'&&row.state&&!seen.has(row.runId),
        '运行编号或状态缺失或重复。');
      seen.add(row.runId);
      const {runId,state,reportId,reportState,definitionRevision}=row;
      entries.push({runId,state,reportId,reportState,definitionRevision});
    }
    cursor=page.nextCursor;
    if(cursor!=null){
      check(typeof cursor==='string'&&cursor&&page.items.length&&!cursors.has(cursor),'运行目录游标无效或重复。');
      cursors.add(cursor);
    }
  } while(cursor);
  return entries;
}

export async function checkDiscard(project,ticketId,receipts,initial){
  const reply=await project.discard(ticketId);
  check(reply?.ticketId===ticketId&&reply.state==='discarded','撤回响应的票据或状态不匹配。');
  check(isDeepStrictEqual(initial,await historySnapshot(project))&&receipts.length===0,
    '准备或撤回后出现运行或实际收件。');
}

export async function checkRunHistory(project,initial,runId,reportId,definitionRevision){
  const entries=await historySnapshot(project);
  const added=entries.find(item=>item.runId===runId);
  check(added&&added.state==='ended'&&added.reportState==='archived'&&
    !!reportId&&added.reportId===reportId&&added.definitionRevision===definitionRevision,
    '运行记录与本次执行、归档或保存版本不一致。');
  check(isDeepStrictEqual(entries.filter(row=>row!==added),initial),'运行历史未恰好新增本次执行。');
}

export async function verifyRevocation(sessionId,probe){
  check(!!sessionId,'未取得原连接的会话标识。');
  for(const session of [sessionId,undefined]){
    const status=await probe(session);
    check(status===401||status===403,session?'原连接撤权后未被明确拒绝。':'新连接撤权后未被明确拒绝。');
  }
}

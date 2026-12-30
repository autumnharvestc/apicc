import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';

// Project and asset selectors always stay paired with the operator's chosen source.
export function checkSelectors(env) {
  const result = {};
  for (const suffix of ['PROJECT_REF','ASSET_REF','ASSET_ID','REVISION','CHANGED_FROM']) {
    const key='APITERN_CHECK_'+suffix;
    const current=env[key], legacy=env['APICC_CHECK_'+suffix];
    if (current!==undefined && legacy!==undefined && current!==legacy)
      throw new Error('验收参数冲突，请核对 '+key+' 与旧名称。');
    result[key]=current??legacy;
  }
  return result;
}

function requireFact(ok, message) {
  if (!ok) throw new Error('未核对。'+message);
}

async function collect(reader, field, owner) {
  const entries=[],seen=new Set(),cursors=new Set();
  const spec=field==='projectRef'?/^project:[A-Za-z0-9_-]{43}$/:/^asset:[A-Za-z0-9_-]{43}$/;
  let cursor,revision;
  do {
    const page=await reader({limit:10,...(cursor?{cursor}:{})});
    requireFact(Array.isArray(page?.items),'目录响应无效。');
    if(owner){
      requireFact(page.projectRef===owner,'资产目录不属于选定项目。');
      requireFact(page.revision && (!revision||revision===page.revision),'翻页期间版本变化，请暂停编辑后重试。');
      revision=page.revision;
    }
    for(const item of page.items) {
      const id=item?.[field];
      requireFact(spec.test(id)&&!seen.has(id),'引用缺失、重复或格式错误。');
      if(owner)requireFact(item.kind,'资产缺少种类。');
      else requireFact(item.workspaceId&&item.groupId&&item.projectId,'项目身份不完整。');
      seen.add(id);entries.push(item);
    }
    cursor=page.nextCursor;
    if(cursor!=null){
      requireFact(typeof cursor==='string'&&cursor.length&&page.items.length&&!cursors.has(cursor),'分页没有进展。');
      cursors.add(cursor);
    }
  } while(cursor);
  return {entries,revision};
}

function sameScope(project,scope) {
  return ['workspaceId','groupId','projectId'].every(key=>project[key]===scope[key]);
}

export async function inspectSelection({mcp,cli,projectRef,assetRef,assetId,expectedScope,expectedRevision,changedFrom,describe=()=>{}}) {
  requireFact(!(assetId&&assetRef),'请单独指定资产编号或当前版本的完整资产引用。');
  requireFact(!changedFrom||assetRef||assetId,'核对改动需要指定资产。');
  const {entries:projects}=await collect(args=>mcp.projects(args),'projectRef');
  const choices=projects.filter(p=>projectRef?p.projectRef===projectRef:expectedScope?sameScope(p,expectedScope):p.name==='发布验收项目');
  if(choices.length!==1){
    for(const project of projects)describe('项目',project.projectRef,project.name);
    requireFact(false,'目标项目不存在或无法唯一定位，请用 APITERN_CHECK_PROJECT_REF 指定当前来源的完整项目引用。');
  }
  const selected=choices[0];
  if(expectedScope)requireFact(sameScope(selected,expectedScope),'在线项目与本场连接信息不一致。');
  const owner=selected.projectRef;
  describe('已选项目',owner,selected.name);
  if(cli){
    const other=(await collect(args=>cli.projects(args),'projectRef')).entries.find(row=>row.projectRef===owner);
    requireFact(other&&sameScope(other,selected),'CLI 与 MCP 项目标识不一致。');
  }
  const detail=mcp.project(owner);
  let match;
  try {
    match=cli?.project(owner);
    const list=handle=>collect(args=>handle.list(args),'assetRef',owner);
    const {entries,revision}=await list(detail);
    requireFact(entries.length,'选定项目没有可核对的资产。');
    if(match){
      const other=await list(match);
      requireFact(other.revision===revision&&isDeepStrictEqual(other.entries.map(row=>row.assetRef),entries.map(row=>row.assetRef)),
        'CLI 与 MCP 的项目版本或资产引用顺序不一致。');
    }
    for(const row of entries)describe('资产',row.assetRef,row.assetId??'',row.kind,row.name??'');
    const candidates=entries.filter(row=>row.assetId===assetId);
    const target=assetRef?entries.find(row=>row.assetRef===assetRef):assetId?candidates.length===1&&candidates[0]:entries[0];
    requireFact(target,'指定资产不属于该项目，或当前版本不可见。');
    const reference=target.assetRef;
    const {revision:readRevision,...projection}=await detail.asset(reference);
    requireFact(readRevision===revision,'项目在读取期间发生变化。');
    requireFact(Array.isArray(projection.references)&&Array.isArray(projection.usedBy),'资产缺少关联信息。');
    if(match){
      const result=await match.asset(reference);
      requireFact(result.projectRef===owner&&result.asset?.assetRef===reference&&(!assetId||result.asset.assetId===assetId),'CLI 详情对象不匹配。');
      requireFact(result.revision===revision&&isDeepStrictEqual(result.data,projection),'CLI 与 MCP 的详情版本或安全投影不一致。');
      await assert.rejects(match.list({projectRef:owner}),error=>error.code==='conflicting_project');
    }
    if(expectedRevision)requireFact(expectedRevision===revision,'未读到指定版本。');
    if(changedFrom)requireFact(changedFrom!==revision,'版本尚未改变。未保存草稿不计入读取结果。');
    return {projectRef:owner,assetRef:reference,revision,count:entries.length};
  } finally {
    detail.close();
    if(match){
      match.close();
      await assert.rejects(match.list(),error=>error.code==='project_closed');
    }
  }
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectSelection, checkSelectors } from '../acceptance/cli-portable/read-selection.mjs';

test('new acceptance selectors honor previous project scopes but never mix conflicting values',()=>{
  for(const suffix of ['PROJECT_REF','ASSET_REF','ASSET_ID','REVISION','CHANGED_FROM']){
    const current='APITERN_CHECK_'+suffix, legacy='APICC_CHECK_'+suffix;
    for(const env of [{[current]:'ok'},{[legacy]:'ok'},{[current]:'ok',[legacy]:'ok'}])
      assert.equal(checkSelectors(env)[current],'ok');
    assert.throws(()=>checkSelectors({[current]:'private-a',[legacy]:'private-b'}),
      error=>error.message.includes(current)&&!error.message.includes('private-'));
  }
});

const ref = (kind,n) => kind+':'+String(n).padStart(43,'0');
const projects=Array.from({length:11},(_,i)=>({
  projectRef:ref('project',i),workspaceId:'w',groupId:'g',projectId:String(i),name:i?'重名':'其他',
}));
const projectRef=projects[10].projectRef;
const assets=Array.from({length:12},(_,i)=>({assetRef:ref('asset',i),assetId:'api:'+i,kind:'api'}));
const assetRef=assets.at(-1).assetRef;
function port(cli=false,overrides={}) {
  const calls=[],closed=[];
  function page(items,cursor,limit){
    const start=Number(cursor??0);
    return {items:items.slice(start,start+limit),...(start+limit<items.length?{nextCursor:String(start+limit)}:{})};
  }
  return {calls,closed,
    projects:async({cursor,limit})=>page(overrides.projects??projects,cursor,limit),
    project(selected){
      let ended=false;
      return {
        async list({cursor,limit,projectRef:conflict}={}){
          if(ended)throw Object.assign(new Error(),{code:'project_closed'});
          if(conflict)throw Object.assign(new Error(),{code:'conflicting_project'});
          return {projectRef:selected,revision:'v2',...page(overrides.assets??assets,cursor,limit)};
        },
        async asset(reference){
          calls.push([selected,reference]);
          const data={references:[],usedBy:[],title:overrides.title??'checked'};
          const revision=overrides.revision??'v2';
          return cli?{projectRef:selected,revision,asset:assets.find(item=>item.assetRef===reference),data}:{revision,...data};
        },
        close(){closed.push(selected);ended=true;},
      };
    },
  };
}

test('ZQ-03 follows independent cursors for the requested project and asset beyond page one',async()=>{
  const mcp=port(),cli=port(true);
  const result=await inspectSelection({mcp,cli,projectRef,assetRef,changedFrom:'v1',expectedRevision:'v2'});
  assert.deepEqual(result,{projectRef,assetRef,revision:'v2',count:12});
  for(const entry of [mcp,cli]){
    assert.deepEqual(entry.calls,[[projectRef,assetRef]]);
    assert.deepEqual(entry.closed,[projectRef]);
  }
});

test('ZQ-03 never substitutes the first project, a same-name peer, an empty page or unrelated asset',async()=>{
  for(const options of [
    {mcp:port()},
    {mcp:port(),projectRef:ref('project',99)},
    {mcp:port(),expectedScope:{workspaceId:'w',groupId:'other',projectId:'10'}},
    {mcp:port(false,{assets:[]}),projectRef},
    {mcp:port(),projectRef,assetRef:ref('asset',99)},
    {mcp:port(false,{projects:[]})},
  ]) {
    await assert.rejects(inspectSelection(options),/未核对/);
    assert.deepEqual(options.mcp.calls,[]);
  }
});

test('ZQ-03 compares the selected revision and safe details and closes both handles on failure', async()=>{
  for(const [overrides,extra] of [
    [{title:'different'},{}],[{revision:'stale'},{}],[{assets:assets.slice(0,10)},{}],
    [{},{changedFrom:'v2'}],[{},{expectedRevision:'v1'}],
  ]){
    const mcp=port(),cli=port(true,overrides);
    await assert.rejects(inspectSelection({mcp,cli,projectRef,assetRef,...extra}),/未核对/);
    assert.deepEqual(mcp.closed,[projectRef]);assert.deepEqual(cli.closed,[projectRef]);
  }
});

test('ZQ-03 can reselect the same definition by full asset identity across revisions',async()=>{
  const selection={mcp:port(),cli:port(true),projectRef,assetId:'api:11',changedFrom:'v1'};
  assert.equal((await inspectSelection(selection)).assetRef,assetRef);
  await assert.rejects(inspectSelection({...selection,assetId:'api:missing'}),/未核对/);
});

test('ZQ-03 does not count a repeated page as progress', async()=>{
  const mcp={...port(),projects:async()=>({items:projects,nextCursor:'stuck'})};
  await assert.rejects(inspectSelection({mcp,projectRef}),/未核对/);
});

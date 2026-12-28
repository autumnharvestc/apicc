import assert from 'node:assert/strict';
import test from 'node:test';
import { checkIsolation, checkDiscard, historySnapshot, checkRunHistory, verifyCatalog, verifyCapabilities, verifyRevocation } from '../acceptance/cli-portable/read-guards.mjs';

const expected=['list-assets','capabilities'];
const tool=(name,annotations={readOnlyHint:true})=>({name,annotations});
const tools=expected.map(name=>tool(name));
const client=rows=>({listTools:async()=>({tools:rows})});
test('ZQ-04 rejects missing capabilities, mixed annotations, extra or duplicate tools',async()=>{
  await verifyCatalog(client(tools),expected);
  for(const rows of [[tools[0]],[...tools,tools[0]],[...tools,tool('new-operation')],[tool('list-assets',{}),tools[1]],
    [tool('list-assets',{readOnlyHint:true,destructiveHint:true}),tools[1]]]){
    await assert.rejects(verifyCatalog(client(rows),expected));
  }
});

test('ZQ-04 requires the authorized project and every runtime location to be read-only',async()=>{
  const permissions={read:true,run:false,write:false,stress:false,ai:false,tools:expected};
  const facts={projectRef:'project-A',permissions,locations:[{kind:'agent',run:false}]};
  const selected={projectRef:facts.projectRef,operation:async()=>facts};
  await verifyCapabilities(selected,expected);
  await assert.rejects(verifyCapabilities(selected),/本机执行位置/);
  const runtime={node:process.versions.node,v8:process.versions.v8};
  const withRuntime=runtime=>({...selected,operation:async()=>({...facts,locations:[{kind:'local',run:false,runtime}]})});
  await verifyCapabilities(withRuntime(runtime));
  await assert.rejects(verifyCapabilities(withRuntime({...runtime,v8:'wrong'})),/本机执行位置/);
  for(const other of [{projectRef:'other'},{locations:[{run:true}]},{permissions:{...permissions,tools:['list-assets']}},
    {permissions:{...permissions,write:true}},{permissions:{...permissions,stress:true}}]){
    await assert.rejects(verifyCapabilities({...selected,operation:async()=>({...facts,...other})},expected));
  }
});

const failure=code=>Object.assign(new Error('synthetic'),{code});
test('ZQ-04 accepts only the expected cross-project error and re-reads the unchanged source', async()=>{
  const main={asset:async()=>({revision:'r1',references:[]})};
  const other=code=>({asset:async()=>{throw failure(code);}});
  await checkIsolation(main,other('target-unavailable'),'asset');
  for(const code of ['tool_error','invalid_receipt','timeout','forbidden','connection_lost']){
    await assert.rejects(checkIsolation(main,other(code),'asset'));
  }
  let reads=0;
  await assert.rejects(checkIsolation({asset:async()=>({revision:String(++reads)})},other('target-unavailable'),'asset'));
});

test('ZQ-04 requires matching discard state and no run or service receipt',async()=>{
  const mock={runs:async()=>({items:[],diagnostics:[]}),discard:async ticketId=>({ticketId,state:'discarded'})};
  await checkDiscard(mock,'selected',[],[]);
  for(const reply of [{ticketId:'other',state:'discarded'},{ticketId:'selected',state:'pending'},{}]){
    await assert.rejects(checkDiscard({...mock,discard:async()=>reply},'selected',[],[]));
  }
  const initial=await historySnapshot(mock);
  const unexpected={runId:'unexpected',state:'ended'};
  for(const page of [{items:[unexpected],diagnostics:[]},{items:[],diagnostics:[{count:1,code:'unattributable'}]},{items:[]}]){
    await assert.rejects(checkDiscard({...mock,runs:async()=>page},'selected',[],initial));
  }
  await assert.rejects(checkDiscard(mock,'selected',[{}],initial));
});

test('ZQ-04 requires a single matching archived run across every history page',async()=>{
  const current={runId:'new',state:'ended',reportState:'archived',reportId:'report-new',definitionRevision:'saved'};
  const old={...current,runId:'old',reportId:'report-old'};
  const pages=(items,prior=[old])=>({runs:async({cursor})=>cursor?{items:prior,diagnostics:[]}:{items,diagnostics:[],nextCursor:'next'}});
  const initial=await historySnapshot({runs:async()=>({items:[old],diagnostics:[]})});
  const inspect=(items,prior)=>checkRunHistory(pages(items,prior),initial,'new','report-new','saved');
  await inspect([current]);
  for(const patch of [{runId:'another'},{reportId:'wrong'},{state:'running'},{reportState:'pending'},{definitionRevision:'other'}])
    await assert.rejects(inspect([{...current,...patch}]));
  await assert.rejects(inspect([current,current]),/重复/);
  await assert.rejects(inspect([current],[]),/未恰好新增/);
  await assert.rejects(inspect([current,{...current,runId:'another'}]),/未恰好新增/);
  await assert.rejects(historySnapshot({runs:async()=>({items:[old],diagnostics:[],nextCursor:'next'})}),/重复/);
});

test('ZQ-04 checks both existing and new connections while the client remains open',async()=>{
  const calls=[];
  await verifyRevocation('current',async id=>{calls.push(id);return 403;});
  assert.deepEqual(calls,['current',undefined]);
  for(const status of [200,404,429,503]){
    await assert.rejects(verifyRevocation('current',async id=>id?status:403));
    await assert.rejects(verifyRevocation('current',async id=>id?403:status));
  }
  await assert.rejects(verifyRevocation('current',async()=>{throw failure('connection_lost');}));
});

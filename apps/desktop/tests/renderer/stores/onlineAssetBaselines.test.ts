// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import OnlineApiEditor from '../../../src/renderer/src/components/OnlineApiEditor.vue';
import CasePanel from '../../../src/renderer/src/components/CasePanel.vue';
import OnlineRequestTabs from '../../../src/renderer/src/components/OnlineRequestTabs.vue';
import { createI18nInstance } from '../../../src/renderer/src/i18n/index.js';
import { adoptContractRows, planContractTests, reviewEditedContract } from '@apitern/core/schema';
import { createHash } from 'node:crypto';
import { ContractWorkspaceSchema, decodeContractProjectFiles, encodeContractProjectFiles, type ApiAsset, type ContractProject, type JsonValue, type SchemaNode } from '@apitern/core';
import { projectAssetsManifestHash } from '@apitern/execution/host';
import { workspaceFixture } from '../../../../../packages/core/tests/helpers/contractFixtures.js';
import { createMemoryApi } from '../../../src/renderer/src/api/memory.js';
import { createOnlineStore } from '../../../src/renderer/src/stores/online.js';
import { createOnlineProjectAdapter } from '../../../src/renderer/src/stores/onlineProjectAdapter.js';
import { createOnlineSession } from '../../../src/main/online/session.js';
import { createOnlineClient } from '../../../src/main/online/client.js';
import { createOnlineExecutionHost } from '../../../src/main/online/execution.js';
import { readOnlineProject } from '../../../src/main/online/projectAssets.js';
import type { ApiccApi } from '../../../src/shared/types.js';
import { rebaseOnlineApiDraft } from '../../../src/renderer/src/stores/onlineAssetBaseline.js';
import { applyDirectoryChange, duplicateAsset, type DirectoryChange } from '../../../src/shared/directoryChange.js';

const context={serverId:'https://control.test/api/v1',ownerId:'7',scope:{workspaceId:'11',groupId:'22',projectId:'33'}};
const clone=<T,>(value:T):T=>JSON.parse(JSON.stringify(value));
it("keeps the deleted target review until its own tab is explicitly discarded", async () => {
  const f = await fixture("directory");
  const { i18n } = createI18nInstance();
  const tabs = mount(OnlineRequestTabs, { attachTo: document.body,
    props: { online: f.online, showingDraft: false, writable: true }, global: { plugins: [i18n] } });
  try {
    f.draft().contract.request.path = "/keep-my-input";
    await f.remote(project => { project.collections[0]!.apis.splice(0, 1); });
    await f.save();
    const feedback = f.online.execution.saveFeedback;
    expect(feedback?.review?.()?.deleted).toBe(true);
    const close = () => tabs.get(".request-tab-close").trigger("click");
    await close();
    document.querySelector<HTMLButtonElement>('[data-testid="dialog-cancel"]')!.click();
    await nextTick();
    expect(feedback?.review?.()?.rows.find(row => row.field === "path")?.mine).toBe("/keep-my-input");
    await close();
    document.querySelector<HTMLButtonElement>('[data-testid="dialog-confirm"]')!.click();
    await nextTick();
    expect(f.online.execution.saveFeedback).toBeNull();
    expect(feedback?.review?.()).toBeUndefined();
    expect(f.calls.filter(c => c.method === "PUT")).toHaveLength(0);
  } finally { tabs.unmount(); await f.close(); }
});
it.each(["directory", "adapter"] as const)("reviews conflicting fields in %s and rechecks another member's next change before retry",async route=>{
  const f=await fixture(route);
  try {
    f.draft().contract.request.path="/mine";
    f.draft().contract.metadata.name="Mine";
    f.draft().documentation="Keep";
    await f.remote(p=>{
      const a=p.collections[0]!.apis[0]!;
      a.contract.request.path="/peer";
      a.contract.metadata.name="Peer";
      a.contract.metadata.description="Other";
    });
    const save=async()=>{ if(route==="adapter") await expect(f.save()).rejects.toThrow("online-save-feedback"); else await f.save(); };
    await save();
    const first=f.online.execution.saveFeedback?.review?.();
    expect(first?.rows.filter(row=>row.conflict).length).toBe(2);
    expect(first?.apply({"metadata.name":"latest","request.path":"mine"})).toBe(true);
    expect(f.draft().contract.metadata).toMatchObject({name:"Peer",description:"Other"});
    expect(f.draft().documentation).toBe("Keep");
    expect(f.draft().contract.request.path).toBe("/mine");
    expect(f.calls.filter(c=>c.method==="PUT")).toHaveLength(0);
    await f.remote(p=>{p.collections[0]!.apis[0]!.contract.request.path="/again"});
    await save();
    const second=f.online.execution.saveFeedback?.review?.();
    expect(second?.rows.find(row=>row.id==="request.path")?.latest).toBe("/again");
    expect(second?.apply({"request.path":"mine"})).toBe(true);
    expect(f.calls.filter(c=>c.method==="PUT")).toHaveLength(0);
    await f.save();
    expect(f.current().contract).toMatchObject({metadata:{name:"Peer",description:"Other"},request:{path:"/mine"}});
    expect(f.current().documentation).toBe("Keep");
    expect(f.calls.filter(c=>c.method==="PUT")).toHaveLength(1);
  }finally{await f.close()}
});
it("accepts both members' independent case fields without submitting the API draft",async()=>{
  const f=await fixture("adapter");
  try {
    const current=f.draft().cases[0]!;
    current.name="Local case";
    f.draft().documentation="Local only";
    await f.remote(p=>{p.collections[0]!.apis[0]!.cases[0]!.tags=["remote"]});
    await f.adapter.editor.saveCaseDraft({caseId:current.id,scope:current.scope});
    expect(f.current().cases[0]).toMatchObject({name:"Local case",tags:["remote"]});
    expect(f.current().documentation).not.toBe("Local only");
    expect(f.draft().documentation).toBe("Local only");
    const slot=f.adapter.editor.sessions[f.adapter.editor.activeKey!]!;
    expect(f.draft().cases[0]).toEqual(f.current().cases[0]);
    expect(JSON.parse(slot.snapshot).cases[0]).toEqual(f.current().cases[0]);
  }finally{await f.close()}
});
it('only advances an unchanged API source after accepting an unrelated online update',async()=>{
  const f=await fixture('adapter');
  try {
    const session=f.adapter.editor.sessions[f.adapter.editor.activeKey!]!;
    const first=session.sourceApiRevision;
    f.draft().contract.request.path='/pending';
    await f.remote(p=>{p.name='Independent project change'},true);
    const accepted=f.online.execution.view!.assets.manifestHash;
    expect(accepted).not.toBe(first);
    expect(session.sourceApiRevision).toBe(accepted);
    expect(f.draft().contract.request.path).toBe('/pending');
    await f.remote(p=>{p.collections[0]!.apis[0]!.contract.request.path='/changed'},true);
    expect(f.online.execution.view!.assets.manifestHash).not.toBe(accepted);
    expect(session.sourceApiRevision).toBe(accepted);
    expect(f.draft().contract.request.path).toBe('/pending');
    expect(f.calls.filter(row=>row.method==='PUT')).toHaveLength(0);
  }finally{await f.close()}
});
it('can bind a newly saved dataset to an open case while retaining the old reference baseline',async()=>{
  const f=await fixture('adapter');
  try {
    const id=crypto.randomUUID();
    await f.remote(p=>(p.datasets??=[]).push({formatVersion:1,id,name:"AI rows",columns:["page"],rows:[{page:2}]}),true);
    f.draft().cases[0]!.dataDriver={kind:"dataset",datasetId:id};
    const saveCase=()=>{
      const item=f.draft().cases[0]!,session=f.adapter.editor.sessions[f.adapter.editor.activeKey!]!;
      return f.adapter.bridge.caseDraftSave({...f.locator,caseId:item.id,scope:item.scope},item,session.sourceApiRevision,[],[]);
    };
    await saveCase();
    expect(f.current().cases[0]!.dataDriver).toEqual({kind:"dataset",datasetId:id});
    expect(f.calls.filter(row=>row.method==='PUT')).toHaveLength(1);
    await f.remote(p=>{p.datasets!.find(d=>d.id===id)!.rows=[{page:4}]},true);
    f.draft().cases[0]!.name='Preserve my edits';
    await expect(saveCase()).rejects.toThrow("online-save-feedback");
    expect(f.online.execution.saveFeedback).toMatchObject({status:'conflict',conflict:{reason:'dependency-changed'}});
  }finally{await f.close()}
});

it.each(["selected", "unrelated", "before-selection", "after-independent-save"] as const)("checks a new dataset against the first pending case binding (%s)", async change => {
  const f = await fixture("adapter");
  try {
    const id = crypto.randomUUID(), other = crypto.randomUUID();
    const original = clone(f.current().cases[0]!);
    f.draft().documentation = "Unsaved API documentation";
    await f.remote(p => (p.datasets ??= []).push(...[id, other].map((key, i) =>
      ({ formatVersion: 1 as const, id: key, name: "Generated " + i, columns: ["page"], rows: [{ page: 2 }] }))), true);
    const changeRows = (key: string) => f.remote(p => { p.datasets!.find(d => d.id === key)!.rows = [{ page: 4 }]; }, true);
    if (change === "after-independent-save") {
      await f.save();
      expect(f.current().documentation).toBe("Unsaved API documentation");
    }
    if (change === "before-selection" || change === "after-independent-save") await changeRows(id);
    const before = f.calls.filter(call => call.method === "PUT").length;
    const active = f.draft().cases[0]!;
    active.name = "My unsaved case";
    active.dataDriver = { kind: "dataset", datasetId: id };
    if (change === "selected" || change === "unrelated") await changeRows(change === "selected" ? id : other);
    const session = f.adapter.editor.sessions[f.adapter.editor.activeKey!]!;
    const save = f.adapter.bridge.caseDraftSave({ ...f.locator, caseId: active.id, scope: active.scope }, active, session.sourceApiRevision, [], []);
    if (change === "selected") {
      await expect(save).rejects.toThrow("online-save-feedback");
      expect(f.online.execution.saveFeedback).toMatchObject({ status: "conflict", conflict: { reason: "dependency-changed" } });
      expect(f.current().cases[0]).toEqual(original);
      expect(f.calls.filter(call => call.method === "PUT")).toHaveLength(0);
    } else {
      await save;
      expect(f.current().cases[0]).toMatchObject({ name: "My unsaved case", dataDriver: { datasetId: id } });
      expect(f.calls.filter(call => call.method === "PUT")).toHaveLength(before + 1);
    }
    expect(f.draft().cases[0]).toMatchObject({ name: "My unsaved case", dataDriver: { datasetId: id } });
    expect(f.draft().documentation).toBe("Unsaved API documentation");
  } finally { await f.close(); }
});

it.each([
  ["adapter", "model"], ["adapter", "component"],
  ["directory", "model"], ["directory", "component"],
] as const)("protects a newly referenced %s %s changed before the first API save", async (route, kind) => {
  const f = await fixture(route);
  try {
    const id = crypto.randomUUID();
    f.draft().documentation = "Keep pending documentation";
    const request = f.draft().contract.request;
    if (request.protocol !== "http") throw Error("HTTP fixture required");
    if (kind === "model") {
      await f.remote(p => p.models.push({ formatVersion: 1, id, name: "New model", description: "", schema: { kind: "scalar", type: "string" } }), true);
      request.body = { kind: "json", content: '"value"', schema: { kind: "modelRef", modelId: id } };
      await f.remote(p => { p.models.find(m => m.id === id)!.schema = { kind: "scalar", type: "integer" }; }, true);
    } else {
      await f.remote(p => p.components.push({ formatVersion: 1, id, name: "New header", description: "", kind: "parameter",
        definition: { location: "header", name: "X-New", schema: { kind: "scalar", type: "string" }, required: false, description: "" } }), true);
      request.headers.push({ kind: "componentRef", id: crypto.randomUUID(), componentId: id, expectedKind: "parameter", enabled: true, value: "value" });
      await f.remote(p => { p.components.find(c => c.id === id)!.name = "Changed header"; }, true);
    }
    const draft = clone(f.draft());
    await f.save().catch(() => {});
    expect(f.online.execution.saveFeedback).toMatchObject({ status: "conflict", conflict: { reason: "dependency-changed" } });
    expect(f.draft()).toEqual(draft);
    expect(f.calls.filter(call => call.method === "PUT")).toHaveLength(0);
  } finally { await f.close(); }
});

async function fixture(route:'directory'|'adapter',configure?:(project:ContractProject)=>void){
  let project=ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  configure?.(project); let revision=1;
  const calls:Array<{method:string;body?:unknown}>=[];
  let hold: { entered:()=>void; wait:Promise<void> }|undefined;
  const assets=()=>{
    const files=[...encodeContractProjectFiles(project).files].map(([path,content])=>({path,content,version:String(revision),hash:createHash('sha256').update(content).digest('hex'),size:Buffer.byteLength(content)}));
    return {...context.scope,format:'contract-files-v1' as const,contractProjectId:project.id,version:String(revision),manifestHash:projectAssetsManifestHash(files),files};
  };
  const fetcher:typeof fetch=async(url,init)=>{
    if(String(url).endsWith('/auth/login'))return Response.json({token:'synthetic-session',expiresAt:'2030-01-01T00:00:00Z',user:{id:'7',username:'member',displayName:'Member',role:'USER',disabled:false}});
    if(!String(url).endsWith('/assets'))throw Error('unexpected-owned-request');
    const method=init?.method??'GET';
    const delta=init?.body?JSON.parse(String(init.body)):undefined; calls.push({method,body:delta});
    if(method==='PUT'){
      if(delta.expectedVersion!==String(revision))return Response.json({code:'version_conflict'},{status:409});
      const gate=hold; hold=undefined; if(gate){gate.entered();await gate.wait;}
      const files=new Map(assets().files.map(file=>[file.path,file.content]));
      for(const file of delta.changes)files.set(file.path,file.content);
      for(const path of delta.deletes)files.delete(path);
      const decoded=await decodeContractProjectFiles(files);
      if(!decoded.project||decoded.problems.length||decoded.readOnly)throw Error('invalid-owned-asset-delta');
      project=decoded.project; revision++;
    }
    return Response.json(assets());
  };
  const session=createOnlineSession({createClient:(baseUrl,hooks)=>createOnlineClient({baseUrl,fetch:fetcher,onUnauthorized:hooks.onUnauthorized}),tokenStore:{save(){},load(){return null;},clear(){}}});
  await session.login({baseUrl:'https://control.test',username:'member',password:'password'});
  session.openWorkspace({workspaceId:'11',name:'Workspace',myRole:'EDITOR'});
  const host=createOnlineExecutionHost({session,fetch:fetcher});
  const api=createMemoryApi(); api.onlineExecution=input=>host.handle(input) as ReturnType<ApiccApi['onlineExecution']>;
  const online=createOnlineStore({api,storage:localStorage});
  online.activeBaseUrl='https://control.test'; online.user={id:'7',username:'member',displayName:'Member'}; online.loggedIn=true;
  online.activeWorkspaceId='11';
  online.sessions['11']={workspace:{id:'11',name:'Workspace',myRole:'EDITOR'},baseUrl:'https://control.test',projects:[{id:'33',groupId:'22',name:project.name,myRole:'EDITOR'}],tree:null,buffers:{},activeEditorPath:null};
  online.execution.activate(context); online.execution.setVisible(true); online.execution.acceptDirectoryView(context,await readOnlineProject(assets(),context));
  const adapter=createOnlineProjectAdapter(online.execution,api,()=>false,()=>true);
  const locator={...adapter.locator(),collectionId:project.collections[0]!.id,folderIds:[],apiId:project.collections[0]!.apis[0]!.contract.id};
  const path=`33/collections/${locator.collectionId}/apis/${locator.apiId}/api.yaml`;
  if(route==='directory')await online.selectNode('api',path); else await adapter.editor.load(locator);
  return {
    online,adapter,calls,locator,api,
    draft:()=>route==='directory'?online.editorApi!:adapter.editor.api!,
    current:()=>project.collections[0]!.apis[0]!,
    save:()=>route==='directory'?online.saveApi():adapter.editor.save(),
    async remote(change:(project:ContractProject)=>void,accept=false){change(project);revision++;if(accept)online.execution.acceptDirectoryView(context,await readOnlineProject(assets(),context));},
    holdNextPut(){let release!:()=>void,entered!:()=>void;const wait=new Promise<void>(resolve=>{release=resolve;});const started=new Promise<void>(resolve=>{entered=resolve;});hold={wait,entered};return {started,release};},
    async close(){adapter.stop();online.execution.setVisible(false);await host.close();},
  };
}

it.each(["before","after"] as const)("keeps the reauthorized version when an old write returns %s reauthorization",async timing=>{
  const f=await fixture("adapter");
  let release!:()=>void,ready!:()=>void, denied=false;
  const wait=new Promise<void>(resolve=>{release=resolve;});
  const written=new Promise<void>(resolve=>{ready=resolve;});
  const real=f.api.onlineExecution, execution=f.online.execution;
  f.api.onlineExecution=async input=>{
    if(input.operation==="assets" && denied) throw Error("online-project-access-lost");
    const response=await real(input);
    if(input.operation==="saveAssetEdit"){ready();await wait;}
    return response;
  };
  try{
    f.draft().contract.metadata.name="mine-v2";
    const save=f.save().then(()=>"applied",()=> "withheld");
    await written;
    expect(f.current().contract.metadata.name).toBe("mine-v2");
    denied=true;
    expect(await execution.checkForUpdates()).toBe(false);
    expect(execution.projectAccessLost).toBe(true);
    if(timing==="before"){release();await save;}
    await f.remote(project=>{project.collections[0]!.apis[0]!.contract.metadata.name="theirs-v3";});
    denied=false;
    expect(await execution.checkForUpdates()).toBe(true);
    release();await save;
    expect(execution.view?.assets.version).toBe("3");
    expect(execution.project?.collections[0]!.apis[0]!.contract.metadata.name).toBe("theirs-v3");
    expect(execution.confirmedProject()!.collections[0]!.apis[0]!.contract.metadata.name).toBe("theirs-v3");
    expect(f.calls.filter(call=>call.method==="PUT")).toHaveLength(1);
  }finally{release();await f.close();}
});

function orderApi(project: ContractProject) {
  const api = project.collections[0]!.apis[0]!, request = api.contract.request;
  if (request.protocol !== "http") throw Error("HTTP expected");
  request.method = "POST";
  request.body = { kind: "json", content: '{"quantity":4}', schema: { kind: "object", required: ["quantity"],
    properties: { quantity: { kind: "scalar", type: "integer", minimum: 1, maximum: 100 } }, additionalProperties: true } };
  return api;
}

it.each(["debug", "design"] as const)("reviews cases saved from Test after opening the online %s tab", async tab => {
  const f = await fixture("directory", orderApi);
  const { online, adapter: { editor } } = f;
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  const wrapper = mount(OnlineApiEditor, { props: { online }, global: { plugins: [i18n] } });
  const puts = () => f.calls.filter(call => call.method === "PUT").length;
  const body = new DOMWrapper(document.body);
  const open = async () => {
    await wrapper.get('[data-testid="online-save-btn"]').trigger("click");
    await flushPromises();
    expect(online.saving).toBe(false);
    return body.get('[data-testid="contract-impact"]');
  };
  try {
    const path = online.editorPath!;
    await editor.load(f.locator);
    const resources = await editor.contractResources();
    const row = planContractTests(f.current(), resources).rows.find(item => item.field === "body.quantity" && item.input === 100)!;
    const [generated] = adoptContractRows([{ ...row, name: "生成上界" }], () => crypto.randomUUID());
    await editor.appendContractCases(editor.sessions[editor.activeKey!]!.sourceApiRevision, [generated!], resources);
    const manual = { ...clone(generated!), id: crypto.randomUUID(), name: "手写上界", tags: [],
      assertions: [{ id: "hand", target: "status" as const, op: "eq", expected: "200" }] };
    await editor.saveCaseDraft({ caseId: manual.id, scope: manual.scope }, [], [], manual);
    expect(puts()).toBe(2);
    const before = clone(f.current());
    expect(online.execution.confirmedProject()!.collections[0]!.apis[0]!.cases).toEqual(before.cases);
    await online.selectNode("api", path);
    await wrapper.get(`[data-testid="online-${tab}-tab"]`).trigger("click");
    const request = f.draft().contract.request;
    if (request.protocol !== "http" || request.body.kind !== "json" || request.body.schema?.kind !== "object") throw Error("JSON expected");
    request.body.schema.properties.quantity!.maximum = 50;
    const review = await open();
    expect(review.text()).toContain("100 → 50");
    expect(review.text()).toContain("相邻越界值 51");
    const rows = review.findAll("article");
    expect(rows.find(r => r.text().includes("生成上界"))!.findAll("[data-suggestion]").map(r => r.attributes("data-suggestion"))).toEqual(["50", "51"]);
    expect(rows.find(r => r.text().includes("手写上界"))!.text()).toContain("保留原用例");
    await review.get('[data-suggestion="50"]').setValue(true);
    await body.get('[data-testid="impact-cancel"]').trigger("click");
    expect(puts()).toBe(2);
    expect(f.current()).toEqual(before);
    const obsolete = await open();
    await obsolete.get('[data-suggestion="50"]').setValue(true);
    if (tab === "debug") {
      // Reuse the tab across a second independent write while the dialog is open.
      const hand = editor.api!.cases.find(c => c.id === manual.id)!;
      hand.name = "手写用例新名称";
      await editor.saveCaseDraft({ caseId: hand.id, scope: hand.scope });
      before.cases.find(c => c.id === hand.id)!.name = hand.name;
    } else {
      // A synchronous edit after clicking Confirm precedes the await continuation.
      body.get<HTMLButtonElement>('[data-testid="impact-confirm"]').element.click();
      f.draft().documentation = "第二次编辑";
    }
    await flushPromises();
    expect(body.find('[data-testid="contract-impact"]').exists()).toBe(false);
    expect(f.current()).toEqual(before);
    const count = tab === "debug" ? 3 : 2;
    expect(puts()).toBe(count);
    const again = await open();
    expect(again.find("[data-suggestion]:checked").exists()).toBe(false);
    await again.get('[data-suggestion="50"]').setValue(true);
    await again.get('[data-suggestion="51"]').setValue(true);
    expect(again.findAll("[data-suggestion]:checked")).toHaveLength(1);
    const manualName = tab === "design" ? "未保存的手写名称" : "手写用例新名称";
    if (tab === "design") editor.api!.cases.find(c => c.id === manual.id)!.name = manualName;
    await body.get('[data-testid="impact-confirm"]').trigger("click");
    await vi.waitFor(() => expect(online.saving).toBe(false));
    expect(puts()).toBe(count + 1);
    expect(f.current().contract.request).toMatchObject({ body: { schema: { properties: { quantity: { maximum: 50 } } } } });
    expect(f.current().cases.find(c => c.id === generated!.id)).toMatchObject({ name: "生成上界", tags: ["OpenAPI", "above"],
      requestOverride: { body: { content: '{"quantity":51}' } }, assertions: generated!.assertions });
    const others = (api: ApiAsset) => api.cases.filter(c => c.id !== generated!.id);
    expect(others(f.current())).toEqual(others(before));
    expect(f.draft()).toEqual(f.current());
    expect(online.editorDirty).toBe(false);
    await editor.load(f.locator);
    expect(editor.api!.cases.find(c => c.id === generated!.id)).toMatchObject({ requestOverride: { body: { content: '{"quantity":51}' } } });
    expect(editor.api!.cases.find(c => c.id === manual.id)).toMatchObject({ name: manualName, requestOverride: { body: { content: '{"quantity":100}' } } });
    expect(JSON.parse(editor.snapshot)).toEqual(f.current());
    expect(editor.sessions[editor.activeKey!]!.sourceApiRevision).toBe(online.execution.view!.assets.manifestHash);
    expect(editor.dirty).toBe(tab === "design");
    const panel = mount(CasePanel, { props: { editor, cases: f.adapter.cases, workbench: true }, global: { plugins: [i18n] } });
    try {
      for (const [name, content] of [[manualName, '{"quantity":100}'], ["生成上界", '{"quantity":51}']] as const) {
        await panel.findAll('[data-testid="case-row"] .case-choice').find(button => button.text() === name)!.trigger("click");
        await panel.get('[data-testid="custom-body"]').trigger("click");
        expect(panel.get<HTMLTextAreaElement>('[data-testid="case-request-fields"] textarea').element.value).toBe(content);
      }
      expect(puts()).toBe(count + 1);
      expect(online.execution.submissions).toHaveLength(0);
    } finally { panel.unmount(); }
  } finally { wrapper.unmount(); await f.close(); }
});

function generatedOrder(project: ContractProject) {
  const api = orderApi(project);
  const row = planContractTests(api, project).rows.find(item => item.field === "body.quantity" && item.input === 100)!;
  api.cases.push(...adoptContractRows([row], () => crypto.randomUUID()));
}

it("keeps a conflicting test override reviewable after a directory boundary update", async () => {
  const f = await fixture("directory", generatedOrder);
  const { editor } = f.adapter;
  try {
    await editor.load(f.locator);
    const item = editor.api!.cases.at(-1)!;
    const request = f.draft().contract.request;
    if (item.requestOverride?.protocol !== "http" || item.requestOverride.body.kind !== "json" ||
      request.protocol !== "http" || request.body.kind !== "json" || request.body.schema?.kind !== "object") throw Error("JSON expected");
    item.requestOverride.body.content = '{"quantity":99}';
    request.body.schema.properties.quantity!.maximum = 50;
    const update = reviewEditedContract(f.current(), clone(f.draft()), f.online.execution.confirmedProject()!).find(row => row.replace && row.suggestion === 51)!;
    await f.online.saveApi([update.changeId!]);
    await editor.load(f.locator);
    expect(editor.api!.cases.at(-1)).toMatchObject({ requestOverride: { body: { content: '{"quantity":99}' } } });
    await expect(editor.saveCaseDraft({ caseId: item.id, scope: item.scope })).rejects.toThrow("online-save-feedback");
    expect(f.online.execution.saveFeedback?.review?.()?.rows.find(row => row.id === "case.requestOverride")).toMatchObject({
      conflict: true, mine: { body: { content: '{"quantity":99}' } }, latest: { body: { content: '{"quantity":51}' } },
    });
    expect(f.calls.filter(call => call.method === "PUT")).toHaveLength(1);
  } finally { await f.close(); }
});

it("refreshes a confirmed directory edit while an unrelated project update awaits review", async () => {
  const f = await fixture("directory", generatedOrder);
  try {
    const { editor } = f.adapter;
    await editor.load(f.locator);
    const request = f.draft().contract.request;
    if (request.protocol !== "http" || request.body.kind !== "json" || request.body.schema?.kind !== "object") throw Error("JSON expected");
    request.body.schema.properties.quantity!.maximum = 50;
    const update = reviewEditedContract(f.current(), clone(f.draft()), f.online.execution.confirmedProject()!).find(row => row.replace && row.suggestion === 51)!;
    await f.remote(p => { p.name = "Unreviewed change"; });
    await f.online.saveApi([update.changeId!]);
    expect(f.online.execution.hasProjectUpdates).toBe(true);
    expect(f.online.execution.confirmedProject()!.name).not.toBe("Unreviewed change");
    expect(f.current().cases.at(-1)).toMatchObject({ requestOverride: { body: { content: '{"quantity":51}' } } });
    expect(editor.api).toEqual(f.current());
  } finally { await f.close(); }
});

it("does not reapply old boundary IDs to a subsequently changed case set", async () => {
  const f = await fixture("directory", generatedOrder);
  try {
    const request = f.draft().contract.request;
    if (request.protocol !== "http" || request.body.kind !== "json" || request.body.schema?.kind !== "object") throw Error("JSON expected");
    request.body.schema.properties.quantity!.maximum = 50;
    const old = reviewEditedContract(f.current(), clone(f.draft()), f.online.execution.confirmedProject()!).find(row => row.suggestion === 50)!;
    await f.remote(project => { project.collections[0]!.apis[0]!.cases.at(-1)!.name = "Another editor"; }, true);
    const changed = clone(f.current());
    await f.online.saveApi([old.changeId!]);
    expect(f.calls.filter(call => call.method === "PUT")).toHaveLength(0);
    expect(f.current()).toEqual(changed);
    expect(f.online.editorDirty).toBe(true);
  } finally { await f.close(); }
});

it.each(['directory','adapter'] as const)('saves only a reviewed boundary replacement and the changed contract together via %s', async route => {
  const f = await fixture(route, generatedOrder);
  try {
    const before = clone(f.current()), request = f.draft().contract.request;
    if (request.protocol !== "http" || request.body.kind !== "json" || request.body.schema?.kind !== "object") throw Error("JSON expected");
    request.body.schema.properties.quantity!.maximum = 50;
    const choices = reviewEditedContract(before, clone(f.draft()), f.online.execution.confirmedProject()!).filter(row => row.replace);
    expect(choices.map(item => item.suggestion)).toEqual([50,51]);
    const selected = [choices[0]!.changeId!];
    if (route === 'directory') await f.online.saveApi(selected);
    else await f.adapter.editor.save(selected);
    expect(f.calls.filter(item => item.method === 'PUT')).toHaveLength(1);
    expect(f.current().cases.slice(0,-1)).toEqual(before.cases.slice(0,-1));
    expect(f.current().cases.at(-1)).toMatchObject({ id: before.cases.at(-1)!.id, requestOverride: { body: { content: '{"quantity":50}' } } });
    expect(f.draft().cases).toEqual(f.current().cases);
  } finally { await f.close(); }
});

it('copies the pending request together with cases saved independently after opening its tab', async () => {
  const f = await fixture('directory');
  try {
    const { online } = f, path = online.editorPath!;
    const original = clone(f.draft());
    expect(online.directoryCopyDraft(path)).toBeUndefined();
    f.draft().contract.request.path = '/pending';
    const savedCase = { ...clone(original.cases[0]!), id: crypto.randomUUID(), name: 'Saved from Test' };
    await f.remote(project => project.collections[0]!.apis[0]!.cases.push(savedCase), true);
    const draft = online.directoryCopyDraft(path)!;
    expect(draft.contract.request.path).toBe('/pending');
    expect(draft.cases).toEqual([...original.cases, savedCase]);
    draft.cases.at(-1)!.name = 'Copy only';
    expect(f.draft().cases).toEqual(original.cases);
    expect(online.execution.confirmedProject()!.collections[0]!.apis[0]!.cases.at(-1)!.name).toBe('Saved from Test');
    expect(online.directoryCopyDraft(path.replace('33/', '44/'))).toBeUndefined();
    expect(f.calls.filter(row => row.method === 'PUT')).toHaveLength(0);
  } finally { await f.close(); }
});

it.each(['api', 'folder'] as const)('keeps the request tab and its private inputs after an online %s move, then saves to its new path', async type => {
  const target = crypto.randomUUID();
  const f = await fixture('directory', project => {
    const module = project.collections[0]!;
    project.collections.push({ id: target, name: 'Destination', variables: {}, folders: [], apis: [], preOperations: [], postOperations: [] });
    if (type === 'folder') module.folders[0]!.folders[0]!.apis.push(duplicateAsset(module.apis[0]!, false));
  });
  try {
    const { online } = f;
    const candidate = clone(online.execution.confirmedProject()!);
    const module = candidate.collections[0]!, folder = module.folders[0]!, child = folder.folders[0]!;
    const api = type === 'folder' ? child.apis[0]! : module.apis[0]!;
    const tail = (type === 'folder' ? `folders/${folder.id}/folders/${child.id}/` : '') + `apis/${api.contract.id}/api.yaml`;
    const original = `33/collections/${module.id}/${tail}`, destination = `33/collections/${target}/${tail}`;
    await online.selectNode('api', original);
    const session = online.sessions['11']!, tab = session.buffers[original]!;
    tab.debugParameters = { user: 'tab-only' };
    tab.debugSettings = { totalTimeoutMs: 5123 };
    const move: DirectoryChange = {kind: 'move', type, ids: [type === 'folder' ? folder.id : api.contract.id], parent: module.id, target};
    applyDirectoryChange(candidate, move);
    await online.execution.saveProject(candidate, 'api-buffer');
    online.refreshAppliedProjectTree(move);
    expect(online.editorPath).toBe(destination);
    expect(session.buffers[original]).toBeUndefined();
    expect(session.buffers[destination]).toBe(tab);
    expect(tab.debugParameters).toEqual({ user: 'tab-only' });
    expect(tab.debugSettings).toEqual({ totalTimeoutMs: 5123 });
    expect(online.editorDirty).toBe(false);
    online.editorApi!.documentation = 'Edited after moving';
    await online.saveApi();
    const saved = online.execution.confirmedProject()!.collections[1]!;
    expect((type === 'folder' ? saved.folders[0]!.folders[0]! : saved).apis[0]!.documentation).toBe('Edited after moving');
    expect(online.editorDirty).toBe(false);
    expect(JSON.stringify(f.calls)).not.toContain('tab-only');
  } finally { await f.close(); }
});

it('keeps edits made while the move is pending and saves them on the moved API', async () => {
  const f = await fixture('directory');
  try {
    const { online } = f;
    const candidate = clone(online.execution.confirmedProject()!), module = candidate.collections[0]!, folder = module.folders[0]!;
    const move: DirectoryChange = { kind: 'move', type: 'api', ids: [f.locator.apiId], parent: module.id, target: module.id + '/' + folder.id };
    applyDirectoryChange(candidate, move);
    const gate = f.holdNextPut(), saving = online.execution.saveProject(candidate, 'api-buffer');
    await gate.started;
    online.editorApi!.documentation = 'Typed during move';
    gate.release();
    await saving;
    online.refreshAppliedProjectTree(move);
    expect(online.editorPath).toBe(`33/collections/${module.id}/folders/${folder.id}/apis/${f.locator.apiId}/api.yaml`);
    expect(online.editorDirty).toBe(true);
    expect(online.editorApi!.documentation).toBe('Typed during move');
    await online.saveApi();
    expect(online.execution.confirmedProject()!.collections[0]!.folders[0]!.apis[0]!.documentation).toBe('Typed during move');
    expect(online.editorDirty).toBe(false);
  } finally { await f.close(); }
});

it.each(['refresh', 'different API', 'different branch'])('does not move a private tab without a matching receipt (%s)', async reason => {
  const f = await fixture('directory');
  try {
    const session = f.online.sessions['11']!;
    session.buffers[f.online.editorPath!]!.debugParameters = { user: 'tab-only' };
    const module = f.online.execution.confirmedProject()!.collections[0]!;
    const move: DirectoryChange = { kind: 'move', type: 'api', ids: [f.locator.apiId], parent: module.id, target: module.id + '/' + module.folders[0]!.id };
    await f.remote(project => {
      const source = project.collections[0]!, folder = source.folders[0]!, asset = source.apis.pop()!;
      const destination = reason === 'different branch' ? folder.folders[0]! : folder;
      destination.apis.push(reason === 'different API' ? duplicateAsset(asset, false) : asset);
    }, true);
    f.online.refreshAppliedProjectTree(reason === 'refresh' ? undefined : move);
    expect(f.online.editorPath).toBeNull();
    expect(Object.keys(session.buffers)).toEqual([]);
  } finally { await f.close(); }
});

it("blocks an outdated online model preview and can adopt the new boundary without losing a draft", async () => {
  const f = await fixture("adapter", project => {
    const model = project.models[0]!;
    model.schema = { kind: "scalar", type: "integer", minimum: 1, maximum: 100 };
    const api = project.collections[0]!.apis[0]!;
    api.contract.request = { protocol: "http", method: "POST", path: "/orders", baseUrl: "https://example.test", auth: { kind: "none" },
      query: [], headers: [], cookies: [], pathParams: [], body: { kind: "json", content: "", schema: { kind: "modelRef", modelId: model.id } } };
  });
  try {
    const editor = f.adapter.editor;
    const preview = async () => {
      const revision = editor.sessions[editor.activeKey!]!.sourceApiRevision;
      const resources = await editor.contractResources();
      const cases = adoptContractRows(planContractTests(f.current(), resources).rows.filter(r => r.rule === "maximum"), () => crypto.randomUUID());
      expect(cases).toHaveLength(1);
      return () => editor.appendContractCases(revision, cases, resources);
    };
    f.draft().documentation = "keep";
    const submitOld = await preview();
    await f.remote(project => { project.models[0]!.schema.maximum = 50; }, true);
    await expect(submitOld()).rejects.toThrow(/contract-stale/);
    expect(f.calls.filter(c => c.method === "PUT")).toHaveLength(0);
    const submitNew = await preview();
    await submitNew();
    expect(f.calls.filter(c => c.method === "PUT")).toHaveLength(1);
    expect(f.current().cases.at(-1)).toMatchObject({ requestOverride: { body: { content: "50" } } });
    expect(f.draft().documentation).toBe("keep");
  } finally { await f.close(); }
});
it("appends two selected rule cases to the saved online version and retains the editing buffer", async () => {
  const f = await fixture('adapter', project => {
    const api = project.collections[0]!.apis[0]!;
    api.contract.request = { protocol: "http", method: "POST", path: "/orders", baseUrl: "https://example.test", auth: { kind: "none" },
      query: [], headers: [], cookies: [], pathParams: [], body: { kind: "json", content: "", schema: { kind: "scalar", type: "integer", minimum: 1, maximum: 100 } } };
  });
  try {
    const editor = f.adapter.editor;
    const session = editor.sessions[editor.activeKey!]!;
    const revision = session.sourceApiRevision;
    const before = clone(f.current());
    const resources = await editor.contractResources();
    const rows = planContractTests(before, resources).rows.filter(r => r.rule === "above" || r.rule === "maximum");
    const cases = adoptContractRows(rows, () => crypto.randomUUID());
    f.draft().documentation = "not submitted";
    const puts = () => f.calls.filter(c => c.method === "PUT").length;
    expect(puts()).toBe(0);
    await editor.appendContractCases(revision, cases, resources);
    expect(puts()).toBe(1);
    expect(f.current().cases).toHaveLength(before.cases.length + 2);
    expect(f.current().contract).toEqual(before.contract);
    expect(f.current().documentation).toEqual(before.documentation);
    expect(f.draft().documentation).toBe("not submitted");
    expect(f.draft().cases).toEqual(f.current().cases);
    await expect(editor.appendContractCases(revision, cases, resources)).rejects.toThrow();
    expect(puts()).toBe(1);
  } finally { await f.close(); }
});

describe.each(['directory','adapter'] as const)('online %s API baseline',route=>{
  it.each(['model','component'] as const)('uses a newly saved %s without discarding the open API draft',async kind=>{
    const f=await fixture(route);
    try{
      f.draft().documentation='Unsaved API documentation';
      if(kind==='model'){
        const model=await f.adapter.bridge.modelCreate(f.adapter.locator(),{name:'New model',description:'',schema:{kind:'scalar',type:'string'}});
        const request=f.draft().contract.request;if(request.protocol!=='http')throw Error('HTTP fixture required');
        request.body={kind:'json',content:'"value"',schema:{kind:'modelRef',modelId:model.id}};
      }else{
        const component=await f.adapter.bridge.componentCreate(f.adapter.locator(),{kind:'parameter',name:'New header',description:'',definition:{location:'header',name:'X-New',schema:{kind:'scalar',type:'string'},required:false,description:''}});
        f.draft().contract.request.headers.push({kind:'componentRef',id:crypto.randomUUID(),componentId:component.id,expectedKind:'parameter',enabled:true,value:'value'});
      }
      expect(f.draft().documentation).toBe('Unsaved API documentation');
      await f.save();
      expect(f.online.execution.saveFeedback,f.online.error??'').toMatchObject({status:'saved'});
      expect(f.current().contract.request).toEqual(f.draft().contract.request);
      expect(f.current().documentation).toBe('Unsaved API documentation');
    }finally{await f.close();}
  });
  it.each([false,true])('adopts the actual merged API and preserves edits typed during submission (pending=%s)',async pending=>{
    const f=await fixture(route);
    try{
      f.draft().contract.metadata.name='Submitted name';
      await f.remote(project=>{project.collections[0]!.apis[0]!.contract.metadata.description='Remote description';});
      const gate=pending?f.holdNextPut():undefined;
      const saving=f.save();
      if(gate){await gate.started;f.draft().contract.metadata.name='Typed while saving';gate.release();}
      await saving;
      expect(f.draft().contract.metadata.description).toBe('Remote description');
      expect(f.draft().contract.metadata.name).toBe(pending?'Typed while saving':'Submitted name');
      await f.save();
      expect(f.current().contract.metadata.description).toBe('Remote description');
      expect(f.current().contract.metadata.name).toBe(pending?'Typed while saving':'Submitted name');
      expect(f.online.execution.saveFeedback).toMatchObject({status:'saved'});
    }finally{await f.close();}
  });
  it('retains same-field conflicts after adding an unrelated asset',async()=>{
    const f=await fixture(route);
    try{
      f.draft().contract.metadata.name='Local draft';
      await f.remote(project=>{project.collections[0]!.apis[0]!.contract.metadata.name='Remote name';},true);
      await f.adapter.bridge.modelCreate(f.adapter.locator(),{name:'Unrelated model',description:'',schema:{kind:'scalar',type:'string'}});
      await f.save().catch(()=>{});
      expect(f.online.execution.saveFeedback).toMatchObject({status:'conflict',conflict:{reason:'same-field'}});
      expect(f.draft().contract.metadata.name).toBe('Local draft');
      expect(f.current().contract.metadata.name).toBe('Remote name');
    }finally{await f.close();}
  });
  it('replays only changed physical cases while retaining other scopes and remote additions',async()=>{
    const f=await fixture(route,project=>{
      const asset=project.collections[0]!.apis[0]!,base=asset.cases[0]!;
      asset.cases.push({...clone(base),scope:project.environments[0]!.id,name:'Original peer case'},
        {...clone(base),id:'case-to-delete',name:'Locally deleted case'});
    });
    try{
      f.draft().contract.metadata.name='Submitted API name';
      await f.remote(project=>{
        const cases=project.collections[0]!.apis[0]!.cases;
        cases[1]!.name='Remote peer case';
        cases.push({...clone(cases[0]!),id:'remote-new-case',name:'Remote new case'});
      });
      const gate=f.holdNextPut(),saving=f.save();await gate.started;
      f.draft().cases[0]!.name='Typed case while saving';
      f.draft().cases=f.draft().cases.filter(testCase=>testCase.id!=='case-to-delete');
      f.draft().cases.push({...clone(f.draft().cases[0]!),id:'local-new-case',name:'Local new case'});
      gate.release();await saving;
      expect(f.draft().cases.map(testCase=>testCase.name)).toEqual(expect.arrayContaining(['Typed case while saving','Remote peer case','Remote new case','Local new case']));
      expect(f.draft().cases.some(testCase=>testCase.id==='case-to-delete')).toBe(false);
      expect(f.current().cases[1]!.name).toBe('Remote peer case');
      expect(f.current().cases.some(testCase=>testCase.name==='Typed case while saving')).toBe(false);
    }finally{await f.close();}
  });
  it('keeps remote parameter changes and additions when a different parameter is edited during save',async()=>{
    const f=await fixture(route,project=>{
      project.collections[0]!.apis[0]!.contract.request.query=['a','b'].map(name=>({kind:'inline',id:crypto.randomUUID(),name,schema:{kind:'scalar',type:'string'},required:false,enabled:true,description:'',value:'original'}));
    });
    try{
      f.draft().contract.metadata.name='Submitted API name';
      await f.remote(project=>{
        const query=project.collections[0]!.apis[0]!.contract.request.query;
        const first=query[0]!;if(first.kind!=='inline')throw Error('inline fixture required');
        query[1]!.value='remote change';query.push({...clone(first),id:crypto.randomUUID(),name:'remote-new'});
      });
      const gate=f.holdNextPut(),saving=f.save();await gate.started;
      const query=f.draft().contract.request.query;query[0]!.value='typed while saving';
      const first=query[0]!;if(first.kind!=='inline')throw Error('inline fixture required');
      query.push({...clone(first),id:crypto.randomUUID(),name:'local-new'});
      gate.release();await saving;
      expect(f.draft().contract.request.query).toEqual(expect.arrayContaining([
        expect.objectContaining({name:'a',value:'typed while saving'}),expect.objectContaining({name:'b',value:'remote change'}),
        expect.objectContaining({name:'remote-new'}),expect.objectContaining({name:'local-new'}),
      ]));
      await f.save();
      expect(f.current().contract.request.query).toEqual(f.draft().contract.request.query);
    }finally{await f.close();}
  });
  it('accepts a successful receipt while an in-flight response status is temporarily incomplete',async()=>{
    const f=await fixture(route,project=>{project.collections[0]!.apis[0]!.contract.responses=[{kind:'inline',id:crypto.randomUUID(),status:'200',description:'',headers:{},content:{}}];});
    try{
      f.draft().contract.metadata.name='Submitted API name';
      const gate=f.holdNextPut(),saving=f.save();await gate.started;
      const response=f.draft().contract.responses[0]!;if(response.kind!=='inline')throw Error('inline fixture required');response.status='';
      gate.release();await expect(saving).resolves.not.toThrow();
      expect(f.online.execution.saveFeedback).toMatchObject({status:'saved'});
      expect(f.draft().contract.responses[0]).toMatchObject({status:''});
      expect(f.current().contract.metadata.name).toBe('Submitted API name');
      expect(f.current().contract.responses[0]).toMatchObject({status:'200'});
      const pending=f.draft().contract.responses[0]!;if(pending.kind!=='inline')throw Error('inline fixture required');pending.status='201';
      await f.save();expect(f.current().contract.responses[0]).toMatchObject({status:'201'});
    }finally{await f.close();}
  });
  it('retains changed existing dependency protection after adding an unrelated asset',async()=>{
    const modelId='00000000-0000-4000-8000-000000000077';
    const f=await fixture(route,project=>{
      project.models.push({formatVersion:1,id:modelId,name:'Existing model',description:'',schema:{kind:'scalar',type:'string'}});
      const request=project.collections[0]!.apis[0]!.contract.request;if(request.protocol!=='http')throw Error('HTTP fixture required');
      request.body={kind:'json',content:'"value"',schema:{kind:'modelRef',modelId}};
    });
    try{
      const request=f.draft().contract.request;if(request.protocol!=='http')throw Error('HTTP fixture required');request.method='PUT';
      await f.remote(project=>{project.models.find(model=>model.id===modelId)!.schema={kind:'scalar',type:'integer'};},true);
      await f.adapter.bridge.modelCreate(f.adapter.locator(),{name:'Unrelated model',description:'',schema:{kind:'scalar',type:'string'}});
      await f.save().catch(()=>{});
      expect(f.online.execution.saveFeedback).toMatchObject({status:'conflict',conflict:{reason:'dependency-changed'}});
      expect(f.draft().contract.request).toMatchObject({method:'PUT'});
      expect(f.current().contract.request).toMatchObject({method:'POST'});
    }finally{await f.close();}
  });
});

it('advances a direct bridge consumer to its actual merged receipt without requiring a mounted editor session',async()=>{
  const f=await fixture('adapter');
  try{
    const detail=await f.adapter.bridge.apiGet(f.locator);
    for(const key of Object.keys(f.adapter.editor.sessions))delete f.adapter.editor.sessions[key];
    f.adapter.editor.activeKey=null;
    const submitted=clone(detail.api);submitted.contract.metadata.name='Direct bridge name';
    await f.remote(project=>{project.collections[0]!.apis[0]!.contract.metadata.description='Remote merged description';});
    const saved=await f.adapter.bridge.apiSave(f.locator,submitted,detail.sourceApiRevision);
    expect(saved.api.contract.metadata.description).toBe('Remote merged description');
    saved.api.contract.metadata.description='Explicit edit after receipt';
    await f.adapter.bridge.apiSave(f.locator,saved.api,saved.sourceApiRevision);
    expect(f.current().contract.metadata.description).toBe('Explicit edit after receipt');
  }finally{await f.close();}
});

it.each(['default','enum','examples','response-example'] as const)('preserves the exact business JSON value of %s while rebasing structural fields',field=>{
  const project=ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!,asset=project.collections[0]!.apis[0]!;
  const target={collectionId:project.collections[0]!.id,folderIds:[],apiId:asset.contract.id};
  const original={id:'business-id',left:'before',right:'before'},remote={...original,right:'remote'},mine={...original,left:'mine'};
  const exampleId=crypto.randomUUID(),responseId=crypto.randomUUID();
  function set(api:ApiAsset,value:JsonValue){
    if(field==='response-example')api.contract.responses=[{kind:'inline',id:responseId,status:'200',description:'',headers:{},content:{'application/json':{examples:[{kind:'inline',id:exampleId,name:'Business JSON',value}]}}}];
    else{
      const schema:SchemaNode={kind:'scalar',type:'string'};
      if(field==='default')schema.default=value;else schema[field]=[value];
      const request=api.contract.request;if(request.protocol!=='http')throw Error('HTTP fixture required');request.body={kind:'json',content:'',schema};
    }
  }
  function get(api:ApiAsset){
    if(field==='response-example'){
      const response=api.contract.responses[0]!;if(response.kind!=='inline')throw Error('inline fixture required');
      const example=response.content['application/json']!.examples[0]!;if(example.kind!=='inline')throw Error('inline fixture required');return example.value;
    }
    const request=api.contract.request;if(request.protocol!=='http'||request.body.kind!=='json'||!request.body.schema)throw Error('JSON schema fixture required');return request.body.schema[field];
  }
  set(asset,original);const submitted=clone(asset),draft=clone(asset);set(draft,mine);draft.contract.metadata.name='Pending local name';
  set(asset,remote);asset.contract.metadata.description='Merged remote description';
  const rebased=rebaseOnlineApiDraft(project,target,submitted,draft);
  expect(get(rebased)).toEqual(field==='enum'||field==='examples'?[mine]:mine);
  expect(rebased.contract.metadata).toMatchObject({name:'Pending local name',description:'Merged remote description'});
  expect(get(asset)).toEqual(field==='enum'||field==='examples'?[remote]:remote);
});

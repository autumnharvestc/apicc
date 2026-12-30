// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {webcrypto} from 'node:crypto';
import {createProjectSnapshot} from '@apitern/core';
import {OnlineExecutionResultSchema} from '../../../src/shared/online/execution.js';
import {enableAutoUnmount,flushPromises,mount} from '@vue/test-utils';
import {ContractWorkspaceSchema, StressPlanSchema, SuiteAssetSchema} from '@apitern/core/schema';
import {workspaceFixture} from '../../../../../packages/core/tests/helpers/contractFixtures.js';
import {createMemoryApi} from '../../../src/renderer/src/api/memory.js';
import {createOnlineStore} from '../../../src/renderer/src/stores/online.js';
import {createOnlineProjectAdapter} from '../../../src/renderer/src/stores/onlineProjectAdapter.js';
import {createI18nInstance} from '../../../src/renderer/src/i18n/index.js';
import OnlineExecutionPanel from '../../../src/renderer/src/components/online/OnlineExecutionPanel.vue';
import OnlineRunRecordsHost from '../../../src/renderer/src/components/online/OnlineRunRecordsHost.vue';
import RecordFilters from '../../../src/renderer/src/components/RecordFilters.vue';
import OnlineRunLaunch from '../../../src/renderer/src/components/online/OnlineRunLaunch.vue';
import {buildSavedCaseInvocation} from '../../../src/renderer/src/execution/launch.js';
import type {FullOnlineJob,OnlineExecutionContext,OnlineExecutionInput} from '../../../src/shared/online/execution.js';
enableAutoUnmount(afterEach);
afterEach(() => vi.unstubAllGlobals());
const context:OnlineExecutionContext={serverId:'https://control.test/api/v1',ownerId:'7',scope:{workspaceId:'11',groupId:'22',projectId:'33'}};
function job(id:string,owner=context):FullOnlineJob{return {jobId:id,executionId:String(Number(id)+1),agentId:'5',state:'ended',cancelState:'none',executionReleased:true,reportState:'archived',task:{protocolVersion:1,jobId:id,executionId:String(Number(id)+1),scope:owner.scope,submittedByUserId:owner.ownerId,contractProjectId:'00000000-0000-4000-8000-000000000018',snapshotId:'66',manifestHash:'a'.repeat(64),target:{kind:'workflow',workflowId:'00000000-0000-4000-8000-000000000091'},policyVersion:'0',requiredCoreBuildId:'b'.repeat(64),scriptPlanDigest:'c'.repeat(64),executionProfile:'no-script',runtimeCompatibilityId:'recorded-agent-runtime',dispatchKind:'dedicated-task',requiredCapabilities:['task:workflow']}};}
function fixture(list:(input:Extract<OnlineExecutionInput,{operation:'list'}>)=>Promise<FullOnlineJob[]>, stubPanel=true, attachTo?: HTMLElement){
  const api=createMemoryApi(),calls:OnlineExecutionInput[]=[];
  api.onlineExecution=async input=>{calls.push(input);if(input.operation==='list')return list(input);throw Error(`unexpected ${input.operation}`);};
  const online=createOnlineStore({api,storage:sessionStorage}),execution=online.execution;
  execution.activate(context);execution.setVisible(true);
  const project=ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  execution.project=project;execution.saved=JSON.stringify(project);
  execution.view={project,problems:[],assets:{...context.scope,format:'contract-files-v1',contractProjectId:project.id,version:'1',manifestHash:'a'.repeat(64),files:[]}};
  const adapter=createOnlineProjectAdapter(execution,api,()=>false,()=>false);
  const {i18n}=createI18nInstance();i18n.global.locale.value='zh-CN';
  const view=mount(OnlineRunRecordsHost,{attachTo,props:{online,adapter,pane:'launch',reportError:vi.fn()},global:{plugins:[i18n],stubs:{OnlineRunLaunch:true,OnlineExecutionPanel:stubPanel,OnlineSchedulesPanel:true,OnlineNotificationsPanel:true}}});
  return {view,online,execution,adapter,calls,i18n,api,stop(){execution.setVisible(false);adapter.stop();}};
}
it("uses the whole online list after loading or filtering and keeps the report panel mounted", async () => {
  let finish!: (items: FullOnlineJob[]) => void;
  const f = fixture(() => new Promise(resolve => { finish = resolve; }), false, document.body);
  try {
    const panel = f.view.getComponent(OnlineExecutionPanel).element;
    await f.view.setProps({ pane: "records" }); await flushPromises();
    expect(f.view.find(".record-loading").exists()).toBe(true);
    expect(f.view.find(".record-primary").exists()).toBe(false);
    expect(f.view.text()).not.toContain("选择一条任务");
    finish([]); await flushPromises();
    expect(f.view.get(".record-list").text()).toContain("当前项目还没有任务记录");
    expect(f.view.get(".records-layout").classes()).toContain("list-only");
    expect(f.view.get(".record-detail").isVisible()).toBe(false);
    expect(f.view.text()).not.toContain("选择一条任务");
    await f.view.get(".record-primary").trigger("click");
    expect(f.view.emitted("update:pane")).toEqual([["launch"]]);
    await f.view.get(".record-tools button").trigger("click"); await flushPromises();
    finish([job("101")]); await flushPromises();
    expect(f.view.get(".record-detail").text()).toContain("选择一条任务");
    await f.view.get('[data-testid="record-search"]').setValue("not present");
    expect(f.view.text()).toContain("没有匹配项");
    expect(f.view.text()).not.toContain("选择一条任务");
    expect(f.view.get(".records-layout").classes()).toContain("list-only");
    await f.view.get(".filters button:last-of-type").trigger("click");
    expect(f.view.get(".records-layout").classes()).not.toContain("list-only");
    expect(f.view.get(".record-detail").isVisible()).toBe(true);
    expect(f.view.get('[data-record="5/101/102"]').isVisible()).toBe(true);
    expect(f.view.getComponent(OnlineExecutionPanel).element).toBe(panel);
  } finally { f.stop(); }
});

it.each([
  ["private-id (fetch failed)", "读取任务记录失败，请刷新重试。", "Could not load task records. Refresh to try again."],
  ["HTTP 403 (forbidden)", "无权查看任务记录。", "You don’t have permission to view task records."],
  ["HTTP 401", "登录已失效，请重新登录。", "Your session expired. Sign in again."],
] as const)("never displays internal list IPC details (%s)", async (detail, chinese, english) => {
  const f = fixture(async () => { throw Error("Error invoking remote method 'online:execution': OnlineApiError: " + detail); }, false, document.body);
  try {
    await f.view.setProps({pane:"records"}); await flushPromises();
    const alert = () => f.view.get('[data-testid="online-execution-error"]').text();
    expect(alert()).toBe(chinese);
    f.i18n.global.locale.value="en"; await flushPromises();
    expect(alert()).toBe(english);
    expect(f.view.text()).not.toMatch(/invoking|private-id|OnlineApiError|HTTP 40/);
    expect(f.calls).toHaveLength(1);
  } finally { f.stop(); }
});

it.each(["earlier", "status"] as const)("can recover %s without leaking IPC or leaving an unrelated error", async operation => {
  const raw = "Error invoking remote method 'online:execution': Error: private-id";
  const active: FullOnlineJob = { ...job("203"), state:"running", executionReleased:false, reportState:"pending" };
  const first = operation === "earlier" ? Array.from({length:20},(_,i) => job(String(110-i))) : [active];
  let failed = true;
  const f = fixture(async input => {
    if (!input.beforeJobId) return first;
    if (failed) throw Error(raw);
    return [job("88")];
  },false,document.body);
  const previous = f.api.onlineExecution;
  f.api.onlineExecution = async input => {
    if (input.operation !== "status") return previous(input);
    if (failed) throw Error(raw);
    return job("203");
  };
  try {
    await f.view.setProps({pane:"records"}); await flushPromises();
    async function request() {
      if (operation === "earlier") await f.view.get('[data-testid="records-more"]').trigger("click");
      else await f.execution.refreshActive();
      await flushPromises();
    }
    await request();
    expect(f.view.props("reportError")).not.toHaveBeenCalled();
    expect(f.view.text()).toContain(operation === "earlier" ? "读取更早的记录失败，请重试加载更多。" : "任务状态更新失败，请稍后刷新。");
    expect(f.view.text()).not.toMatch(/invoking|private-id/);
    f.i18n.global.locale.value = "en"; await flushPromises();
    const message = operation === "earlier" ? "Could not load earlier records. Try loading more again." : "Task status could not be updated. Try refreshing again.";
    expect(f.view.text()).toContain(message);
    // A successful head is not a successful retry of the same failed page or pending status.
    await f.execution.refresh(); await flushPromises();
    expect(f.view.text()).not.toMatch(/invoking|private-id/);
    expect(f.view.text()).toContain(message);
    failed=false; await request();
    expect(f.execution.error).toBe("");
    expect(f.view.text()).not.toMatch(/invoking|private-id|Could not load task records/);
    expect(f.view.text()).not.toContain(message);
    expect(f.execution.jobs.find(j=>j.jobId===(operation==="status" ? "203" : "88"))?.state).toBe("ended");
  } finally { f.stop(); }
});

it("shows online history failure without a false empty state and allows a successful retry", async () => {
  let failed = true;
  const f = fixture(async () => { if (failed) throw new Error("读取任务失败"); return []; }, false, document.body);
  try {
    await f.view.setProps({ pane: "records" }); await flushPromises();
    expect(f.view.get('[data-testid="online-execution-error"]').isVisible()).toBe(true);
    expect(f.view.text()).toContain("读取任务记录失败，请刷新重试。");
    expect(f.view.text()).not.toContain("还没有任务记录");
    expect(f.view.text()).not.toContain("选择一条任务");
    failed = false;
    await f.view.get(".record-tools button").trigger("click"); await flushPromises();
    expect(f.view.text()).not.toContain("读取任务记录失败，请刷新重试。");
    expect(f.view.get(".record-primary").text()).toBe("发起任务");
    expect(f.view.get(".record-detail").isVisible()).toBe(false);
    expect(f.calls.map(row => row.operation)).toEqual(["list", "list"]);
  } finally { f.stop(); }
});

it.each([1, 2])("retires a list failure first encountered on launch after a records retry (%i failures)", async failures => {
  let remaining = failures;
  const f = fixture(async () => { if (remaining-- > 0) throw Error("同一列表错误"); return []; }, false, document.body);
  try {
    await f.execution.refresh();
    expect(f.execution.error).toBe("同一列表错误");
    await f.view.setProps({ pane: "records" }); await flushPromises();
    if (failures === 2) {
      expect(f.view.text()).toContain("读取任务记录失败，请刷新重试。");
      expect(f.view.find(".record-primary").exists()).toBe(false);
      await f.view.get(".record-tools button").trigger("click"); await flushPromises();
    }
    expect(f.execution.error).toBe("");
    expect(f.view.text()).not.toContain("读取任务记录失败，请刷新重试。");
    expect(f.view.get(".record-primary").text()).toBe("发起任务");
    expect(f.view.get(".record-detail").isVisible()).toBe(false);
    expect(f.calls.map(x => x.operation)).toEqual(Array(failures + 1).fill("list"));
  } finally { f.stop(); }
});

it.each(["retry", "same project revisit", "external refresh"])("renders a fresh records response while an obsolete list is pending (%s)", async scenario => {
  let fail!: () => void, first = true;
  const f = fixture(async () => {
    if (!first) return scenario === "external refresh" ? [job("101")] : [];
    first = false;
    return new Promise<FullOnlineJob[]>((_, reject) => { fail = () => reject(Error("旧窗口的错误")); });
  }, false, document.body);
  try {
    await f.view.setProps({ pane: "records" }); await flushPromises();
    expect(f.view.find(".record-loading").exists()).toBe(true);
    if (scenario === "external refresh") await f.execution.refresh();
    else if (scenario === "retry") await f.view.get(".record-tools button").trigger("click");
    else {
      f.execution.setVisible(false); await flushPromises();
      f.execution.setVisible(true);
    }
    await flushPromises();
    expect(f.calls.map(x => x.operation)).toEqual(["list", "list"]);
    expect(f.view.find(".record-loading").exists()).toBe(false);
    const checkFresh = () => {
      if (scenario === "external refresh") expect(f.view.get(".record-table tbody tr").isVisible()).toBe(true);
      else expect(f.view.get(".record-primary").text()).toBe("发起任务");
    };
    checkFresh();
    fail(); await flushPromises();
    expect(f.view.text()).not.toContain("旧窗口的错误");
    checkFresh();
  } finally { f.stop(); }
});

it.each([false, true])("separates a hidden report issue from a filtered list failure (%s)", async failList => {
  let fail = false;
  const f = fixture(async () => { if (fail) throw new Error("Error invoking remote method 'online:execution': Error: private-detail"); return [job("101")]; }, false, document.body);
  try {
    await f.view.setProps({ pane: "records" }); await flushPromises();
    f.execution.resultSelection = { kind: "agent", job: job("101") };
    f.execution.error = "旧报告读取失败";
    await flushPromises();
    expect(f.view.get(".record-detail").isVisible()).toBe(true);
    fail = failList;
    await f.view.get('[data-testid="record-search"]').setValue("not present");
    await flushPromises();
    expect(f.view.get(".record-detail").isVisible()).toBe(false);
    const list = f.view.get(".record-list");
    expect(list.text()).not.toContain("旧报告读取失败");
    if (failList) {
      expect(list.get('[role="alert"]').text()).toBe("读取任务记录失败，请刷新重试。");
      expect(list.text()).not.toContain("private-detail");
      expect(list.text()).not.toContain("没有匹配项");
      fail = false;
      await list.get(".record-tools button").trigger("click"); await flushPromises();
    }
    expect(f.execution.error).toBe("旧报告读取失败");
    expect(list.text()).toContain("没有匹配项");
    expect(list.find('[role="alert"]').exists()).toBe(false);
    expect(f.view.get(".record-detail").isVisible()).toBe(false);
    expect(f.view.text()).not.toContain("选择一条任务");
  } finally { f.stop(); }
});

it("keeps an online selection outside the current page visible while refreshing a blank list", async () => {
  const f = fixture(async () => [], true, document.body);
  try {
    await f.view.setProps({ pane: "records" }); await flushPromises();
    f.execution.resultSelection = { kind: "local", runId: "pending" };
    await flushPromises();
    expect(f.view.get(".record-detail").isVisible()).toBe(true);
    expect(f.view.get(".record-back").text()).toBe("返回列表");
    expect(f.view.text()).not.toContain("还没有任务记录");
    expect(f.view.text()).not.toContain("选择一条任务");
    await f.view.get(".record-back").trigger("click"); await flushPromises();
    expect(f.view.get(".record-primary").text()).toBe("发起任务");
    expect(f.view.get(".record-detail").isVisible()).toBe(false);
  } finally { f.stop(); }
});

async function startReplay(location: "local" | "agent") {
  vi.stubGlobal("crypto",webcrypto);
  const source = job("201"), replay = job("301");
  const f = fixture(async () => [source], false);
  const {execution, view} = f;
  const project = execution.project!, collection = project.collections[0]!, api = collection.apis[0]!;
  const locator = {collectionId:collection.id, folderIds:[], apiId:api.contract.id, caseId:"paid", scope:"base"};
  api.cases = [{id:"paid",name:"Paid",scope:"base",parameters:{},assertions:[],preOperations:[],postOperations:[]}];
  const entryId = crypto.randomUUID(), suiteId = crypto.randomUUID(), suiteRunId = crypto.randomUUID();
  const suite = SuiteAssetSchema.parse({formatVersion:1,id:suiteId,name:"Orders",selection:{kind:"explicit",
    entries:[{id:entryId,kind:"case",collectionId:collection.id,folderIds:[],apiId:api.contract.id,caseId:"paid"}]}});
  project.suites = [suite];
  execution.saved = JSON.stringify(project);
  const definitionRevision = createProjectSnapshot(project).definitionRevision, dataDigest = "sha256:" + "b".repeat(64);
  const target = {kind:"suite" as const,suiteId,allowDraft:false};
  source.task.target = target;
  replay.task.target = {...target, rerun:{sourceRunId:suiteRunId,projectId:project.id,entryId,definitionRevision,dataDigest,rowIndex:1}};
  for (const remote of [source,replay]) {
    remote.task.contractProjectId = project.id;
    remote.task.requiredCapabilities = ["task:suite"];
  }
  const counts = {total:1,passed:1,failed:0,skipped:0};
  const output = (id:string, name:string) => ({kind:"suite",result:{...counts,collectionId:suiteId,collectionName:"Orders",
    startedAt:"2026-11-01T00:00:00Z",finishedAt:"2026-11-01T00:00:02Z",
    suite:{...counts,suiteRunId:id,projectId:project.id,definitionRevision,verdict:"passed",
      entries:[{entryId,kind:"case",status:"passed",caseLocator:locator,rerunDigest:dataDigest}]},
    cases:[{entryId,apiId:locator.apiId,apiName:"Orders",caseId:"paid",caseName:name,row:1,passed:true,durationMs:23,assertions:[],
      evidence:{identity:{projectId:project.id,definitionRevision,locator,suiteRunId:id,entryId,rowIndex:1},
        state:"collected",truncated:false,scriptDiagnostics:"not-collected"}}]}});
  let submit!:(response:unknown)=>void, deliver!:(response:unknown)=>void;
  const submission = new Promise<unknown>(resolve=>{submit=resolve;});
  const report = new Promise<unknown>(resolve=>{deliver=resolve;});
  f.api.onlineExecution = async input => {
    f.calls.push(input);
    if (input.operation==="list") return [source];
    if (input.operation==="run") {
      if (input.target.kind==="suite" && input.target.rerun) return OnlineExecutionResultSchema.parse(await submission);
      return OnlineExecutionResultSchema.parse({location:{kind:"local"},runId:input.runId,snapshotId:"66",manifestHash:definitionRevision,
        runtimeCompatibilityId:"fixture",scriptTimeoutMs:3000,output:output(suiteRunId,"Original case")});
    }
    if (input.operation==="report") return OnlineExecutionResultSchema.parse(input.runId==="201"
      ? {executionId:"202",verdict:"passed",output:output(suiteRunId,"Original case")} : await report);
    if (input.operation==="status") return input.runId==="201" ? source : replay;
    throw Error("unexpected " + input.operation);
  };
  if (location==="agent") {
    execution.selectLocation({kind:"agent",agentId:"5"});
    execution.agents = {agents:[{id:"5",name:"Agent 5",availability:"available",runtime:{},configuration:{status:"applied"}}]} as never;
  } else await execution.run(target);
  const originalKey = location==="agent" ? "5/201/202" : execution.submissions[0]!.runId;
  await view.setProps({pane:"records"}); await flushPromises();
  await view.get('[data-testid="record-search"]').setValue(originalKey);
  await view.get('[data-record]').trigger("click"); await flushPromises();
  await view.get('[data-testid="record-open-report"]').trigger("click");
  const position = view.getComponent(RecordFilters).props("position");
  const original = position.onlineRecord;
  f.calls.length = 0;
  const confirm = vi.spyOn(window,"confirm").mockReturnValue(true);
  await vi.waitFor(() => expect(view.get<HTMLButtonElement>('[data-testid="evidence-rerun"]').element.disabled).toBe(false));
  try { await view.get('[data-testid="evidence-rerun"]').trigger("click"); await flushPromises(); }
  finally { confirm.mockRestore(); }
  expect(f.calls).toMatchObject([{operation:"run",location:{kind:location},target:replay.task.target}]);
  expect(position.onlineRecord).toEqual({runId:execution.submissions[0]!.runId});
  return {...f,position,original,originalKey,submit,replay,deliver,
    result:{executionId:"302",verdict:"passed",output:output(crypto.randomUUID(),"Replayed case")}};
}
it.each(["local","agent"] as const)("restores the %s source report and filters only when replay preparation is refused",async location=>{
  const f = await startReplay(location);
  try {
    f.submit({kind:"not-submitted",reason:"attachment-unavailable",paths:["orders.csv"]});
    await flushPromises();
    expect(f.position.onlineRecord).toEqual(f.original);
    expect(f.view.get<HTMLInputElement>('[data-testid="record-search"]').element.value).toBe(f.originalKey);
    expect(f.view.get('[aria-current="true"][data-record]').attributes("data-record")).toBe(f.originalKey);
    expect(f.view.get('[data-testid="record-open-report"]').attributes("aria-expanded")).toBe("true");
    expect(f.view.get(".report-body").text()).toContain("Original case");
    expect(f.execution.submissions).toHaveLength(location==="local" ? 1 : 0);
    await f.execution.refreshActive(); await flushPromises();
    expect(f.view.get('[role="alert"]').text()).toMatch(/文件不可用.*orders\.csv/);
    expect(f.calls.filter(call=>call.operation==="run")).toHaveLength(1);
  } finally { f.stop(); }
});
it("does not restore a refused replay over a newer selection",async()=>{
  const f = await startReplay("local");
  try {
    await f.view.get('[data-record="5/201/202"]').trigger("click"); await flushPromises();
    f.submit({kind:"not-submitted",reason:"preparation-failed"}); await flushPromises();
    expect(f.position.onlineRecord).toEqual({agentId:"5",jobId:"201",executionId:"202"});
    expect(f.execution.report?.executionId).toBe("202");
    expect(f.position.recordQuery).toBe("");
    expect(f.view.find('[role="alert"]').exists()).toBe(false);
  } finally { f.stop(); }
});
it("keeps an unconfirmed replay selected without resubmitting it",async()=>{
  const f = await startReplay("agent");
  try {
    const pending = f.position.onlineRecord;
    f.submit(Promise.reject(Error("transport lost"))); await flushPromises();
    expect(f.position.onlineRecord).toEqual(pending);
    expect(f.execution.submissions).toHaveLength(1);
    expect(f.view.get('[data-testid="online-selected-run"]').text()).toContain("提交结果未确定");
    expect(f.calls.map(call=>call.operation)).toEqual(["run"]);
  } finally { f.stop(); }
});
it.each(["immediate","polled"])("loads the selected agent replay archive once (%s) and enables report export",async timing=>{
  const f = await startReplay("agent");
  try {
    f.submit(timing==="polled" ? {...f.replay,state:"running",executionReleased:false,reportState:"pending"} : f.replay);
    await flushPromises();
    if (timing==="polled") {
      expect(f.calls.map(call=>call.operation)).toEqual(["run"]);
      await f.execution.refreshActive(); await flushPromises();
    }
    expect(f.position.onlineRecord).toEqual({agentId:"5",jobId:"301",executionId:"302"});
    expect(f.view.get('[data-record="5/301/302"]').attributes("aria-current")).toBe("true");
    expect(f.calls.filter(call=>call.operation==="report")).toEqual([{operation:"report",context,location:{kind:"agent",agentId:"5"},runId:"301"}]);
    f.deliver(f.result); await flushPromises();
    await f.view.get('[data-testid="record-open-report"]').trigger("click");
    expect(f.view.get(".report-body").text()).toContain("Replayed case");
    expect(f.view.get('[data-testid="online-suite-export"]').attributes("disabled")).toBeUndefined();
  } finally { f.stop(); }
});
it("keeps the agent report readable but blocks export and replay when the requested data row differs",async()=>{
  const f = await startReplay("agent");
  try {
    const target=f.replay.task.target;
    if (target.kind!=="suite" || !target.rerun) throw Error("missing replay target");
    target.rerun.rowIndex=0;
    f.submit(f.replay); await flushPromises();
    f.deliver(f.result); await flushPromises();
    await f.view.get('[data-testid="record-open-report"]').trigger("click");
    expect(f.view.get(".report-body").text()).toContain("Replayed case");
    expect(f.view.find('[data-testid="online-suite-export"]').exists()).toBe(false);
    expect(f.view.find('[data-testid="evidence-rerun"]:enabled').exists()).toBe(false);
    expect(f.calls.filter(call=>call.operation==="run")).toHaveLength(1);
  } finally { f.stop(); }
});
it("shows an archive access refusal without retaining the revoked selection",async()=>{
  const f = await startReplay("agent");
  try {
    f.submit(f.replay); await flushPromises();
    expect(f.calls.map(call=>call.operation)).toEqual(["run","report"]);
    f.deliver(Promise.reject(Error("HTTP 403 forbidden"))); await flushPromises();
    expect(f.view.get('[role="alert"]').text()).toBe("关联记录已不可用，或当前成员无权查看。");
    expect(f.position.onlineRecord).toBeNull();
    expect(f.execution.report).toBeNull();
    expect(f.view.find('[data-testid="record-open-report"]').exists()).toBe(false);
  } finally { f.stop(); }
});
it.each(["selection","context","downgrade"])("discards a delayed replay report after a change of %s",async change=>{
  const f = await startReplay("agent");
  try {
    f.submit(f.replay); await flushPromises();
    expect(f.calls.map(call=>call.operation)).toEqual(["run","report"]);
    if (change==="selection") await f.view.get('[data-record="5/201/202"]').trigger("click");
    if (change==="context") f.execution.activate({...context,ownerId:"9"});
    if (change==="downgrade") {
      f.api.onlineExecution = async () => [{agentId:"5",jobId:"301",executionId:"302",scope:context.scope,
        view:"active-status",state:"running",cancelState:"none",executionReleased:false,canCancel:true}];
      await f.execution.refresh();
    }
    await flushPromises();
    f.deliver(f.result); await flushPromises();
    expect(f.execution.report?.executionId).toBe(change==="selection" ? "202" : undefined);
    expect(f.view.text()).not.toContain("Replayed case");
    if (change==="selection") expect(f.position.onlineRecord).toEqual(f.original);
  } finally { f.stop(); }
});
it.each(["submitting","running","archived","refresh-race","denied","back-to-list"])("tracks the selected saved case from launch to its debug archive once (%s)",async phase=>{
  const f = fixture(async()=>[], false);
  const {execution,view} = f;
  let acknowledge!:(value:FullOnlineJob)=>void;
  const accepted = new Promise<FullOnlineJob>(resolve=>{acknowledge=resolve;});
  try {
    const project = execution.project!, collection = project.collections[0]!;
    const locator = {...context.scope,projectId:project.id,collectionId:collection.id,folderIds:[],apiId:collection.apis[0]!.contract.id};
    const invocation = buildSavedCaseInvocation(locator,{caseId:"paid",scope:"base"});
    const archived = job("401");
    archived.task.contractProjectId = project.id;
    archived.task.target = {kind:"debug",invocation};
    archived.task.requiredCapabilities = ["task:debug"];
    const running:FullOnlineJob = {...archived,state:"running",executionReleased:false,reportState:"pending"};
    const startedAt = "2026-11-01T00:00:00Z", finishedAt = "2026-11-01T00:00:02Z";
    let remote = phase==="archived" || phase==="denied" ? archived : running;
    f.api.onlineExecution = async input=>{
      f.calls.push(input);
      if (input.operation==="run") return accepted;
      if (input.operation==="list") return phase==="submitting" ? [] : [remote];
      if (input.operation==="status") return remote;
      if (input.operation==="report" && phase==="denied") throw Error("HTTP 403 forbidden");
      if (input.operation==="report") return {executionId:"402",verdict:"passed",output:{kind:"debug",result:{
        runId:"debug-case-402",source:{sourceKind:"asset",locator,sourceApiRevision:"fixed"},mode:"case",startedAt,finishedAt,
        sourceProjectRevision:"project",executionSnapshotRevision:"snapshot",
        run:{collectionName:"Orders",startedAt,finishedAt,total:1,passed:1,failed:0},outcomes:[],exchanges:[],exchangeTotal:0,omittedExchangeCount:0,
        replay:{mode:"case",sourceKind:"asset",case:invocation.case,parameters:{},fields:[],available:false},console:[],warnings:[]}}};
      throw Error("unexpected " + input.operation);
    };
    execution.selectLocation({kind:"agent",agentId:"5"});
    const submitted = execution.run(archived.task.target);
    const receipt = execution.submissions[0]!;
    if (phase!=="submitting") { acknowledge(remote); await submitted; }
    if (phase==="refresh-race") remote = archived;
    view.getComponent(OnlineRunLaunch).vm.$emit("records",receipt.runId);
    await view.setProps({pane:"records"}); await flushPromises();
    if (phase==="denied") {
      expect(view.getComponent(RecordFilters).props("position").onlineRecord).toBeNull();
      expect(view.get('[role="alert"]').text()).toBe("关联记录已不可用，或当前成员无权查看。");
      expect(f.calls.filter(call=>call.operation==="report")).toHaveLength(1);
      return;
    }
    if (phase==="back-to-list") await view.get(".record-back").trigger("click");
    remote = archived;
    acknowledge(remote); await submitted;
    await execution.refreshActive(); await flushPromises();
    await execution.refresh(); await flushPromises();
    if (phase==="back-to-list") {
      expect(f.calls.some(call=>call.operation==="report")).toBe(false);
      expect(execution.report).toBeNull();
      return;
    }
    expect(view.getComponent(RecordFilters).props("position").onlineRecord).toEqual({agentId:"5",jobId:"401",executionId:"402"});
    expect(f.calls.filter(call=>call.operation==="report")).toEqual([{operation:"report",context,location:{kind:"agent",agentId:"5"},runId:"401"}]);
    expect(receipt.agentDebugLink).toMatchObject({runId:"debug-case-402",result:"passed"});
    expect(view.get('[data-testid="record-open-report"]').attributes("aria-expanded")).toBe("false");
  } finally { f.stop(); }
});
it("withholds a returning record when its status read predates a downgrade",async()=>{
  const remote = job("201");
  remote.state="running";remote.executionReleased=false;remote.reportState="pending";
  const minimum={jobId:"201",executionId:"202",agentId:"5",scope:context.scope,view:"active-status",
    state:"running",cancelState:"none",executionReleased:false,canCancel:true} as const;
  const f=fixture(async()=>[remote]);
  const original=f.api.onlineExecution;
  let release!:()=>void, statuses=0;
  const pending=new Promise<void>(done=>{release=done;});
  f.api.onlineExecution=async input=>{
    if (input.operation==="status") {
      if (++statuses===1) {await pending;return remote;}
      return minimum;
    }
    if (input.operation==="list" && statuses>=2) return [minimum];
    return original(input);
  };
  try {
    await f.view.setProps({pane:"records"});await flushPromises();
    await f.view.get('[data-record="5/201/202"]').trigger("click");
    await f.view.setProps({pane:"launch"});
    await f.view.setProps({pane:"records"});await flushPromises();
    expect(statuses).toBe(1);
    await f.execution.refreshActive();
    expect(f.execution.jobs).toEqual([minimum]);
    release();await flushPromises();
    expect(f.execution.jobs).toEqual([minimum]);
    expect(f.execution.report).toBeNull();
    expect(f.execution.resultSelection).toBeNull();
    expect(f.view.find(".record-detail .record-heading").exists()).toBe(false);
    expect(f.view.get('[role="alert"]').text()).toBe("关联记录已不可用，或当前成员无权查看。");
    expect(statuses).toBe(2);
    expect(f.calls.every(call=>call.operation==="list")).toBe(true);
  } finally {release();f.stop();}
});
it("omits UTC when an in-flight receipt has no usable submission time", async () => {
  const f = fixture(async () => []);
  try {
    f.execution.submissions = [{ context, runId:"missing-time", submittedAt:"",
      target:{kind:"workflow"}, targetName:"Local workflow", location:{kind:"local"}, pending:true, error:"" }];
    await f.view.setProps({pane:"records"}); await flushPromises();
    const cell = f.view.get('[data-record="missing-time"] .record-time');
    expect(cell.text()).toBe("未记录");
    expect(cell.find(".record-time-zone").exists()).toBe(false);
  } finally { f.stop(); }
});
it("links a stress receipt to its exact saved plan and run, keeping the version after a remote deletion", async () => {
  const f = fixture(async () => []);
  try {
    const plan = { formatVersion: 1 as const, target: {kind: "workflow" as const, workflowId: "flow"},
      maxVus: 1, load: {kind:"constant-vus" as const, vus:1}, termination:{maxIterations:1}, warmupMs:0, thinkTimeMs:0, pacingMs:0, gracefulStopMs:30000, connectionMode:"pooled" as const };
    f.execution.project!.stressPlans = ["first","second"].map(id => ({formatVersion:1,id,name:"Same",updatedAt:0,plan}));
    f.execution.saved = JSON.stringify(f.execution.project);
    f.execution.submissions = [{ context, runId:"receipt", submittedAt:"2026-12-13T04:00:00.000Z",
      target:{kind:"stress",stressPlanId:"second",stressVersion:"7",stressTrial:true}, targetName:"Same",location:{kind:"local"},pending:true,error:"" }];
    f.execution.resultSelection = {kind:"local",runId:"receipt"};
    await f.view.setProps({pane:"records"}); await flushPromises();
    const detail = f.view.get(".record-detail");
    expect(f.view.get('[data-record="receipt"]').text()).toContain("单次试跑");
    expect(f.view.get('[data-record="receipt"] .record-time-zone').text()).toBe("UTC");
    expect(detail.text()).toContain("单次试跑");
    expect(detail.text()).toContain("已保存版本 7");
    await detail.get('[data-testid="online-record-back-plan"]').trigger("click");
    expect(f.view.emitted("stress-plan")?.[0]).toEqual(["second","receipt"]);
    f.execution.project!.stressPlans.pop();
    f.execution.saved = JSON.stringify(f.execution.project); await flushPromises();
    expect(detail.find('[data-testid="online-record-back-plan"]').exists()).toBe(false);
    expect(detail.text()).toContain("已保存版本 7");
  } finally { f.stop(); }
});
it.each(["queued", "running", "ended"] as const)("distinguishes remote trials from a saved one-iteration plan without a local receipt (%s)", async state => {
  const remote = job("201");
  const f = fixture(async () => [remote]);
  try {
    const plan = StressPlanSchema.parse({formatVersion:1, target:{kind:"workflow",workflowId:"flow"},
      load:{kind:"constant-vus",vus:1}, termination:{maxIterations:1}});
    const project = f.execution.project!;
    project.stressPlans = [
      {formatVersion:1,id:"first",name:"Large",updatedAt:0,plan:{...plan,maxVus:4,termination:{maxIterations:20}}},
      {formatVersion:1,id:"second",name:"Small",updatedAt:0,plan},
    ];
    f.execution.saved = JSON.stringify(project);
    remote.task.contractProjectId = project.id;
    remote.task.target = {kind:"stress",plan};
    remote.task.requiredCapabilities = ["task:stress","stress:local-workers-v1"];
    remote.state = state; remote.executionReleased = state === "ended"; remote.reportState = "none";
    if (state === "ended") remote.cancelState = "confirmed";
    const reservation = {jobs:1 as const,processes:1,vus:1,requestConcurrency:1,maxRps:1,metricMemoryBytes:67108864};
    if (state !== "running") remote.stressTrial = true;
    else remote.stressMetadata = {trial:true,location:{kind:"agent",agentId:"5"},executor:{id:"5",name:"Agent"},
      workerCount:1,processes:1,resources:{requested:reservation,effective:reservation},contentionHints:[],
      runtime:{coreBuildId:"a".repeat(64),scriptApiId:"b".repeat(64),nodeVersion:"22.19.0",v8Version:"12.4",runtimeCompatibilityId:"compatible"},
      status:{preparation:"ready",execution:"running",upload:"pending"}};
    await f.view.setProps({pane:"records"}); await flushPromises();
    const row = f.view.get('[data-record="5/201/202"]');
    expect(row.text()).toContain("单次试跑");
    expect(row.text()).not.toContain("Small");
    expect(f.execution.stressPlanActive(project.stressPlans[0]!)).toBe(state !== "ended");
    project.stressPlans.pop();
    f.execution.view = {...f.execution.view!,project}; await flushPromises();
    expect(row.text()).toContain("Large");
  } finally { f.stop(); }
});
it('discovers new server tasks once when entering or returning to records even while the launch location is local',async()=>{
  let remote:FullOnlineJob[]=[];
  const f=fixture(async()=>remote);
  try{
    await f.execution.refresh();expect(f.execution.jobs).toHaveLength(0);
    remote=[job('101')];
    await f.view.setProps({pane:'records'});await flushPromises();
    expect(f.execution.location.kind).toBe('local');
    expect(f.view.find('[data-record="5/101/102"]').exists()).toBe(true);
    expect(f.calls.filter(row=>row.operation==='list')).toHaveLength(2);
    await f.view.setProps({pane:'launch'});remote=[job('201')];await f.view.setProps({pane:'records'});await flushPromises();
    expect(f.view.find('[data-record="5/201/202"]').exists()).toBe(true);
    await f.view.setProps({active:false});remote=[job('301')];await f.view.setProps({active:true});await flushPromises();
    expect(f.view.find('[data-record="5/301/302"]').exists()).toBe(true);
    expect(f.calls.filter(row=>row.operation==='list')).toHaveLength(4);
    expect(f.calls.every(row=>row.operation==='list'&&row.limit===20)).toBe(true);
  }finally{f.stop();}
});
it('ignores a previous project response and shows local and agent record sources without inferring an old agent name',async()=>{
  let release!:(jobs:FullOnlineJob[])=>void;
  const next={...context,scope:{...context.scope,projectId:'44'}};
  const f=fixture(async input=>input.context.scope.projectId==='33'?new Promise(resolve=>{release=resolve;}):[job('201',next)]);
  try{
    await f.view.setProps({pane:'records'});await flushPromises();
    f.execution.activate(next);await flushPromises();
    release([job('101')]);await flushPromises();
    expect(f.execution.jobs.map(row=>row.jobId)).toEqual(['201']);
    expect(f.view.find('[data-record="5/101/102"]').exists()).toBe(false);
    f.execution.submissions=[{context:next,runId:'local-run',submittedAt:'2030-01-01T00:00:00.000Z',target:{kind:'workflow'},targetName:'Local workflow',location:{kind:'local'},pending:false,error:''}];
    await flushPromises();
    expect(f.view.get('[data-record="5/201/202"] .record-location').text()).toContain('代理');
    expect(f.view.get('[data-record="5/201/202"] .record-location').text()).toContain('5');
    expect(f.view.get('[data-record="local-run"] .record-location').text()).toBe('本机');
    f.execution.agents={agents:[{id:'5',name:'Current Linux agent'}]} as never;await flushPromises();
    expect(f.view.get('[data-record="5/201/202"] .record-location').text()).toContain('Current Linux agent（当前名称）');
    expect(f.view.get('[data-record="5/201/202"] .record-location').attributes('title')).toBe(f.view.get('[data-record="5/201/202"] .record-location').text());
    expect(f.calls).toHaveLength(2);
  }finally{f.stop();}
});
it("preserves the cancelled verdict when selecting an earlier successful upload", async()=>{
  const remote={...job("40"),cancelState:"confirmed" as const,summary:{verdict:"cancelled"}};
  const f=fixture(async()=>[remote]);
  try{
    await f.view.setProps({pane:"records"});await flushPromises();
    f.execution.resultSelection={kind:"agent",job:remote};
    f.execution.report={executionId:"41",verdict:"passed",executionFact:"started"};
    await flushPromises();
    expect(f.view.get('[data-record="5/40/41"] .verdict').attributes("data-verdict")).toBe("cancelled");
  }finally{ f.stop(); }
});
it('shows the real completed-message timestamp without fetching each archived report or calling it a start time',async()=>{
  const finishedAt='2026-11-23T19:04:10.913Z';
  const remote={...job('40'),summary:{messageId:'completed-41',jobId:'40',executionId:'41',kind:'completed',verdict:'passed',finishedAt,executionReleased:true,evidenceComplete:true}};
  const f=fixture(async()=>[remote]);
  try{
    await f.view.setProps({pane:'records'});await flushPromises();
    const row=f.view.get('[data-record="5/40/41"]');
    expect(row.get('time').attributes('datetime')).toBe(finishedAt);
    expect(row.get('time').attributes('title')).toContain('19:04:10.913');
    expect(row.get('time').attributes('title')).toContain('UTC');
    expect(row.get('time .record-time-zone').text()).toBe('UTC');
    expect(row.get('.record-time-kind').text()).toBe('结束时间');
    f.i18n.global.locale.value='en';await flushPromises();
    expect(row.get('.record-time-kind').text()).toBe('Finished at');
    expect(f.calls.map(row=>row.operation)).toEqual(['list']);
  }finally{f.stop();}
});
it.each(['not-a-time',null,123,'2026-11-23T19:04:10.913'])('keeps an unavailable job timestamp honest for %s',async finishedAt=>{
  const remote={...job('40'),summary:{jobId:'40',executionId:'41',kind:'completed',finishedAt}};
  const f=fixture(async()=>[remote]);
  try{
    await f.view.setProps({pane:'records'});await flushPromises();
    const row=f.view.get('[data-record="5/40/41"]');
    expect(row.find('time').exists()).toBe(false);expect(row.text()).toContain('未记录');
    expect(row.find('.record-time-zone').exists()).toBe(false);
  }finally{f.stop();}
});

it("loads older jobs with the server cursor and filters across pages without duplicates",async()=>{
  const f=fixture(async input=>input.beforeJobId?[job("80")]:Array.from({length:20},(_,i)=>job(String(100-i))));
  try{
    await f.view.setProps({pane:"records"});await flushPromises();
    f.execution.jobs=f.execution.jobs.map(row=>({...row}));
    await flushPromises();
    await f.view.get('[data-testid="records-more"]').trigger("click");await flushPromises();
    expect(f.calls.some(input=>input.operation==="list" && input.beforeJobId==="81")).toBe(true);
    expect(f.view.findAll("[data-record]")).toHaveLength(21);
    await f.view.get('[data-testid="record-search"]').setValue("80");
    expect(f.view.find('[data-record="5/80/81"]').exists()).toBe(true);
    await f.view.get('[data-testid="record-search"]').setValue("never-present");
    expect(f.view.findAll("[data-record]")).toHaveLength(0);
    await f.view.get('[data-testid="record-search"]').setValue("");
    expect(f.view.findAll("[data-record]")).toHaveLength(21);
  }finally{f.stop();}
});

it('C12 sends only the selected archived job to sharing and drops the action for another execution or inaccessible project',async()=>{
  const f=fixture(async()=>[]);
  try{
    const remote=job('40');
    f.execution.resultSelection={kind:'agent',job:remote};
    f.execution.report={executionId:'41',verdict:'passed',executionFact:'started'};
    const panel=mount(OnlineExecutionPanel,{props:{execution:f.execution,reportOnly:true},global:{plugins:[f.i18n]}});
    await panel.get('[data-testid=record-open-report]').trigger('click');
    await panel.get('[data-testid=collaboration-publish-result]').trigger('click');
    expect(panel.emitted('collaboration')).toEqual([[{context,source:{kind:'server-report',jobId:'40'}}]]);
    f.execution.resultSelection={kind:'agent',job:job('42')};await flushPromises();
    expect(panel.find('[data-testid=collaboration-publish-result]').exists()).toBe(false);
    f.execution.resultSelection={kind:'agent',job:remote};f.execution.projectAccessLost=true;await flushPromises();
    expect(panel.find('[data-testid=collaboration-publish-result]').exists()).toBe(false);
    expect(f.calls.filter(call=>call.operation!=='list')).toHaveLength(0);
  }finally{f.stop();}
});

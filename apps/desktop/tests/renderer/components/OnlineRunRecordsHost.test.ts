// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {enableAutoUnmount,flushPromises,mount} from '@vue/test-utils';
import {ContractWorkspaceSchema, StressPlanSchema} from '@apicc/core/schema';
import {workspaceFixture} from '../../../../../packages/core/tests/helpers/contractFixtures.js';
import {createMemoryApi} from '../../../src/renderer/src/api/memory.js';
import {createOnlineStore} from '../../../src/renderer/src/stores/online.js';
import {createOnlineProjectAdapter} from '../../../src/renderer/src/stores/onlineProjectAdapter.js';
import {createI18nInstance} from '../../../src/renderer/src/i18n/index.js';
import OnlineExecutionPanel from '../../../src/renderer/src/components/online/OnlineExecutionPanel.vue';
import OnlineRunRecordsHost from '../../../src/renderer/src/components/online/OnlineRunRecordsHost.vue';
import type {FullOnlineJob,OnlineExecutionContext,OnlineExecutionInput} from '../../../src/shared/online/execution.js';
enableAutoUnmount(afterEach);
const context:OnlineExecutionContext={serverId:'https://control.test/api/v1',ownerId:'7',scope:{workspaceId:'11',groupId:'22',projectId:'33'}};
function job(id:string,owner=context):FullOnlineJob{return {jobId:id,executionId:String(Number(id)+1),agentId:'5',state:'ended',cancelState:'none',executionReleased:true,reportState:'archived',task:{protocolVersion:1,jobId:id,executionId:String(Number(id)+1),scope:owner.scope,submittedByUserId:owner.ownerId,contractProjectId:'00000000-0000-4000-8000-000000000018',snapshotId:'66',manifestHash:'a'.repeat(64),target:{kind:'workflow',workflowId:'00000000-0000-4000-8000-000000000091'},policyVersion:'0',requiredCoreBuildId:'b'.repeat(64),scriptPlanDigest:'c'.repeat(64),executionProfile:'no-script',runtimeCompatibilityId:'recorded-agent-runtime',dispatchKind:'dedicated-task',requiredCapabilities:['task:workflow']}};}
function fixture(list:(input:Extract<OnlineExecutionInput,{operation:'list'}>)=>Promise<FullOnlineJob[]>){
  const api=createMemoryApi(),calls:OnlineExecutionInput[]=[];
  api.onlineExecution=async input=>{calls.push(input);if(input.operation==='list')return list(input);throw Error(`unexpected ${input.operation}`);};
  const online=createOnlineStore({api,storage:sessionStorage}),execution=online.execution;
  execution.activate(context);execution.setVisible(true);
  const project=ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  execution.project=project;execution.saved=JSON.stringify(project);
  execution.view={project,problems:[],assets:{...context.scope,format:'contract-files-v1',contractProjectId:project.id,version:'1',manifestHash:'a'.repeat(64),files:[]}};
  const adapter=createOnlineProjectAdapter(execution,api,()=>false,()=>false);
  const {i18n}=createI18nInstance();i18n.global.locale.value='zh-CN';
  const view=mount(OnlineRunRecordsHost,{props:{online,adapter,pane:'launch',reportError:vi.fn()},global:{plugins:[i18n],stubs:{OnlineRunLaunch:true,OnlineExecutionPanel:true,OnlineSchedulesPanel:true,OnlineNotificationsPanel:true}}});
  return {view,online,execution,adapter,calls,i18n,stop(){execution.setVisible(false);adapter.stop();}};
}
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

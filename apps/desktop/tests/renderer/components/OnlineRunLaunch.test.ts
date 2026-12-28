// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { ContractWorkspaceSchema, StressPlanSchema } from "@apicc/core/schema";
import { workspaceFixture } from "../../../../../packages/core/tests/helpers/contractFixtures.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { createOnlineExecutionStore } from "../../../src/renderer/src/stores/onlineExecution.js";
import { createOnlineProjectAdapter } from "../../../src/renderer/src/stores/onlineProjectAdapter.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import OnlineRunLaunch from "../../../src/renderer/src/components/online/OnlineRunLaunch.vue";
import OnlineExecutionPanel from "../../../src/renderer/src/components/online/OnlineExecutionPanel.vue";
import type { OnlineExecutionInput } from "../../../src/shared/online/execution.js";

enableAutoUnmount(afterEach);
it.each(['selection','remount','cancel'] as const)('launches the saved stress environment and revokes hidden origin consent after %s', async change => {
  const requests: OnlineExecutionInput[]=[];
  const execution=createOnlineExecutionStore({onlineExecution:async input=>{requests.push(input); if(input.operation!=='run')throw Error('unexpected-operation'); if(change==='cancel')throw Error("Error invoking remote method 'online:execution': Error: local-run-cancelled"); return {location:{kind:'local'},runId:input.runId,snapshotId:'66',manifestHash:'a'.repeat(64),runtimeCompatibilityId:'compatible',scriptTimeoutMs:3000,output:{kind:'stress-failure',error:'worker-failed',started:false,requests:{started:0,completed:0}}};}});
  const scope={workspaceId:'11',groupId:'22',projectId:'33'};
  execution.activate({scope,ownerId:'7',serverId:'https://control.test/api/v1'}); execution.setVisible(true);
  const project=ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  const planEnvironment='00000000-0000-4000-8000-000000000019', projectEnvironment='00000000-0000-4000-8000-000000000029';
  project.workflows = [{ executionVersion: 2 as const, inputs: {}, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 },id:"00000000-0000-4000-8000-000000000091",name:"Saved workflow",status:"enabled",nodes:[{id:"noop",kind:"noop"}],edges:[]}];
  project.environments=[{id:planEnvironment,name:'Bound plan environment',variables:{},baseUrls:{}},{id:projectEnvironment,name:'Other project environment',variables:{},baseUrls:{}}];
  project.stressPlans=[{formatVersion:1,id:'bound-stress-environment',name:'Bound plan',updatedAt:0,plan:StressPlanSchema.parse({formatVersion:1,target:{kind:'workflow',workflowId:'00000000-0000-4000-8000-000000000091'},environmentId:planEnvironment,load:{kind:'constant-vus',vus:1},termination:{maxIterations:1}})}];
  execution.project=project; execution.saved=JSON.stringify(project); execution.environmentId=projectEnvironment;
  execution.view={project,problems:[],assets:{...scope,format:'contract-files-v1',contractProjectId:project.id,version:'1',manifestHash:'a'.repeat(64),files:[]}};
  const adapter=createOnlineProjectAdapter(execution,createMemoryApi(),()=>false,()=>false);
  const {i18n}=createI18nInstance(); i18n.global.locale.value='zh-CN';
  const options={props:{execution,adapter,reportError:vi.fn()},global:{plugins:[i18n]}};
  let view=mount(OnlineRunLaunch,options);
  try {
    await view.get('[data-testid="launch-kind"]').setValue('stress'); await view.get('[data-testid="launch-target"]').setValue(true); await flushPromises();
    expect(view.get('.launch-preview').text()).toContain('Bound plan environment');
    await view.get('.stress-launch input:not([type=number])').setValue('http://127.0.0.1:8123');
    await view.get('[data-testid="launch-stress-confirm"]').trigger('click'); await flushPromises();
    expect(view.get('[data-testid="run-btn"]').attributes('disabled')).toBeUndefined();
    if(change==='cancel'){
      await view.get('[data-testid="run-btn"]').trigger('click'); await flushPromises();
      expect(requests).toHaveLength(1);
      expect(view.text()).not.toContain('local-run-cancelled');
      expect(view.text()).toContain(i18n.global.t('runRecords.cancelledLocal'));
      return;
    }
    if(change==='selection'){
      await view.get('[data-testid="launch-kind"]').setValue('workflow');
      await view.get('[data-testid="launch-kind"]').setValue('stress');
      await view.get('[data-testid="launch-target"]').setValue(true); await flushPromises();
    } else {
      view.unmount(); view=mount(OnlineRunLaunch,options); await flushPromises();
      await view.get('[data-testid="launch-kind"]').setValue('stress');
      await view.get('[data-testid="launch-target"]').setValue(true); await flushPromises();
    }
    expect(view.get<HTMLInputElement>('.stress-launch input:not([type=number])').element.value).toBe('');
    expect(view.get('[data-testid="run-btn"]').attributes('disabled')).toBeDefined();
    expect(requests).toHaveLength(0);
    await view.get('.stress-launch input:not([type=number])').setValue('http://127.0.0.1:8123');
    await view.get('[data-testid="launch-stress-confirm"]').trigger('click'); await flushPromises();
    await view.get('[data-testid="run-btn"]').trigger('click'); await flushPromises();
    expect(requests).toHaveLength(1); expect(requests[0]).toMatchObject({environmentId:planEnvironment,target:{kind:'stress',plan:{environmentId:planEnvironment}}});
    expect(execution.environmentId).toBe(projectEnvironment);
  } finally {execution.setVisible(false); adapter.stop();}
});
it("shows the recovered local report verdict, request fact and reason only for its exact run ID", async () => {
  const execution = createOnlineExecutionStore({onlineExecution:async () => []});
  const runId = crypto.randomUUID();
  execution.resultSelection = {kind:"local",runId};
  execution.report = {executionId:runId,verdict:"timed-out",executionFact:"uncertain",reasonCode:"job-timeout"};
  const { i18n } = createI18nInstance(); i18n.global.locale.value = "en";
  const panel = mount(OnlineExecutionPanel,{props:{execution,reportOnly:true},global:{plugins:[i18n]}});
  const report = panel.get('[data-testid="online-execution-report"]');
  expect(report.text()).toContain(i18n.global.t("onlineExecution.states.timed-out"));
  expect(report.text()).toContain(i18n.global.t("onlineExecution.states.uncertain"));
  expect(report.get('[role="alert"]').text()).toBeTruthy();
  execution.resultSelection = {kind:"local",runId:crypto.randomUUID()}; await flushPromises();
  expect(panel.find('[data-testid="online-execution-report"]').exists()).toBe(false);
});
it("keeps online selection read-only, preserves the exact dispatched case and only opens that submission", async () => {
  const requests: Array<Extract<OnlineExecutionInput, {operation:"run"}>> = [];
  let settle!: () => void;
  const gate = new Promise<void>(resolve => { settle = resolve; });
  let finishWorkflow: (() => void) | undefined;
  const execution = createOnlineExecutionStore({ onlineExecution: async input => {
    if (input.operation !== "run") return [];
    requests.push(input);
    if (input.target.kind === "workflow") {
      await new Promise<void>(resolve => { finishWorkflow = resolve; });
      return { location:{kind:"local"}, runId:input.runId, snapshotId:"66", manifestHash:"a".repeat(64), runtimeCompatibilityId:"local", scriptTimeoutMs:3000,
        output:{kind:"failure",targetKind:"workflow",error:"fixture workflow",result:{collectionId:"",collectionName:"workflow",startedAt:"2026-10-26T16:00:00.000Z",finishedAt:"2026-10-26T16:00:00.001Z",total:0,passed:0,failed:1,cases:[]}} };
    }
    await gate;
    throw new Error("submission-uncertain");
  }});
  const scope = {workspaceId:"11",groupId:"22",projectId:"33"};
  execution.activate({scope,ownerId:"7",serverId:"https://control.test/api/v1"});
  execution.setVisible(true);
  const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  const asset = project.collections[0]!.apis[0]!;
  const linuxId = "00000000-0000-4000-8000-000000000055";
  asset.contract.request.path = " https://tester:synthetic@private.example/users?key=hidden";
  project.environments = [{id:linuxId,name:"Linux",variables:{},baseUrls:{}}];
  asset.cases = ["First", "Second"].map((name, index) => ({id:"case-"+index,name,scope:"base",parameters:{},assertions:[],preOperations:[],postOperations:[]}));
  project.workflows = [{ executionVersion: 2 as const, inputs: {}, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 }, id: "00000000-0000-4000-8000-000000000091", name: "Enabled", status: "enabled", nodes: [{id:"noop",kind:"noop"}], edges: [] }];
  project.stressPlans = [{ formatVersion: 1, id:"saved", name:"Saved plan", updatedAt:0, plan: StressPlanSchema.parse({
    formatVersion:1, target:{kind:"workflow",workflowId:project.workflows[0]!.id}, load:{kind:"constant-vus",vus:1},termination:{maxIterations:1},
  })}];
  execution.project = project; execution.saved = JSON.stringify(project);
  execution.view = { project, problems: [], assets:{...scope,format:"contract-files-v1",contractProjectId:project.id,version:"1",manifestHash:"a".repeat(64),files:[]} };
  const adapter = createOnlineProjectAdapter(execution, createMemoryApi(), () => false, () => false);
  const { i18n } = createI18nInstance(); i18n.global.locale.value = "zh-CN";
  const panel = mount(OnlineRunLaunch, {props:{execution,adapter,reportError:vi.fn()},global:{plugins:[i18n]}});
  try {
    const kind = panel.get('[data-testid="launch-kind"]');
    expect(kind.findAll("option").map(item => item.attributes("value"))).toEqual(["case","suite","workflow","stress"]);
    const search = panel.get<HTMLInputElement>('[data-testid="launch-search"]');
    expect(panel.get(".case-api").text()).not.toContain("synthetic@private");
    await search.setValue("/users");
    expect.soft(panel.findAll('[data-testid="launch-target"]')).toHaveLength(2);
    await search.setValue("Second");
    const filtered = panel.get('[data-testid="launch-target"]'); await filtered.setValue(true); await flushPromises();
    expect(panel.get(".launch-preview h3").text()).toBe("Second");
    expect(panel.get(".launch-preview dl").findAll("dt").map(item => item.text())).toEqual(["接口","用例","环境","执行位置"]);
    await panel.get('[data-testid="launch-clear"]').trigger("click"); await flushPromises();
    expect(search.element.value).toBe("Second");
    expect(panel.find(".launch-preview h3").exists()).toBe(false);
    expect(panel.get('[data-testid="run-btn"]').attributes("disabled")).toBeDefined();
    await search.setValue("");
    const pick = panel.findAll('[data-testid="launch-target"]')[1]!;
    await pick.setValue(true); await flushPromises();
    await search.setValue("First");
    const submit = panel.get('[data-testid="run-btn"]');
    expect(submit.attributes("disabled")).toBeDefined();
    await submit.trigger('click');
    expect(requests).toHaveLength(0);
    await panel.get('[data-testid="reveal-selected"]').trigger('click');
    expect(search.element.value).toBe("");
    expect(panel.get<HTMLInputElement>('input:checked').element.value).toBe(pick.attributes('value'));
    expect(adapter.editor.locator).toBeNull(); expect(requests).toHaveLength(0);
    await panel.setProps({readOnly:true}); expect(panel.get('[data-testid="run-btn"]').attributes("disabled")).toBeDefined();
    await panel.setProps({readOnly:false});
    const button = panel.get('[data-testid="run-btn"]');
    await adapter.editor.load(adapter.apiEntries().find(row=>row.asset.contract.id===asset.contract.id)!.locator);
    const owner=adapter.editor.activeKey!;
    const context=JSON.stringify([owner,adapter.editor.sessions[owner]!.generation]);
    const unit=JSON.stringify([context,"case-1","base"]);
    adapter.cases.overrideDrafts.set(unit,{text:"{",error:"invalid"});
    await flushPromises();
    expect(button.attributes("disabled")).toBeDefined();
    await button.trigger("click");expect(requests).toHaveLength(0);
    await panel.get('[data-testid="launch-saved-only"]').setValue(true);
    await Promise.all([button.trigger("click"),button.trigger("click")]); await flushPromises();
    expect(requests).toHaveLength(1);
    expect(adapter.cases.overrideDrafts.get(unit)?.text).toBe("{");
    expect(panel.get<HTMLInputElement>('[data-testid="launch-saved-only"]').element.checked).toBe(false);
    adapter.cases.overrideDrafts.delete(unit);
    await flushPromises();
    expect(requests[0]).toMatchObject({operation:"run",expectedVersion:"1",location:{kind:"local"},target:{kind:"debug",invocation:{mode:"case",case:{apiId:asset.contract.id,caseId:"case-1",scope:"base"}}}});
    const recordsButton = panel.findAll("button").find(item => item.text().includes("本次运行") || item.text().includes("View this run"))!;
    await recordsButton.trigger("click"); expect(panel.emitted("records")?.[0]).toEqual([requests[0]!.runId]);
    await panel.findAll('[data-testid="launch-target"]')[0]!.setValue(true); settle(); await flushPromises();
    expect(panel.text()).not.toContain("查看本次运行");
    expect(panel.text()).not.toContain("submission-uncertain");
    await panel.findAll('[data-testid="launch-target"]')[1]!.setValue(true); await button.trigger("click"); await flushPromises();
    expect(panel.text()).toContain("已选中原提交");
    expect(requests).toHaveLength(1);
    await panel.findAll("button").find(item => item.text() === "查看本次运行")!.trigger("click");
    expect(panel.emitted("records")?.at(-1)).toEqual([requests[0]!.runId]);
    await kind.setValue("stress"); await flushPromises();
    await panel.get('[data-testid="launch-target"]').setValue(true); await flushPromises();
    expect(panel.get(".plan-scope").text()).toContain("Enabled");
    expect(button.attributes("disabled")).toBeDefined();
    const origins = panel.get(".stress-launch input:not([type=number])");
    await origins.setValue("http://127.0.0.1:8123"); await panel.get('[data-testid="launch-stress-confirm"]').trigger("click");
    expect(button.attributes("disabled")).toBeUndefined();
    await panel.setProps({ dirtyStressPlanId: "saved" });
    expect(button.attributes("disabled")).toBeDefined();
    expect(panel.text()).toContain("请先保存所选目标");
    await button.trigger("click"); expect(requests).toHaveLength(1);
    await panel.setProps({ dirtyStressPlanId: "other" });
    expect(button.attributes("disabled")).toBeUndefined();
    await origins.setValue("http://127.0.0.1:8124");
    expect(button.attributes("disabled")).toBeDefined(); expect(requests).toHaveLength(1);
    await kind.setValue("workflow"); await panel.get('[data-testid="launch-target"]').setValue(true); await flushPromises();
    await button.trigger("click"); finishWorkflow!(); await flushPromises();
    expect(panel.text()).toContain("查看本次运行"); expect(panel.text()).toContain("运行已结束");
    execution.environmentId = linuxId; await flushPromises();
    expect(panel.text()).not.toContain("查看本次运行"); expect(panel.text()).not.toContain("运行已结束"); expect(requests).toHaveLength(2);
    await button.trigger("click");
    execution.selectLocation({kind:"agent",agentId:"11"}); await flushPromises();
    expect(panel.get('[data-testid="active-run"]').text()).toContain("Enabled");
    expect(panel.get('[data-testid="launch-cancel"]').attributes("disabled")).toBeUndefined();
    finishWorkflow!(); await flushPromises();
    expect(panel.text()).not.toContain("查看本次运行"); expect(panel.text()).not.toContain("运行已结束"); expect(requests).toHaveLength(3);
    expect(execution.submissions[0]).toMatchObject({environmentId:linuxId,location:{kind:"local"},runId:requests[2]!.runId});
  } finally { settle(); finishWorkflow?.(); adapter.stop(); execution.setVisible(false); }
});

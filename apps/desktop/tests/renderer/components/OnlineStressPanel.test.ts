// @vitest-environment jsdom
import { vi, afterEach, describe, expect, it } from 'vitest';
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { reactive } from "vue";
import { ContractWorkspaceSchema, StressPlanSchema, StressReportV2Schema } from '@apitern/core/schema';
import { workspaceFixture } from '../../../../../packages/core/tests/helpers/contractFixtures.js';
import { preflightStressPlan } from '../../../src/main/stressPreflight.js';
import { createOnlineExecutionStore } from '../../../src/renderer/src/stores/onlineExecution.js';
import OnlineStressPanel from '../../../src/renderer/src/components/online/OnlineStressPanel.vue';
import { createI18nInstance } from '../../../src/renderer/src/i18n/index.js';
import { OnlineJobSchema, OnlineLocalResultSchema, type OnlineExecutionInput } from '../../../src/shared/online/execution.js';
import { FullOnlineJobSchema } from '../../../src/shared/online/execution.js';
import { stressV2Report } from '../../helpers/stressV2.js';
import OnlineExecutionDetails from '../../../src/renderer/src/components/online/OnlineExecutionDetails.vue';
import OnlineExecutionPanel from '../../../src/renderer/src/components/online/OnlineExecutionPanel.vue';
import { defaultAgentConfig,defaultPolicyConfig,ProjectExecutionAgentsSchema } from '@apitern/execution/contract';
enableAutoUnmount(afterEach);
function panelFixture(port: Parameters<typeof createOnlineExecutionStore>[0], empty = false, phases = false) {
  const store = createOnlineExecutionStore(port);
  const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  project.workflows = [{ executionVersion: 2 as const, inputs: {}, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 }, id: '00000000-0000-4000-8000-000000000091', name: 'Scenario', status: 'enabled', nodes: [{ id: 'noop', kind: 'noop' }], edges: [] }];
  project.stressPlans = [{ formatVersion: 1, id: 'saved', name: 'Saved scenario', updatedAt: 0, plan: StressPlanSchema.parse({ formatVersion: 1, target: { kind: 'workflow', workflowId: project.workflows[0]!.id }, load: { kind: 'constant-vus', vus: 1 }, termination: { maxIterations: 1 } }) }];
  if (empty) { project.workflows = []; project.collections = []; project.stressPlans = []; }
  if (phases) {
    const api = project.collections[0]!.apis[0]!, create = api.cases[0]!;
    const request = api.contract.request;
    if (request.protocol !== 'http') throw Error('expected HTTP');
    create.extractors = [{ id:'x', name:'orderId', method:'value', selector:{target:'bodyJson',path:'$.id'}, required:true }];
    for (const method of ['PATCH','DELETE'] as const) api.cases.push({
      ...create, id:method, name:method, extractors:[], requestOverride:{...request,method,path:'/users/{{orderId}}'}
    });
  }
  const context = { serverId: 'https://control.test/api/v1', ownerId: '7', scope: { workspaceId: '11', groupId: '22', projectId: '33' } };
  store.activate(context); store.setVisible(true); store.project = project; store.saved = JSON.stringify(project);
  store.view = { project, problems: [], assets: { ...context.scope, format: 'contract-files-v1', contractProjectId: project.id, version: '1', manifestHash: 'a'.repeat(64), files: [] } };
  const { i18n } = createI18nInstance();
  return { store, i18n, view: mount(OnlineStressPanel, { props: { execution: store }, global: { plugins: [i18n] } }) };
}
describe('online stress plan entry', () => {
  it('saves, checks and authorizes only the complete phased trial and cancels the matching run', async () => {
    const calls: OnlineExecutionInput[] = [];
    let finish!: (value:unknown)=>void;
    const pending = new Promise(resolve=>{ finish=resolve; });
    const f=panelFixture({
      stressPreflight: async(scope,plan) => {
        if (!("kind" in scope)) throw Error('expected an online snapshot');
        return preflightStressPlan(scope.project,plan,scope.revision);
      },
      onlineExecution: async input=>{
        calls.push(input);
        if(input.operation==='saveProject') return {...f.store.view!,project:input.project,assets:{...f.store.view!.assets,version:'2'}};
        if(input.operation==='run') return pending;
        if(input.operation==='cancel') return {};
        throw Error('unexpected operation');
      }
    },false,true);
    f.i18n.global.locale.value='en';
    const field=(id:string)=>f.view.get('[data-testid="'+id+'"]');
    const collection=f.store.project!.collections[0]!;
    const key='case:'+collection.id+':'+collection.apis[0]!.contract.id+':';
    try {
      await field('online-stress-new').trigger('click');
      await field('online-stress-name').setValue('Batch users');
      await field('stress-mode-phased').trigger('click');
      await field('phase-target-publish').setValue(key+'case-create-user');
      await field('phase-target-borrow').setValue(key+'PATCH');
      await field('phase-target-consume').setValue(key+'DELETE');
      await field('stress-mode-apply').trigger('click');
      await field('online-stress-save').trigger('click'); await flushPromises();
      expect(f.store.project!.stressPlans?.at(-1)?.plan.scenarios?.map(row=>row.keyFlow?.action)).toEqual(['publish','borrow','consume']);
      await field('online-stress-trial').trigger('click');
      expect(field('stress-review-scope').find('input').exists()).toBe(false);
      expect(field('online-stress-preview').text()).toContain('1 VU per scenario');
      expect(field('online-stress-preview').text()).not.toContain('3 iterations');
      await field('stress-preflight').trigger('click');await flushPromises();
      expect(field('stress-preflight-result').text()).toContain('Static check passed');
      await field('online-stress-use-origins').trigger('click');
      await field('online-stress-confirm').trigger('click');
      await field('online-stress-origins').setValue('');
      expect(field('online-stress-confirm-trial').attributes('disabled')).toBeDefined();
      expect(f.store.stressConfirmedOrigins).toEqual([]);
      await field('online-stress-use-origins').trigger('click');
      await field('online-stress-confirm').trigger('click');
      expect(calls.filter(c=>c.operation==='run')).toHaveLength(0);
      await field('online-stress-confirm-trial').trigger('click');await flushPromises();
      const run=calls.find(call=>call.operation==='run');
      if (!run || run.operation!=='run' || run.target.kind!=='stress') throw Error('expected a stress trial');
      expect(run.target.plan.scenarios?.map(row=>row.schedule?.termination.maxIterations)).toEqual([1,1,1]);
      expect(run.runConfig.stress).toMatchObject({trial:true,workerCount:1,confirmedTargetOrigins:['https://example.test']});
      await field('online-stress-stop').trigger('click');await flushPromises();
      expect(calls.filter(c=>c.operation==='cancel')).toMatchObject([{runId:run.runId}]);
    } finally {
      finish({location:{kind:'local'},runId:f.store.activeLocalRunId,snapshotId:'66',manifestHash:'a'.repeat(64),runtimeCompatibilityId:'compatible',scriptTimeoutMs:3000,output:{kind:'stress-failure',error:'worker-failed',started:false,requests:{started:0,completed:0}}});
      await flushPromises(); f.store.setVisible(false);
    }
  });
  it('explains an empty project and offers a path to case creation without sending anything', async () => {
    const f = panelFixture({ onlineExecution: async () => { throw Error('unexpected request'); } }, true);
    try {
      await flushPromises();
      expect(f.view.get('[data-testid="online-stress-new"]').attributes('disabled')).toBeDefined();
      expect(f.view.get('[data-testid="stress-no-targets"]').text()).toBe(f.i18n.global.t('onlineStressDraft.noTargets'));
      await f.view.get('[data-testid="stress-to-cases"]').trigger('click');
      expect(f.view.emitted('cases')).toHaveLength(1);
    } finally { f.store.setVisible(false); }
  });

  it('keeps separate edits when switching plans and never restores execution authorization', async () => {
    const f = panelFixture({onlineExecution:async()=>{throw Error('unexpected request');}});
    const prompt = vi.spyOn(window,"confirm").mockReturnValue(false);
    try {
      await f.view.get('[data-plan-id="saved"]').trigger("click");
      await f.view.get('.basic-load input').setValue("3");
      await f.view.get('[data-testid="online-stress-new"]').trigger("click");
      await f.view.get('[data-testid="online-stress-name"]').setValue("another");
      expect(prompt).not.toHaveBeenCalled();
      await f.view.get('[data-plan-id="saved"]').trigger("click");
      expect(f.view.get<HTMLInputElement>('.basic-load input').element.value).toBe("3");
      const count = '[data-testid="stress-iterations"]';
      await f.view.get(count).setValue("");
      await f.view.get('[data-testid="online-stress-new"]').trigger("click");
      await f.view.get('[data-plan-id="saved"]').trigger("click");
      expect(f.view.get<HTMLInputElement>(count).element.value).toBe("");
      expect(f.store.stressConfirmedOrigins).toEqual([]);
    } finally {prompt.mockRestore();f.store.setVisible(false);}
  });

  it('cancels a saved edit or a new plan and clears target authorization', async () => {
    const f = panelFixture({ onlineExecution: async () => { throw Error('unexpected request'); } });
    try {
      await f.view.get('[data-plan-id="saved"]').trigger('click');
      await f.view.get('[data-testid="online-stress-origins"]').setValue('http://127.0.0.1:8123');
      await f.view.get('[data-testid="online-stress-confirm"]').trigger('click');
      await f.view.get('.basic-load input').setValue('2');
      await f.view.get('[data-testid="online-stress-cancel"]').trigger('click');
      expect(f.view.get<HTMLInputElement>('.basic-load input').element.value).toBe('1');
      expect(f.store.stressConfirmedOrigins).toEqual([]);
      expect(f.view.get<HTMLInputElement>('[data-testid="online-stress-origins"]').element.value).toBe('');
      await f.view.get('[data-testid="online-stress-new"]').trigger('click');
      await f.view.get('[data-testid="online-stress-cancel"]').trigger('click');
      expect(f.view.find('[data-testid="online-stress-run"]').exists()).toBe(false);
      expect(f.store.project!.stressPlans).toHaveLength(1);
    } finally { f.store.setVisible(false); }
  });

  it('presents local cancellation as a status with no IPC exception text', async () => {
    const f = panelFixture({ onlineExecution: async () => {
      throw new Error("Error invoking remote method 'online:execution': Error: local-run-cancelled");
    } });
    try {
      await f.view.get('[data-plan-id="saved"]').trigger('click');
      await f.view.get('[data-testid="online-stress-origins"]').setValue('http://127.0.0.1:8123');
      await f.view.get('[data-testid="online-stress-confirm"]').trigger('click');
      await f.view.get('[data-testid="online-stress-run"]').trigger('click');
      await flushPromises();
      expect(f.view.findAll('[role="status"]').filter(el => el.text() === f.i18n.global.t('runRecords.cancelledLocal'))).toHaveLength(1);
      expect(f.view.text()).not.toContain('local-run-cancelled');
    } finally { f.store.setVisible(false); }
  });

  it('audit repair keeps post-submit edits dirty after the save receipt and saves them on the next submission', async () => {
    let finish!: () => void;
    const gate = new Promise<void>(done => { finish = done; });
    let saves = 0;
    const f = panelFixture({ onlineExecution: async input => {
      if (input.operation !== 'saveProject') throw Error('unexpected-operation');
      if (++saves === 1) await gate;
      return { ...f.store.view!, project: input.project, assets: { ...f.store.view!.assets, version: String(saves + 1) } };
    } });
    try {
      await f.view.get('[data-plan-id="saved"]').trigger('click');
      const name = f.view.get<HTMLInputElement>('[data-testid="online-stress-name"]');
      await name.setValue('Submitted name');
      await f.view.get('[data-testid="online-stress-save"]').trigger('click'); await flushPromises();
      await name.setValue('Later edit'); finish(); await flushPromises();
      expect(name.element.value).toBe('Later edit');
      expect(f.store.project!.stressPlans![0]!.name).toBe('Submitted name');
      expect(f.view.get('.saved-state').text()).toBe(f.i18n.global.t('testing.unsaved'));
      await f.view.get('[data-testid="online-stress-save"]').trigger('click'); await flushPromises();
      expect(f.store.project!.stressPlans![0]!.name).toBe('Later edit');
      expect(f.view.get('.saved-state').text()).toBe(f.i18n.global.t('testAssets.saved'));
    } finally { finish(); f.store.setVisible(false); }
  });
  it.each(['zh-CN','en'] as const)('explains an empty target authorization and never treats the example as an authorized target in %s', async locale => {
    const f=panelFixture({onlineExecution:async()=>[]}); f.i18n.global.locale.value=locale;
    try {
      await f.view.get('[data-plan-id="saved"]').trigger('click');
      const origins=f.view.get<HTMLInputElement>('[data-testid="online-stress-origins"]');
      expect(origins.element.value).toBe('');
      expect.soft(origins.attributes('placeholder')).toBeUndefined();
      await f.view.get('[data-testid="online-stress-confirm"]').trigger('click'); await flushPromises();
      expect(f.view.get('[role="alert"]').text()).toContain(locale==='en'?'Enter the actual HTTP(S) target origins':'实际 HTTP(S) 目标');
      expect(origins.attributes('title')).toContain(locale==='en'?'without paths':'不含路径');
      expect(f.view.get('[data-testid="online-stress-run"]').attributes('disabled')).toBeDefined();
      expect(f.store.stressConfirmedOrigins).toEqual([]);
    } finally { f.store.setVisible(false); }
  });
  it('runs a bound plan in its displayed environment independently of the project environment', async () => {
    const calls: OnlineExecutionInput[]=[];
    const f=panelFixture({onlineExecution:async input=>{calls.push(input); if(input.operation!=='run')throw Error('unexpected-operation'); return {location:{kind:'local'},runId:input.runId,snapshotId:'66',manifestHash:'a'.repeat(64),runtimeCompatibilityId:'compatible',scriptTimeoutMs:3000,output:{kind:'stress-failure',error:'worker-failed',started:false,requests:{started:0,completed:0}}};}});
    const environmentId='00000000-0000-4000-8000-000000000019', otherId='00000000-0000-4000-8000-000000000029';
    f.store.project!.environments=[{id:environmentId,name:'Plan environment',variables:{},baseUrls:{}},{id:otherId,name:'Project environment',variables:{},baseUrls:{}}];
    f.store.project!.stressPlans![0]!.plan.environmentId=environmentId;
    f.store.saved=JSON.stringify(f.store.project); f.store.environmentId=otherId;
    try {
      await f.view.get('[data-plan-id="saved"]').trigger('click');
      await f.view.get('[data-testid="online-stress-origins"]').setValue('http://127.0.0.1:8123');
      await f.view.get('[data-testid="online-stress-confirm"]').trigger('click');
      expect(f.view.get('[data-testid="online-stress-run"]').attributes('disabled')).toBeUndefined();
      expect(f.view.get('[data-testid="online-stress-effective-environment"]').text()).toContain('Plan environment');
      await f.view.get('[data-testid="online-stress-run"]').trigger('click'); await flushPromises();
      expect(calls).toHaveLength(1); expect(calls[0]).toMatchObject({environmentId,target:{kind:'stress',plan:{environmentId}}});
      expect(f.store.environmentId).toBe(otherId);
    } finally { f.store.setVisible(false); }
  });
  it('shows agent script approval only for the selected agent in both execution views', async () => {
    const f = panelFixture({ onlineExecution: async () => [] });
    const global = { plugins: [f.i18n], stubs: { AModal: { template: '<div><slot /></div>' } } };
    const views = [mount(OnlineExecutionPanel, { props: { execution: f.store }, global }), mount(OnlineExecutionDetails, { props: { execution: f.store, open: true }, global })];
    const approval = '[data-testid="agent-script-approval"]';
    for (const view of views) expect(view.find(approval).exists()).toBe(false);
    f.store.agents = { canManageScripts: false, policy: defaultPolicyConfig, agents: [{ id: '7', name: 'Agent', policy: defaultPolicyConfig, configuration: { status: 'applied' }, scriptGrant: { version: '0', scope: 'script-version' } }] } as typeof f.store.agents;
    f.store.location = { kind: 'agent', agentId: '7' };
    await flushPromises();
    for (const view of views) {
      expect(view.get(approval).text()).toContain('ADMIN');
      expect(view.find(approval + ' a').exists()).toBe(false);
    }
    f.store.agents = { ...f.store.agents!, canManageScripts: true };
    await flushPromises();
    for (const view of views) expect(view.get(approval + ' a').attributes('href')).toContain('agentId=7');
    f.store.location = { kind: 'local' };
    await flushPromises();
    for (const view of views) expect(view.find(approval).exists()).toBe(false);
    f.store.setVisible(false);
  });
  // Break caught: dotted cache reason keys fall back to internal codes in the actual jobs table.
  it.each([['cache.input','等待输入缓存容量','Waiting for input cache capacity'],['cache.result','等待报告缓存容量','Waiting for report cache capacity']])('final two fixes renders cache wait %s in both languages and keeps unknown reasons',async(code,zh,en)=>{
    const f=panelFixture({onlineExecution:async()=>[]});f.i18n.global.locale.value='zh-CN';
    const job=(reason:string,id:string)=>OnlineJobSchema.parse({jobId:id,executionId:String(Number(id)+1),agentId:'5',state:'queued',cancelState:'none',executionReleased:false,reportState:'none',capacityWaitReason:reason,task:{protocolVersion:1,jobId:id,executionId:String(Number(id)+1),scope:f.store.context!.scope,submittedByUserId:'7',contractProjectId:f.store.project!.id,snapshotId:'66',manifestHash:'a'.repeat(64),target:{kind:'stress',plan:f.store.project!.stressPlans![0]!.plan},policyVersion:'0',requiredCoreBuildId:'a'.repeat(64),scriptPlanDigest:'c'.repeat(64),executionProfile:'no-script',runtimeCompatibilityId:'compatible',dispatchKind:'dedicated-task',requiredCapabilities:['protocol:http','task:stress','stress:local-workers-v1']}});
    f.store.jobs=[job(code!,'99'),job('business-unknown-wait','101'),job('stress-capacity-exceeded','103')];
    const view=mount(OnlineExecutionPanel,{props:{execution:f.store},global:{plugins:[f.i18n]}});
    try{
      const rows=()=>view.get('[data-testid="online-jobs"]').findAll('tbody tr');
      expect.soft(rows()[0]!.text()).toContain(zh!);expect.soft(rows()[0]!.text()).not.toContain(code!);
      expect(rows()[1]!.text()).toContain('business-unknown-wait');expect(rows()[2]!.text()).toContain('代理压测容量不足');
      f.i18n.global.locale.value='en';await flushPromises();
      expect.soft(rows()[0]!.text()).toContain(en!);expect.soft(rows()[0]!.text()).not.toContain(code!);
      expect(rows()[1]!.text()).toContain('business-unknown-wait');expect(rows()[2]!.text()).toContain('Agent stress capacity exceeded');
      expect(view.find('pre').exists()).toBe(false);
    }finally{f.store.setVisible(false);}
  });
  it('final I3 shows the total node and policy worker intersection without clipping the chosen run',async()=>{
    const f=panelFixture({onlineExecution:async()=>[]});
    const project={...f.store.project!,stressPlans:[{...f.store.project!.stressPlans![0]!,plan:StressPlanSchema.parse({...f.store.project!.stressPlans![0]!.plan,maxVus:4,load:{kind:'constant-vus',vus:2}})}]};
    f.store.project=project;f.store.saved=JSON.stringify(project);f.store.view={...f.store.view!,project};
    const agent=Object.fromEntries(['maxConcurrentStressJobs','maxStressProcesses','maxStressVus','maxStressRequestConcurrency','maxStressRps','maxStressMetricMemoryBytes'].map(key=>[key,defaultAgentConfig[key as keyof typeof defaultAgentConfig]]));
    f.store.agents=ProjectExecutionAgentsSchema.parse({defaultAgentId:'5',canManageScripts:false,policy:defaultPolicyConfig,policyVersion:'3',agents:[{id:'5',name:'Selected agent',acceptingJobs:true,availability:'runtime-missing',lastSeenAt:null,configuration:{configVersion:'4',appliedConfigVersion:'4',pendingFields:[],restartRequiredFields:[],status:'applied'},policy:{...defaultPolicyConfig,maxStressWorkers:4},policyVersion:'3',scriptsAllowed:false,stressConfiguration:{agent:{...agent,maxStressProcesses:3},sources:{'agent.maxStressRps':'default','agent.maxStressRequestConcurrency':'default','policy.maxStressRps':'default','policy.maxStressRequestConcurrency':'default'}},scriptGrant:{version:'0',scope:'script-version',scripts:[]}}]});
    try{f.store.selectLocation({kind:'agent',agentId:'5'});await flushPromises();await f.view.get('[data-plan-id="saved"]').trigger('click');f.store.stressWorkerCount=4;await flushPromises();
      expect(f.view.get('[data-testid="online-stress-workers"]').attributes('max')).toBe('2');expect(f.store.stressWorkerCount).toBe(4);
    }finally{f.store.setVisible(false);}
  });
  it.each([['stress-local-budget-exceeded','本机压测预算不足','Local stress budget exceeded'],['stress-worker-policy-exceeded','压测工作进程数超出策略上限','Stress worker policy exceeded']])('final I5 localizes the known run rejection %s',async(code,zh,en)=>{
    const f=panelFixture({onlineExecution:async input=>{if(input.operation==='run')throw Error(code);return [];}});f.i18n.global.locale.value='zh-CN';
    try{await f.view.get('[data-plan-id="saved"]').trigger('click');await f.view.get('[data-testid="online-stress-origins"]').setValue('http://127.0.0.1:8123');await f.view.get('[data-testid="online-stress-confirm"]').trigger('click');await f.view.get('[data-testid="online-stress-run"]').trigger('click');await flushPromises();
      expect.soft(f.view.get('[role="alert"]').text()).toContain(zh!);f.i18n.global.locale.value='en';await flushPromises();expect.soft(f.view.get('[role="alert"]').text()).toContain(en!);
    }finally{f.store.setVisible(false);}
  });
  // Final I1: a stale outer environment must not be submitted behind a visible base-environment selection.
  it.each([false,true])('keeps project and plan environment selections independent and displays the effective run target (base=%s)',async chooseBase=>{
    const calls: OnlineExecutionInput[]=[];
    const f=panelFixture({onlineExecution:async input=>{calls.push(input);if(input.operation!=='run')throw Error('unexpected-operation');return {location:{kind:'local'},runId:input.runId,snapshotId:'66',manifestHash:'a'.repeat(64),runtimeCompatibilityId:'compatible',scriptTimeoutMs:3000,output:{kind:'stress-failure',error:'worker-failed',started:false,requests:{started:0,completed:0}}};}});
    const environmentId='00000000-0000-4000-8000-000000000019';
    const withEnvironment=structuredClone(f.store.project!.stressPlans![0]!);withEnvironment.id='with-environment';withEnvironment.plan.environmentId=environmentId;
    f.store.project={...f.store.project!,stressPlans:[...f.store.project!.stressPlans!,withEnvironment]};f.store.saved=JSON.stringify(f.store.project);f.store.view={...f.store.view!,project:f.store.project};await flushPromises();
    try {
      await f.view.get('[data-plan-id="with-environment"]').trigger('click');
      expect(f.store.environmentId).toBeUndefined();
      f.store.environmentId = chooseBase ? undefined : environmentId;
      await f.view.get('[data-plan-id="saved"]').trigger('click');
      if(chooseBase)await f.view.get('[data-testid="online-stress-environment"]').setValue('');
      expect((f.view.get('[data-testid="online-stress-environment"]').element as HTMLSelectElement).value).toBe('');
      const name = f.store.project!.environments.find(row => row.id === environmentId)?.name ?? environmentId;
      expect((f.view.get('[data-testid="online-stress-environment"]').element as HTMLSelectElement).selectedOptions[0]!.textContent).toContain(chooseBase ? f.i18n.global.t('onlineExecution.baseEnvironment') : name);
      await f.view.get('[data-testid="online-stress-origins"]').setValue('http://127.0.0.1:8123');
      await f.view.get('[data-testid="online-stress-confirm"]').trigger('click');
      await f.view.get('[data-testid="online-stress-run"]').trigger('click');await flushPromises();
      const submitted=calls.filter((input):input is Extract<OnlineExecutionInput,{operation:'run'}>=>input.operation==='run');
      expect(submitted).toHaveLength(1);expect(submitted[0]!.environmentId).toBe(chooseBase?undefined:environmentId);
      expect(submitted[0]!.target).toMatchObject({kind:'stress',plan:{target:{kind:'workflow'}}});
      if(submitted[0]!.target.kind!=='stress')throw Error('stress target required');
      expect(submitted[0]!.target.plan.environmentId).toBeUndefined();
    }finally{f.store.setVisible(false);}
  });
  it("A06 explains unsupported output and missing report identity only when a report exists",async()=>{
    const f=panelFixture({onlineExecution:async()=>[]});
    f.i18n.global.locale.value='zh-CN';
    const prepareReportAnalysis=vi.fn();
    const view=mount(OnlineExecutionPanel,{props:{execution:f.store,ai:{prepareReportAnalysis} as never},global:{plugins:[f.i18n]}});
    const button='[data-testid="ai-analyze-report"]',hint='[data-testid="ai-report-unavailable"]';
    try{
      expect(view.find(button).exists()).toBe(false);
      expect(view.find(hint).exists()).toBe(false);
      f.store.report={executionId:'100',verdict:'passed',executionFact:'started',reasonCode:'result-capacity-exceeded'};
      await flushPromises();
      expect(view.get(button).attributes("disabled")).toBeDefined();
      expect(view.get(hint).text()).toBe(f.i18n.global.t("ai.errors.ai-online-report-unavailable"));
      f.store.report={executionId:'100',verdict:'passed',executionFact:'started',output:{kind:'stress',result:stressV2Report()}};
      await flushPromises();
      expect(view.get(button).attributes("disabled")).toBeDefined();
      expect(view.get(hint).text()).toBe(f.i18n.global.t("ai.errors.ai-report-unattributable"));
      f.store.report={executionId:'100',verdict:'failed',output:{kind:'workflow',result:{
        workflowId:'wf',workflowName:'No report',status:'enabled',startedAt:'2035-01-02T03:04:05.678Z',
        finishedAt:'2035-01-02T03:04:06.789Z',total:1,passed:0,failed:1,skipped:0,warnings:[],nodeResults:[],
      }}};
      await flushPromises();
      expect(view.get(button).attributes("disabled")).toBeDefined();
      expect(view.get(hint).text()).toBe(f.i18n.global.t("ai.errors.ai-online-report-unavailable"));
      f.store.report=null;
      f.store.localResult=OnlineLocalResultSchema.parse({location:{kind:'local'},runId:'10000000-0000-4000-8000-000000000001',snapshotId:'66',manifestHash:'a'.repeat(64),runtimeCompatibilityId:'compatible',scriptTimeoutMs:3000,output:{kind:'stress-failure',started:false,error:'worker-failed',requests:{started:0,completed:0}}});
      await flushPromises();
      expect(view.get(button).attributes("disabled")).toBeDefined();
      expect(view.get(hint).text()).toBe(f.i18n.global.t("ai.errors.ai-online-report-unavailable"));
      await view.get(button).trigger("click");
      expect(prepareReportAnalysis).not.toHaveBeenCalled();
    } finally {view.unmount();f.store.setVisible(false);}
  });
  it("A14 passes a comparable pinned report to online analysis and expires it on unpin",async()=>{
    const f=panelFixture({onlineExecution:async()=>[]}); f.i18n.global.locale.value="zh-CN";
    const base=stressV2Report(), candidate=stressV2Report();
    candidate.runId="10000000-0000-4000-8000-000000000002";
    for(const report of [base,candidate]){
      report.environmentFingerprint='f'.repeat(64);
      report.plan.scenarios=[{name:"checkout",weight:60,target:report.target},
        {name:"browse",weight:40,target:{kind:"workflow",workflowId:"browse"}}];
      report.scenarios=[{name:"checkout",started:1,passed:1,failed:0,aborted:0,latency:report.latency},
        {name:"browse",started:0,passed:0,failed:0,aborted:0,latency:{availability:"unavailable",reason:"no-data"}}];
      StressReportV2Schema.parse(report);
    }
    const localStress={workerCount:1,processBudget:1,runtime:{coreBuildId:'a'.repeat(64),scriptApiId:'b'.repeat(64),nodeVersion:'22.19.0',v8Version:'12.4',runtimeCompatibilityId:'compatible'}};
    function select(report:ReturnType<typeof stressV2Report>){
      f.store.localResult=OnlineLocalResultSchema.parse(JSON.parse(JSON.stringify({location:{kind:"local"},runId:report.runId,snapshotId:"66",manifestHash:"a".repeat(64),runtimeCompatibilityId:"compatible",scriptTimeoutMs:3000,localStress,output:{kind:"stress",result:report}})));
      f.store.resultSelection={kind:"local",runId:report.runId};
    }
    const prepareReportAnalysis=vi.fn();
    select(base);
    const view=mount(OnlineExecutionPanel,{attachTo:document.body,props:{execution:f.store,ai:{prepareReportAnalysis} as never},global:{plugins:[f.i18n]}});
    try{
      await view.get('[data-testid="online-stress-baseline-pin"]').trigger("click");
      expect(view.find('[data-testid="stress-baseline-pinned"]').exists()).toBe(true);
      expect(view.find('[data-testid="online-stress-comparison"] table').exists()).toBe(false);
      await view.get('[data-testid="ai-analyze-report"]').trigger("click");
      expect(prepareReportAnalysis.mock.calls[0]![0].baseline).toBeUndefined();
      prepareReportAnalysis.mockClear();
      select(candidate); await flushPromises();
      for (const report of [base, candidate]) expect(view.get('[data-testid="stress-comparison-sources"]').text()).toContain(report.runId);
      select(base); await flushPromises();
      expect(view.find('[data-testid="stress-baseline-pinned"]').exists()).toBe(true);
      select(candidate); await flushPromises();
      await view.get('[data-testid="ai-analyze-report"]').trigger("click");
      const input=prepareReportAnalysis.mock.calls[0]![0];
      expect(structuredClone(input.baseline)).toEqual({kind:"online",runId:base.runId,location:{kind:"local"}});
      expect(input.report.runId).toBe(candidate.runId);
      expect(input.isCurrent()).toBe(true);
      for(const [kind,value,anchor] of [
        ["stress-plan",candidate.plan,"scenario"],["stress-phases",candidate.phases,"phase"],["stress-timeline",candidate.timeline,"bucket"]
      ]){
        const evidence={kind,value,state:"collected",id:"e",purpose:"report-analysis"};
        expect(input.canLocateEvidence(evidence,[evidence],0),String(kind)).toBe(true);
        input.locateEvidence(evidence,[evidence],0);
        expect(document.activeElement?.getAttribute("data-ai-"+anchor),String(kind)).toBe("0");
        expect(input.canLocateEvidence(evidence,[evidence],1),String(kind)).toBe(anchor==="scenario");
        expect(input.canLocateEvidence(evidence,[evidence],2),String(kind)).toBe(false);
      }
      await view.get('[data-testid="online-stress-comparison"] button').trigger("click");
      expect(input.isCurrent()).toBe(false);
    } finally {view.unmount();f.store.setVisible(false);}
  });
  it("A14 releases the native modal during analysis and restores the selected interval and return action",async()=>{
    const f=panelFixture({onlineExecution:async()=>[]}),report=stressV2Report();
    type Analysis = { nativeReportOwner:string; isCurrent: () => boolean; locateEvidence:(fact:unknown,all:unknown[],index:number)=>void };
    const ai=reactive({drawerOpen:false,businessPurpose:"report-analysis",businessResult:{purpose:"report-analysis"},
      reportReturnHost:"native",nativeReportOwner:"",configDialogOpen:false,canReturnAnalysis:vi.fn(()=>true),
      prepareReportAnalysis:vi.fn((input:Analysis):void=>{ai.nativeReportOwner=input.nativeReportOwner;ai.drawerOpen=true;}),returnToAnalysis:vi.fn(():void=>{ai.drawerOpen=true;})});
    f.store.localResult=OnlineLocalResultSchema.parse(JSON.parse(JSON.stringify({location:{kind:"local"},runId:report.runId,snapshotId:"66",
      manifestHash:"a".repeat(64),runtimeCompatibilityId:"compatible",scriptTimeoutMs:3000,output:{kind:"stress",result:report}})));
    f.store.resultSelection={kind:"local",runId:report.runId};
    const view=mount(OnlineExecutionPanel,{attachTo:document.body,props:{execution:f.store,ai:ai as never,reportOnly:true},global:{plugins:[f.i18n]}});
    try{
      await view.get('[data-testid="record-open-report"]').trigger("click");
      expect(view.find("dialog[open]").exists()).toBe(true);
      await view.get('[data-testid="ai-analyze-report"]').trigger("click");
      expect(view.find("dialog[open]").exists()).toBe(false);
      const input=ai.prepareReportAnalysis.mock.calls[0]![0];
      ai.drawerOpen=false;ai.configDialogOpen=true;await flushPromises();
      expect(view.find("dialog[open]").exists()).toBe(false);
      expect(view.find('[data-testid="ai-return-analysis"]').exists()).toBe(false);
      ai.configDialogOpen=false;ai.drawerOpen=true;await flushPromises();
      const evidence={kind:"stress-timeline",value:report.timeline,id:"t",state:"collected",purpose:"report-analysis"};
      input.locateEvidence(evidence,[evidence],0);await flushPromises();
      expect(view.find("dialog[open]").exists()).toBe(true);
      expect(document.activeElement?.getAttribute("data-ai-bucket")).toBe("0");
      ai.nativeReportOwner="another-report";await flushPromises();
      expect(view.find('[data-testid="ai-return-analysis"]').exists()).toBe(false);
      ai.nativeReportOwner=input.nativeReportOwner;await flushPromises();
      await view.get('dialog[open] [data-testid="ai-return-analysis"]').trigger("click");
      expect(ai.returnToAnalysis).toHaveBeenCalledOnce();
      expect(input.isCurrent()).toBe(true);
      await view.setProps({reportVisible:false});
      expect(input.isCurrent()).toBe(false);
      await view.setProps({reportVisible:true});
      expect(input.isCurrent()).toBe(false);
      expect(view.find("dialog[open]").exists()).toBe(false);
    }finally{view.unmount();f.store.setVisible(false);}
  });
  // I1: rendering only execution-level reasons must lose the Core-only mismatch/notices.
  it('T7 R1 shows Core-only reasons and baseline integrity after a real pin with identical execution metadata',async()=>{
    const f=panelFixture({onlineExecution:async()=>[]});f.i18n.global.locale.value='zh-CN';
    const base=stressV2Report();base.environmentFingerprint='f'.repeat(64);base.definitionRevision='baseline-revision';base.completeness.metrics={complete:false,reasons:['worker-missing']};base.verdict={status:'incomplete',passed:false,violations:[]};StressReportV2Schema.parse(base);
    const candidate=stressV2Report();candidate.runId='10000000-0000-4000-8000-000000000002';candidate.definitionRevision='candidate-revision';candidate.target={kind:'workflow',workflowId:'candidate-workflow'};candidate.plan.target=candidate.target;candidate.environmentId='00000000-0000-4000-8000-000000000019';candidate.plan.environmentId=candidate.environmentId;StressReportV2Schema.parse(candidate);
    const localStress={workerCount:1,processBudget:1,runtime:{coreBuildId:'a'.repeat(64),scriptApiId:'b'.repeat(64),nodeVersion:'22.19.0',v8Version:'12.4',runtimeCompatibilityId:'compatible'}};
    const result=(report:ReturnType<typeof stressV2Report>)=>OnlineLocalResultSchema.parse(JSON.parse(JSON.stringify({location:{kind:'local'},runId:report.runId,snapshotId:'66',manifestHash:'a'.repeat(64),runtimeCompatibilityId:'compatible',scriptTimeoutMs:3000,localStress,output:{kind:'stress',result:report}})));
    f.store.localResult=result(base);f.store.resultSelection={kind:'local',runId:base.runId};
    const view=mount(OnlineExecutionPanel,{props:{execution:f.store},global:{plugins:[f.i18n]}});
    try {
      const fingerprint = view.get('[data-testid="stress-environment-fingerprint"]');
      expect(fingerprint.get('summary').text()).toContain('环境定义指纹 · ffffffff…ffff');
      expect(fingerprint.attributes('open')).toBeUndefined();
      expect(fingerprint.get('code').text()).toBe(base.environmentFingerprint);
      await view.get('[data-testid="online-stress-baseline-pin"]').trigger('click');
      f.store.localResult=result(candidate);f.store.resultSelection={kind:'local',runId:candidate.runId,environmentId:candidate.environmentId!};await flushPromises();
      expect(view.text()).toContain('环境定义指纹 · 未采集');
      const comparison=view.get('[data-testid="online-stress-comparison"]');
      for(const reason of ['执行目标不同','环境不同','定义版本已变化','包含不完整运行'])expect.soft(comparison.text()).toContain(reason);
      expect(comparison.text().split('未比较环境定义；相同 ID 不证明定义一致。')).toHaveLength(2);
      const rps=comparison.findAll('tbody tr').find(row=>row.get('th').text()==='请求吞吐率')!;
      expect(rps.findAll('td').map(cell=>cell.text())).toEqual(['1.00 请求/秒','1.00 请求/秒','0.00 请求/秒','0.00%']);
      const dropped=comparison.findAll('tbody tr').find(row=>row.get('th').text()==='丢弃迭代槽')!;expect(dropped.findAll('td').at(-1)!.text()).toBe('不可计算');
      f.i18n.global.locale.value='en';await flushPromises();for(const reason of ['Different target','Different environment','Definition revision changed','Includes an incomplete run'])expect.soft(comparison.text()).toContain(reason);
    }finally{f.store.setVisible(false);}
  });
  it.each([true,false])('T7 explains the selected queued stress capacity with recorded metadata=%s without inventing a Core report',async recorded=>{
    const f=panelFixture({onlineExecution:async()=>[]});f.i18n.global.locale.value='zh-CN';
    const runtime={coreBuildId:'a'.repeat(64),scriptApiId:'b'.repeat(64),nodeVersion:'22.19.0',v8Version:'12.4',runtimeCompatibilityId:'compatible'},reservation={jobs:1,processes:1,vus:1,requestConcurrency:1,maxRps:12.5,metricMemoryBytes:67108864};
    const job=FullOnlineJobSchema.parse({jobId:'99',executionId:'100',agentId:'5',state:'queued',cancelState:'none',executionReleased:false,reportState:'none',capacityWaitReason:'stress.maxRps',stressMetadata:{location:{kind:'agent',agentId:'5'},executor:{id:'5',name:'Actual selected agent'},workerCount:1,processes:1,resources:{requested:reservation,effective:reservation},runtime,status:{preparation:'pending',execution:'pending',upload:'pending'},contentionHints:[]},task:{protocolVersion:1,jobId:'99',executionId:'100',scope:f.store.context!.scope,submittedByUserId:'7',contractProjectId:f.store.project!.id,snapshotId:'66',manifestHash:'a'.repeat(64),target:{kind:'stress',plan:f.store.project!.stressPlans![0]!.plan},policyVersion:'0',requiredCoreBuildId:'a'.repeat(64),scriptPlanDigest:'c'.repeat(64),executionProfile:'no-script',runtimeCompatibilityId:'compatible',dispatchKind:'dedicated-task',requiredCapabilities:['protocol:http','task:stress','stress:local-workers-v1']}});
    job.capacityWait={dimension:'maxRps',used:12.5,requested:12.5,limit:20,draining:false};
    if(!recorded)delete job.stressMetadata;OnlineJobSchema.parse(job);
    f.store.jobs=[job];await f.store.inspect(job);const view=mount(OnlineExecutionPanel,{props:{execution:f.store},global:{plugins:[f.i18n]}});
    expect.soft(view.text()).toContain('等待压测请求速率容量');
    expect.soft(view.text()).toContain('已占 12.5 请求/秒');expect.soft(view.text()).toContain('本次需求 12.5 请求/秒');expect.soft(view.text()).toContain('总额 20 请求/秒');
    if(recorded){expect.soft(view.text()).toContain('执行进程预算: 1');expect.soft(view.text()).toContain('上传: 等待中');}
    else {expect.soft(view.text()).toContain('执行元数据未采集');expect.soft(view.find('[data-testid="stress-execution-summary"]').exists()).toBe(false);expect.soft(view.findAll('.summary > div').find(row=>row.text().includes('实际运行兼容档位'))!.text()).toContain('未采集');}
    expect(view.find('[data-testid="stress-report"]').exists()).toBe(false);f.store.setVisible(false);
  });
  it.each([true,false])('T7 keeps local started=%s separate from zero formal requests in a stress failure',async started=>{
    const f=panelFixture({onlineExecution:async()=>[]});f.i18n.global.locale.value='en';
    f.store.localResult=OnlineLocalResultSchema.parse({location:{kind:'local'},runId:'10000000-0000-4000-8000-000000000001',snapshotId:'66',manifestHash:'a'.repeat(64),runtimeCompatibilityId:'compatible',scriptTimeoutMs:3000,output:{kind:'stress-failure',started,error:'worker-failed',requests:{started:0,completed:0}}});
    const view = mount(OnlineExecutionPanel, { attachTo: document.body, props: { execution: f.store, reportOnly: true }, global: { plugins: [f.i18n] } });
    try {
      const expectedFact = started ? 'Started' : 'Confirmed not started';
      const facts = view.get('[data-testid="selected-execution-facts"]');
      const requestFact = facts.findAll('div').find(row => row.get('dt').text() === 'Request execution');
      expect(requestFact?.get('dt').isVisible()).toBe(true);
      expect(requestFact?.get('dd').isVisible()).toBe(true);
      expect(requestFact?.get('dd').text()).toBe(expectedFact);
      const report = view.get('[data-testid="online-execution-report"]');
      const counts = report.get('[role="alert"]');
      expect(counts.isVisible()).toBe(false);
      const openReport = report.get('[data-testid="record-open-report"]');
      expect(openReport.isVisible()).toBe(true);
      await openReport.trigger('click');
      expect(counts.isVisible()).toBe(true);
      expect(counts.text()).toContain('Observed requests: 0 started, 0 completed, — HTTP exchanges');
      const paragraphs = report.findAll('p').filter(p => p.isVisible()).map(p => p.text());
      expect(paragraphs).toContain(`Logical verdict: Failed · Target request fact: ${expectedFact}`);
      expect(paragraphs).toContainEqual(expect.stringContaining('Some data was not retained'));
      expect(paragraphs).toContainEqual(expect.stringContaining('Lifecycle is separate; zero formal requests does not imply no lifecycle HTTP.'));
    } finally { f.store.setVisible(false); }
  });
  it.each([['result-capacity-exceeded','结果超出归档预算，完整输出不可用。'],['result-persistence-failed','结果持久化失败，完整输出不可用。']])('T7 explains an unavailable stress fault report %s while retaining a known business pass',async(reasonCode,reasonText)=>{
    const f=panelFixture({onlineExecution:async input=>input.operation==='report'?{executionId:'100',verdict:'passed',executionFact:'started',reasonCode}:[]});f.i18n.global.locale.value='zh-CN';
    const job=OnlineJobSchema.parse({jobId:'99',executionId:'100',agentId:'5',state:'ended',cancelState:'none',executionReleased:true,reportState:'archived',reportKind:'stress-fault',task:{protocolVersion:1,jobId:'99',executionId:'100',scope:f.store.context!.scope,submittedByUserId:'7',contractProjectId:f.store.project!.id,snapshotId:'66',manifestHash:'a'.repeat(64),target:{kind:'stress',plan:f.store.project!.stressPlans![0]!.plan},policyVersion:'0',requiredCoreBuildId:'a'.repeat(64),scriptPlanDigest:'c'.repeat(64),executionProfile:'no-script',runtimeCompatibilityId:'compatible',dispatchKind:'dedicated-task',requiredCapabilities:['protocol:http','task:stress','stress:local-workers-v1']}});
    f.store.jobs=[job];await f.store.inspect(job);
    const view=mount(OnlineExecutionPanel,{props:{execution:f.store},global:{plugins:[f.i18n]}});
    expect.soft(view.text()).toContain('逻辑结论: 通过');expect.soft(view.text()).toContain('报告不可用，无法比较');expect.soft(view.text()).toContain(reasonText);
    expect.soft(view.text()).not.toContain('不能视为通过');
    expect(view.find('textarea').exists()).toBe(false);
    f.store.setVisible(false);
  });
  it('T7 exports the displayed safe report with typed execution facts and formats numeric Core times',async()=>{
    const f=panelFixture({onlineExecution:async()=>[]});f.i18n.global.locale.value='en';
    const core=stressV2Report(),runtime={coreBuildId:'a'.repeat(64),scriptApiId:'b'.repeat(64),nodeVersion:'22.19.0',v8Version:'12.4',runtimeCompatibilityId:'compatible'};
    f.store.localResult=OnlineLocalResultSchema.parse(JSON.parse(JSON.stringify({location:{kind:'local'},runId:core.runId,snapshotId:'66',manifestHash:'a'.repeat(64),runtimeCompatibilityId:'compatible',scriptTimeoutMs:3000,localStress:{workerCount:1,processBudget:1,runtime},output:{kind:'stress',result:core}})));
    const view = mount(OnlineExecutionPanel, { attachTo: document.body, props: { execution: f.store, reportOnly: true }, global: { plugins: [f.i18n] } });
    const report = view.get('[data-testid="online-execution-report"]');
    const openReport = report.get('[data-testid="record-open-report"]');
    expect(openReport.isVisible()).toBe(true);
    await openReport.trigger('click');
    const times = report.findAll('[data-testid="stress-report"] time').filter(time => time.isVisible());
    expect(times.map(time => [time.attributes('title'), time.text()])).toEqual([
      ['0', 'Start time: 01/01/1970, 00:00:00.000 UTC'],
      ['1000', 'End time: 01/01/1970, 00:00:01.000 UTC'],
    ]);
    const saved=Object.getOwnPropertyDescriptor(URL,'createObjectURL'),revoke=Object.getOwnPropertyDescriptor(URL,'revokeObjectURL'),click=HTMLAnchorElement.prototype.click;
    let exported:Blob|undefined;Object.defineProperty(URL,'createObjectURL',{configurable:true,value:(value:Blob)=>{exported=value;return 'blob:stress';}});Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:()=>{}});HTMLAnchorElement.prototype.click=()=>{};
    try {
      const download = report.get('[data-testid="online-stress-export"]');
      expect(download.isVisible()).toBe(true);
      await download.trigger('click');
      expect(exported).toBeInstanceOf(Blob);
      const html = await new Promise<string>(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.readAsText(exported!);
      });
      const doc = new DOMParser().parseFromString(html, 'text/html');
      doc.querySelector('script')?.remove();
      const page = doc.documentElement;
      view.element.appendChild(page);
      const rows = [...page.querySelectorAll<HTMLTableRowElement>('[data-section="execution"] tr')];
      const budget = rows.find(row => row.cells[0]?.textContent === '执行进程预算');
      expect(budget?.cells[1]?.textContent).toBe('1 执行进程');
      for (const cell of budget!.cells) {
        expect(new DOMWrapper(cell).isVisible()).toBe(true);
        expect(new DOMWrapper(cell).get('span').isVisible()).toBe(true);
      }
      const raw = page.querySelector('details.raw-data');
      expect(raw?.hasAttribute('open')).toBe(false);
      expect(JSON.parse(raw!.querySelector('pre')!.textContent!)).toMatchObject({
        report: { runId: core.runId }, presentation: { execution: { location: 'local', workerCount: 1, processBudget: 1, runtime } },
      });
    } finally {
      if(saved)Object.defineProperty(URL,'createObjectURL',saved);else Reflect.deleteProperty(URL,'createObjectURL');
      if(revoke)Object.defineProperty(URL,'revokeObjectURL',revoke);else Reflect.deleteProperty(URL,'revokeObjectURL');
      HTMLAnchorElement.prototype.click=click;f.store.setVisible(false);
    }
  });
  it('T7 shows current admission bounds and their real sources separately from recorded runs',async()=>{
    const f=panelFixture({onlineExecution:async()=>[]});f.i18n.global.locale.value='zh-CN';
    const agent=Object.fromEntries(['maxConcurrentStressJobs','maxStressProcesses','maxStressVus','maxStressRequestConcurrency','maxStressRps','maxStressMetricMemoryBytes'].map(key=>[key,defaultAgentConfig[key as keyof typeof defaultAgentConfig]]));
    f.store.agents=ProjectExecutionAgentsSchema.parse({defaultAgentId:'5',canManageScripts:false,policy:defaultPolicyConfig,policyVersion:'3',agents:[{id:'5',name:'Selected agent',acceptingJobs:true,availability:'runtime-missing',lastSeenAt:null,configuration:{configVersion:'4',appliedConfigVersion:'3',pendingFields:['maxStressRps'],restartRequiredFields:[],status:'pending'},policy:defaultPolicyConfig,policyVersion:'3',scriptsAllowed:false,stressConfiguration:{agent:{...agent,maxStressRps:12.5},sources:{'agent.maxStressRps':'agent','agent.maxStressRequestConcurrency':'default','policy.maxStressRps':'workspace','policy.maxStressRequestConcurrency':'project'}},scriptGrant:{version:'0',scope:'script-version',scripts:[]}}]});
    f.store.selectLocation({kind:'agent',agentId:'5'});await flushPromises();
    await f.view.get('[data-plan-id="saved"]').trigger('click');
    await f.view.get('[data-testid="online-stress-admission"] summary').trigger('click');
    expect.soft(f.view.text()).toContain('当前准入上界');expect.soft(f.view.text()).toContain('12.5 请求/秒');
    expect.soft(f.view.text()).toContain('节点配置');expect.soft(f.view.text()).toContain('工作区');expect.soft(f.view.text()).toContain('项目');
    expect.soft(f.view.text()).toContain('保存版本 4');expect.soft(f.view.text()).toContain('已应用版本 3');
    f.store.setVisible(false);
  });
  it('T7 pins a real local baseline, explains agent location differences and preserves fault semantics',async()=>{
    const f=panelFixture({onlineExecution:async()=>[]});f.i18n.global.locale.value='zh-CN';
    const core=stressV2Report(),runtime={coreBuildId:'a'.repeat(64),scriptApiId:'b'.repeat(64),nodeVersion:'22.19.0',v8Version:'12.4',runtimeCompatibilityId:'compatible'};
    core.plan.maxRps=1000;core.load.effectiveMaxRps=1000;core.environmentFingerprint='f'.repeat(64);
    f.store.localResult=OnlineLocalResultSchema.parse(JSON.parse(JSON.stringify({location:{kind:'local'},runId:core.runId,snapshotId:'66',manifestHash:'a'.repeat(64),runtimeCompatibilityId:'compatible',scriptTimeoutMs:3000,localStress:{workerCount:1,processBudget:1,runtime},output:{kind:'stress',result:core}})));
    const prepareReportAnalysis=vi.fn();
    const view=mount(OnlineExecutionPanel,{props:{execution:f.store,ai:{prepareReportAnalysis} as never},global:{plugins:[f.i18n]}});
    expect.soft(view.text()).toContain('执行进程预算: 1');
    const localBaseline = f.store.localResult;
    const pin=view.find('[data-testid="online-stress-baseline-pin"]');expect(pin.exists()).toBe(true);await pin.trigger('click');
    expect(view.find('[data-testid="stress-baseline-pinned"]').exists()).toBe(true);
    expect(view.find('[data-testid="online-stress-comparison"] table').exists()).toBe(false);
    const reservation={jobs:1,processes:1,vus:1,requestConcurrency:1,maxRps:1000,metricMemoryBytes:67108864};
    const job=OnlineJobSchema.parse({jobId:'99',executionId:'100',agentId:'5',state:'ended',cancelState:'none',executionReleased:true,reportState:'archived',reportKind:'stress',stressMetadata:{location:{kind:'agent',agentId:'5'},executor:{id:'5',name:'Actual selected agent'},workerCount:1,processes:1,resources:{requested:reservation,effective:reservation},runtime,status:{preparation:'ready',execution:'finished',upload:'complete'},contentionHints:[]},task:{protocolVersion:1,jobId:'99',executionId:'100',scope:f.store.context!.scope,submittedByUserId:'7',contractProjectId:f.store.project!.id,snapshotId:'66',manifestHash:'a'.repeat(64),target:{kind:'stress',plan:f.store.project!.stressPlans![0]!.plan},policyVersion:'0',requiredCoreBuildId:'a'.repeat(64),scriptPlanDigest:'c'.repeat(64),executionProfile:'no-script',runtimeCompatibilityId:'compatible',dispatchKind:'dedicated-task',requiredCapabilities:['protocol:http','task:stress','stress:local-workers-v1']}});
    f.store.jobs=[job];f.store.resultSelection={kind:'agent',job};f.store.report={executionId:'100',verdict:'passed',executionFact:'started',output:{kind:'stress',result:core}};await flushPromises();
    expect(view.get('[data-testid="online-selected-run"] dd[title="5"]').text()).toContain('Actual selected agent');
    expect.soft(view.text()).toContain('执行位置不同');expect.soft(view.text()).toContain('不可直接比较');expect.soft(view.text()).toContain('请求吞吐率');
    // A conflicting origin is not proof of another measurement with the same Core run ID.
    expect(view.find('[data-testid="stress-baseline-pinned"]').exists()).toBe(false);
    expect(view.find('[data-testid="online-stress-comparison"] table').exists()).toBe(false);
    await view.get('[data-testid="ai-analyze-report"]').trigger("click");
    expect(prepareReportAnalysis.mock.calls[0]![0].baseline).toBeUndefined();
    await view.get('[data-testid="online-stress-baseline-pin"]').trigger('click');
    expect(view.find('[data-testid="online-stress-comparison"]').exists()).toBe(true);
    expect(view.find('[data-testid="stress-baseline-pinned"]').exists()).toBe(true);
    expect(view.find('[data-testid="online-stress-comparison"] table').exists()).toBe(false);
    const next=OnlineJobSchema.parse({...job,jobId:"101",executionId:"102",task:{...("task" in job?job.task:{}),jobId:"101",executionId:"102"}});
    f.store.jobs=[job,next];f.store.resultSelection={kind:'agent',job:next};
    f.store.report={executionId:'102',verdict:'passed',executionFact:'started',output:{kind:'stress',result:{...core,runId:"10000000-0000-4000-8000-000000000002"}}};await flushPromises();
    await view.get('[data-testid="ai-analyze-report"]').trigger("click");
    const request=prepareReportAnalysis.mock.calls[1]![0];
    expect(request.baseline).toEqual({kind:"online",runId:"99",location:{kind:"agent",agentId:"5"}});
    expect(request.report).toEqual({kind:"online",runId:"101",location:{kind:"agent",agentId:"5"}});
    f.store.resultSelection={kind:'agent',job};
    expect(request.isCurrent()).toBe(false);

    f.store.report={executionId:'100',verdict:'passed',executionFact:'started',reasonCode:'result-capacity-exceeded'};await flushPromises();
    expect.soft(view.text()).toContain('报告不可用，无法比较');expect.soft(view.text()).toContain('结果超出归档预算，完整输出不可用。');
    expect(view.find('textarea').exists()).toBe(false);
    await f.store.inspect(OnlineJobSchema.parse({jobId:'99',executionId:'100',agentId:'5',scope:f.store.context!.scope,state:'running',cancelState:'none',executionReleased:false,canCancel:false,view:'active-status'}));
    await flushPromises();
    expect(f.store.historyRestriction).toEqual({job:{agentId:'5',jobId:'99',executionId:'100'}});
    f.store.resultSelection={kind:'local',runId:core.runId};
    f.store.localResult=localBaseline;
    await flushPromises();expect(view.find('[data-testid="online-stress-comparison"]').exists()).toBe(false);
    f.store.setVisible(false);
    f.store.activate({...f.store.context!,ownerId:'8'});await flushPromises();expect(view.find('[data-testid="online-stress-comparison"]').exists()).toBe(false);
  });
  // A visible edit must revoke A; a disabled form may not silently submit cached A.
  it.each(['http://127.0.0.1:9123', 'not-an-origin'])('revokes consent when the current origin text changes to %s', async origins => {
    const calls: OnlineExecutionInput[] = [];
    const f = panelFixture({ onlineExecution: async input => {
      calls.push(input); if (input.operation !== 'run' || input.target.kind !== 'stress') throw new Error('unexpected-operation');
      const report = stressV2Report(); report.plan = input.target.plan; report.target = input.target.plan.target; report.projectId = f.store.project!.id;
      return OnlineLocalResultSchema.parse(JSON.parse(JSON.stringify({ location: { kind: 'local' }, runId: input.runId, snapshotId: '66', manifestHash: 'a'.repeat(64), runtimeCompatibilityId: 'recorded-local-runtime', scriptTimeoutMs: 3000, output: { kind: 'stress', result: report } })));
    } });
    try {
      await f.view.get('[data-plan-id="saved"]').trigger('click');
      await f.view.get('[data-testid="online-stress-origins"]').setValue('http://127.0.0.1:8123');
      await f.view.get('[data-testid="online-stress-confirm"]').trigger('click');
      expect(f.view.get('[data-testid="online-stress-run"]').attributes('disabled')).toBeUndefined();
      await f.view.get('[data-testid="online-stress-origins"]').setValue(origins);
      expect.soft(f.view.get('[data-testid="online-stress-run"]').attributes('disabled')).toBeDefined();
      await f.view.get('[data-testid="online-stress-run"]').trigger('click'); await flushPromises();
      expect(calls.filter(call => call.operation === 'run')).toEqual([]);
      await f.view.get('[data-testid="online-stress-origins"]').setValue('http://127.0.0.1:9123');
      await f.view.get('[data-testid="online-stress-confirm"]').trigger('click');
      expect(f.view.get('[data-testid="online-stress-run"]').attributes('disabled')).toBeUndefined();
      await f.view.get('[data-testid="online-stress-run"]').trigger('click'); await flushPromises();
      expect(calls.filter(call => call.operation === 'run')).toMatchObject([{ runConfig: { stress: { workerCount: 1, confirmedTargetOrigins: ['http://127.0.0.1:9123'] } } }]);
    } finally { f.store.setVisible(false); }
  });
  it('stops only the linked agent trial even after a newer run of the same plan or opening an identical plan', async () => {
    const calls: OnlineExecutionInput[] = [];
    const f = panelFixture({ onlineExecution: async input => {
      calls.push(input);
      if (input.operation === 'run' || input.operation === 'cancel') {
        const jobId = input.operation === 'run' ? (input.runConfig.stress?.trial ? '701' : '703') : input.runId;
        return { view:'active-status', scope:input.context.scope, jobId,executionId:String(Number(jobId)+1),agentId:'5',
          state:'running',executionReleased:false,canCancel:true,cancelState:input.operation==='cancel'?'requested':'none' };
      }
      return [];
    } });
    const source = f.store.project!.stressPlans![0]!;
    f.store.project = {...f.store.project!,stressPlans:[source,{...source,id:'other',name:source.name}]};
    f.store.saved = JSON.stringify(f.store.project);
    const configuration={configVersion:'1',appliedConfigVersion:'1',pendingFields:[],restartRequiredFields:[],status:'applied'};
    const agent=Object.fromEntries(['maxConcurrentStressJobs','maxStressProcesses','maxStressVus','maxStressRequestConcurrency','maxStressRps','maxStressMetricMemoryBytes'].map(key=>[key,defaultAgentConfig[key as keyof typeof defaultAgentConfig]]));
    f.store.agents=ProjectExecutionAgentsSchema.parse({defaultAgentId:'5',canManageScripts:false,policy:defaultPolicyConfig,policyVersion:'1',agents:[{
      id:'5',name:'Agent 5',acceptingJobs:true,availability:'available',lastSeenAt:null,configuration,policy:defaultPolicyConfig,policyVersion:'1',scriptsAllowed:false,
      runtime:{protocolVersion:1,sessionId:'test',coreBuildId:'a'.repeat(64),scriptApiId:'b'.repeat(64),nodeVersion:'22.19.0',v8Version:'12.4',runtimeCompatibilityId:'recorded',capabilities:['task:stress','stress:local-workers-v1'],configuration},
      stressConfiguration:{agent,sources:{'agent.maxStressRps':'default','agent.maxStressRequestConcurrency':'default','policy.maxStressRps':'default','policy.maxStressRequestConcurrency':'default'}},
      scriptGrant:{version:'0',scope:'script-version',scripts:[]} }]});
    try {
      f.store.selectLocation({kind:'agent',agentId:'5'});
      await f.view.get('[data-plan-id="saved"]').trigger('click');
      await f.view.get('[data-testid="online-stress-trial"]').trigger('click');
      expect(f.view.get('[data-testid="stress-review-scope"]').text()).toContain('1');
      expect(f.store.submissions).toHaveLength(0);
      await f.view.get('[data-testid="online-stress-origins"]').setValue('http://127.0.0.1:8123');
      await f.view.get('[data-testid="online-stress-confirm"]').trigger('click');
      expect(f.store.submissions).toHaveLength(0);
      await f.view.get('[data-testid="online-stress-confirm-trial"]').trigger('click'); await flushPromises();
      const trial = f.store.submissions[0]!;
      expect(trial.agentRef).toEqual({agentId:'5',jobId:'701',executionId:'702'});
      await f.view.get('[data-testid="online-stress-cancel-run"]').trigger('click');
      await f.view.get('[data-testid="online-stress-origins"]').setValue('http://127.0.0.1:8123');
      await f.view.get('[data-testid="online-stress-confirm"]').trigger('click');
      expect(calls.filter(call => call.operation === 'run')).toHaveLength(1);
      await f.view.get('[data-testid="online-stress-run"]').trigger('click'); await flushPromises();
      expect(f.store.submissions[0]?.agentRef).toEqual({agentId:'5',jobId:'703',executionId:'704'});
      expect(f.store.submissions[0]?.target.stressPlanId).toBe('saved');
      f.view.unmount();
      const reopened = mount(OnlineStressPanel, { props: {execution:f.store}, global:{plugins:[f.i18n]} });
      await reopened.get('[data-plan-id="other"]').trigger('click');
      expect(reopened.find('[data-testid="online-stress-stop"]').exists()).toBe(false);
      expect(calls.filter(call=>call.operation==='cancel')).toEqual([]);
      await reopened.get('[data-plan-id="saved"]').trigger('click');
      expect(reopened.vm.reveal('saved',trial.runId)).toBe(true); await flushPromises();
      await reopened.get('[data-testid="all-stress-records"]').trigger('click');
      expect(reopened.emitted('records')).toHaveLength(1);
      expect(reopened.findAll(".record-row").some(row => row.text().includes("#701"))).toBe(true);
      await reopened.get('[data-testid="online-stress-record"]').trigger('click');
      expect(reopened.emitted('record')?.[0]).toEqual([trial.runId]);
      await reopened.get('[data-testid="online-stress-stop"]').trigger('click'); await flushPromises();
      expect(calls.filter(call=>call.operation==='cancel')).toMatchObject([{runId:'701',location:{kind:'agent',agentId:'5'}}]);
      expect(reopened.find('[data-testid="online-stress-stop"]').exists()).toBe(false);
      f.store.submissions = f.store.submissions.filter(item => item.runId !== trial.runId); await flushPromises();
      expect(reopened.find('[data-testid="online-stress-stop"]').exists()).toBe(false);
      expect(reopened.find('[data-testid="online-stress-record"]').exists()).toBe(false);
    } finally { f.store.setVisible(false); }
  });
  // The editor keeps ownership of its submitted run if history selects another job.
  it('stops only its own submitted local plan when history inspects a different agent job', async () => {
    const calls: OnlineExecutionInput[] = []; let finish!: (value: unknown) => void;
    const pending = new Promise(resolve => { finish = resolve; });
    let agentJob: ReturnType<typeof OnlineJobSchema.parse>;
    const f = panelFixture({ onlineExecution: async input => { calls.push(input); if (input.operation === 'run') return pending; if (input.operation === 'cancel') return input.location.kind === 'agent' ? { ...agentJob, cancelState: 'requested' } : {}; throw new Error('unexpected-operation'); } });
    await f.view.get('[data-plan-id="saved"]').trigger('click');
    const plan = f.store.project!.stressPlans![0]!.plan;
    agentJob = OnlineJobSchema.parse({ jobId: '99', executionId: '100', agentId: '5', state: 'running', cancelState: 'none', executionReleased: false, reportState: 'none', canCancel: true,
      task: { protocolVersion: 1, jobId: '99', executionId: '100', scope: f.store.context!.scope, submittedByUserId: '7', contractProjectId: f.store.project!.id, snapshotId: '66', manifestHash: 'a'.repeat(64), target: { kind: 'stress', plan }, policyVersion: '0', requiredCoreBuildId: 'b'.repeat(64), scriptPlanDigest: 'c'.repeat(64), executionProfile: 'no-script', runtimeCompatibilityId: 'recorded-agent-runtime', dispatchKind: 'dedicated-task', requiredCapabilities: ['protocol:http', 'task:stress', 'stress:local-workers-v1'] } });
    await f.view.get('[data-testid="online-stress-origins"]').setValue('http://127.0.0.1:8123');
    await f.view.get('[data-testid="online-stress-confirm"]').trigger('click');
    await f.view.get('[data-testid="online-stress-run"]').trigger('click'); await flushPromises();
    const run = calls.find(call => call.operation === 'run'); if (!run || run.operation !== 'run') throw new Error('expected-local-run');
    try {
      expect(f.store.activeLocalRunId).toBe(run.runId); f.store.jobs = [agentJob];
      await f.store.inspect(agentJob); await flushPromises();
      expect(f.store.resultSelection).toMatchObject({ kind: 'agent', job: { jobId: '99', executionId: '100' } });
      expect(f.view.get('[data-testid="online-stress-stop"]').attributes('disabled')).toBeUndefined();
      await f.view.get('[data-testid="online-stress-stop"]').trigger('click'); await flushPromises();
      expect(calls.filter(call => call.operation === 'cancel')).toEqual([{ operation: 'cancel', context: run.context, location: { kind: 'local' }, runId: run.runId }]);
      expect(f.store.activeLocalRunId).toBe(run.runId);
    } finally {
      finish(OnlineLocalResultSchema.parse({ location: { kind: 'local' }, runId: run.runId, snapshotId: '66', manifestHash: 'a'.repeat(64), runtimeCompatibilityId: 'recorded-local-runtime', scriptTimeoutMs: 3000, output: { kind: 'stress-failure', error: 'worker-failed', started: false, requests: { started: 0, completed: 0 } } }));
      await flushPromises(); f.store.setVisible(false);
    }
  });
  // A bad user parameter must produce a readable refusal, not dump an internal Zod issue array.
  it('explains invalid worker and origin input directly without JSON diagnostics', async () => {
    const f = panelFixture({ onlineExecution: async () => [] }); f.i18n.global.locale.value = 'en';
    await f.view.get('[data-plan-id="saved"]').trigger('click');
    await f.view.get('[data-testid="online-stress-workers"]').setValue(0);
    await f.view.get('[data-testid="online-stress-origins"]').setValue('not-an-origin');
    await f.view.get('[data-testid="online-stress-confirm"]').trigger('click'); await flushPromises();
    expect(f.view.get('[role="alert"]').text()).toContain('Enter a positive worker count and canonical HTTP(S) origins.');
    expect(f.view.get('[data-testid="online-stress-run"]').attributes('disabled')).toBeDefined(); f.store.setVisible(false);
  });
  // The specification allows either the outer environment or plan environment to be the sole source.
  it('allows a confirmed saved plan with only an outer project environment selected', async () => {
    const f = panelFixture({ onlineExecution: async () => [] });
    await f.view.get('[data-plan-id="saved"]').trigger('click');
    f.store.environmentId = '00000000-0000-4000-8000-000000000019';
    await f.view.get('[data-testid="online-stress-origins"]').setValue('http://127.0.0.1:8123');
    await f.view.get('[data-testid="online-stress-confirm"]').trigger('click');
    expect(f.view.get('[data-testid="online-stress-run"]').attributes('disabled')).toBeUndefined();
    f.store.setVisible(false);
  });
  it('blocks a saved plan whose HTTP case disappeared and allows selecting a replacement', async () => {
    const f = panelFixture({ onlineExecution: async () => { throw new Error('unexpected submission'); } });
    const collection = f.store.project!.collections[0]!, asset = collection.apis[0]!;
    f.store.project!.stressPlans![0]!.plan.target = {kind:'case',collectionId:collection.id,apiId:asset.contract.id,caseId:'removed-case'};
    f.store.saved = JSON.stringify(f.store.project);
    await f.view.get('[data-plan-id="saved"]').trigger('click');
    await f.view.get('[data-testid="online-stress-origins"]').setValue('http://127.0.0.1:8123');
    expect(f.view.get('[role="alert"]').text()).toBe(f.i18n.global.t('testAssets.targetMissing'));
    for (const action of ['confirm','run','save']) expect(f.view.get(`[data-testid="online-stress-${action}"]`).attributes('disabled')).toBeDefined();
    const select = f.view.get<HTMLSelectElement>('[data-testid="online-stress-target"]');
    await select.setValue(select.element.options[0]!.value);
    expect(f.view.get('[data-testid="online-stress-save"]').attributes('disabled')).toBeUndefined();
    expect(f.view.get('[data-testid="online-stress-run"]').attributes('disabled')).toBeDefined();
    f.store.setVisible(false);
  });
  // An online project without any prior local plan still needs a real editable, unsaved draft.
  it('creates an editable new plan draft and saves it with the current assets version before running', async () => {
    let input: import('../../../src/shared/online/execution.js').OnlineExecutionInput | undefined;
    const f = panelFixture({ onlineExecution: async request => { input = request; if (request.operation !== 'saveProject') throw new Error('unexpected-operation'); return { ...f.store.view, project: request.project, assets: { ...f.store.view!.assets, version: '2' } }; } });
    f.store.project!.stressPlans = []; f.store.saved = JSON.stringify(f.store.project);
    await f.view.get('[data-testid="online-stress-new"]').trigger('click');
    expect(f.view.find('[data-testid="stress-load-editor"]').exists()).toBe(true);
    expect(f.view.get('[data-testid="online-stress-run"]').attributes('disabled')).toBeDefined();
    await f.view.get('[data-testid="online-stress-name"]').setValue('New saved scenario');
    await f.view.get('[data-testid="online-stress-save"]').trigger('click'); await flushPromises();
    expect(input).toMatchObject({ operation: 'saveProject', expectedVersion: '1', project: { stressPlans: [{ name: 'New saved scenario', plan: { formatVersion: 1, target: { kind: 'workflow', workflowId: '00000000-0000-4000-8000-000000000091' } } }] } });
    expect(f.store.view?.assets.version).toBe('2'); expect(f.view.text()).toContain('New saved scenario');
    f.store.setVisible(false);
  });
  // Start and stop must address the actual selected local run, never a new task or another context.
  it('starts the confirmed saved plan and stops exactly that pending local run', async () => {
    const calls: import('../../../src/shared/online/execution.js').OnlineExecutionInput[] = [];
    let finish!: (value: unknown) => void;
    const pending = new Promise(resolve => { finish = resolve; });
    const f = panelFixture({ onlineExecution: async input => { calls.push(input); if (input.operation === 'run') return pending; if (input.operation === 'cancel') return {}; throw new Error('unexpected-operation'); } });
    await f.view.get('[data-plan-id="saved"]').trigger('click');
    await f.view.get('[data-testid="online-stress-origins"]').setValue('http://127.0.0.1:8123');
    await f.view.get('[data-testid="online-stress-confirm"]').trigger('click');
    await f.view.get('[data-testid="online-stress-run"]').trigger('click'); await flushPromises();
    expect(calls.filter(call => call.operation === 'run')).toHaveLength(1);
    const run = calls.find(call => call.operation === 'run')!; if (run.operation !== 'run') throw new Error('expected run');
    expect(run).toMatchObject({ expectedVersion: '1', location: { kind: 'local' }, target: { kind: 'stress', plan: f.store.project!.stressPlans![0]!.plan }, runConfig: { stress: { workerCount: 1, confirmedTargetOrigins: ['http://127.0.0.1:8123'] } } });
    await f.view.get('[data-testid="online-stress-stop"]').trigger('click'); await flushPromises();
    expect(calls.filter(call => call.operation === 'cancel')).toEqual([{ operation: 'cancel', context: run.context, location: { kind: 'local' }, runId: run.runId }]);
    finish({ location: { kind: 'local' }, runId: run.runId, snapshotId: '66', manifestHash: 'a'.repeat(64), runtimeCompatibilityId: 'recorded-local-runtime', scriptTimeoutMs: 3000, output: { kind: 'stress-failure', error: 'worker-failed', started: false, requests: { started: 0, completed: 0 } } });
    await flushPromises(); expect(f.store.running).toBe(false); f.store.setVisible(false);
  });
  // Saving must use the current assets version; a conflict must not authorize an unsaved draft.
  it('keeps an edited plan blocked after an expected-version save conflict', async () => {
    let version = '';
    const f = panelFixture({ onlineExecution: async input => { if (input.operation !== 'saveProject') throw new Error('unexpected-operation'); version = input.expectedVersion; throw new Error('version_conflict'); } });
    await f.view.get('[data-plan-id="saved"]').trigger('click');
    expect(f.view.find('[data-testid="online-stress-save"]').exists()).toBe(true);
    await f.view.findAll('label').find(label => label.text() === f.i18n.global.t('stress.workbench.think'))!.get('input').setValue(1);
    await f.view.get('[data-testid="online-stress-save"]').trigger('click'); await flushPromises();
    expect(version).toBe('1'); expect(f.store.view?.assets.version).toBe('1');
    expect(f.view.get('[role="alert"]').text()).toContain(f.i18n.global.t('onlineStress.conflict'));
    await f.view.get('[data-testid="online-stress-new"]').trigger("click");
    await f.view.get('[data-plan-id="saved"]').trigger("click"); await flushPromises();
    expect(f.view.get('[role="alert"]').text()).toContain(f.i18n.global.t('onlineStress.conflict'));
    expect(f.view.get('[data-testid="online-stress-run"]').attributes('disabled')).toBeDefined();
    expect(f.store.project?.stressPlans?.[0]?.plan.thinkTimeMs).toBe(0);
    f.store.setVisible(false);
  });
  // A confirmation belongs to the selected machine, environment and fixed plan, not to the form alone.
  it('requires a fresh target confirmation after changing location and preserves the plan environment', async () => {
    const f = panelFixture({ onlineExecution: async () => [] });
    await f.view.get('[data-plan-id="saved"]').trigger('click');
    expect(f.view.find('[data-testid="online-stress-origins"]').exists()).toBe(true);
    await f.view.get('[data-testid="online-stress-origins"]').setValue('http://127.0.0.1:8123');
    await f.view.get('[data-testid="online-stress-confirm"]').trigger('click');
    expect(f.view.get('[data-testid="online-stress-run"]').attributes('disabled')).toBeUndefined();
    const before = f.store.environmentId;
    f.store.selectLocation({ kind: 'agent', agentId: '5' }); await flushPromises();
    expect(f.store.environmentId).toBe(before); expect(f.store.stressConfirmedOrigins).toEqual([]);
    expect(f.view.get('[data-testid="online-stress-run"]').attributes('disabled')).toBeDefined();
    expect(f.view.text()).toContain(f.i18n.global.t('onlineStress.agentUnavailable'));
    f.store.setVisible(false);
  });
  // Removing the real plan editor or location/environment controls must break this visible consumer.
  it('shows saved plan, location, environment, run and stop with loopback semantics', async () => {
    const store = createOnlineExecutionStore({ onlineExecution: async () => [] });
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    project.workflows = [{ executionVersion: 2 as const, inputs: {}, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 }, id: '00000000-0000-4000-8000-000000000091', name: 'Scenario', status: 'enabled', nodes: [{ id: 'noop', kind: 'noop' }], edges: [] }];
    project.stressPlans = [{ formatVersion: 1, id: 'saved', name: 'Saved scenario', updatedAt: 0, plan: StressPlanSchema.parse({ formatVersion: 1, target: { kind: 'workflow', workflowId: project.workflows[0]!.id }, load: { kind: 'constant-vus', vus: 1 }, termination: { maxIterations: 1 } }) }];
    store.project = project;
    const { i18n } = createI18nInstance();
    const view = mount(OnlineStressPanel, { props: { execution: store }, global: { plugins: [i18n] } });
    expect(view.text()).toContain('Saved scenario');
    expect(view.find('[data-testid="online-stress-location"]').exists()).toBe(false);
    expect(view.find('[data-testid="online-stress-environment"]').exists()).toBe(false);
    await view.get('[data-plan-id="saved"]').trigger('click');
    expect(view.find('[data-testid="online-stress-environment"]').exists()).toBe(true);
    expect(view.find('[data-testid="online-stress-run"]').text()).toBe(i18n.global.t('testAssets.startStress'));
    expect(view.find('[data-testid="online-stress-stop"]').exists()).toBe(false);
    expect(view.get('.location-row').text()).toContain(i18n.global.t('onlineExecution.local'));
    expect(view.find('pre').exists()).toBe(false);
  });
});

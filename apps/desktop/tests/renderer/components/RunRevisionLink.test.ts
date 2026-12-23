// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createI18nInstance } from '../../../src/renderer/src/i18n/index.js';
import RunRevisionLink from '../../../src/renderer/src/components/RunRevisionLink.vue';

const context = { serverId: 'https://control.test/api/v1', ownerId: '7', scope: { workspaceId: '11', groupId: '22', projectId: '33' } };
const manifestHash = 'a'.repeat(64);
const snapshot = { snapshotId:'9', manifestHash, contractProjectId:'82000000-0000-4000-8000-000000000003', context };
function setup(props: InstanceType<typeof RunRevisionLink>['$props']) {
  const {i18n} = createI18nInstance();
  i18n.global.locale.value='en';
  const view=mount(RunRevisionLink,{props,global:{plugins:[i18n]}});
  const open=vi.fn();
  window.addEventListener('apicc:revision',open);
  return {view,open,close:()=>{view.unmount();window.removeEventListener('apicc:revision',open);vi.unstubAllGlobals();}};
}
it('V02-3 distinguishes the local frozen definition from locating a current asset',async()=>{
  const identity={projectId:snapshot.contractProjectId, definitionRevision:manifestHash, workflowId:'test'};
  const f=setup({hash:manifestHash,identity});
  try{
    await f.view.get('[data-testid="run-revision"]').trigger('click');
    expect(f.open.mock.calls[0]![0].detail).toEqual({hash:manifestHash});
    await f.view.get('[data-testid="run-current"]').trigger('click');
    expect(f.view.emitted('locate')).toEqual([[identity]]);
    await f.view.setProps({hash:undefined});
    expect(f.view.find('[data-testid="run-revision"]').exists()).toBe(false);
    expect(f.view.text()).toContain('unavailable');
  }finally{f.close()}
});
it('V02-3 only opens a matching online revision and discards replies when switching records',async()=>{
  const f=setup({snapshot});
  let release!:(value:{version:string})=>void;
  const resolve=vi.fn().mockResolvedValueOnce({version:'4'}).mockImplementationOnce(()=>new Promise(done=>{release=done})).mockRejectedValueOnce(Error('forbidden'));
  vi.stubGlobal('apicc',{projectRevision:resolve});
  try{
    const click=()=>f.view.get('[data-testid="run-revision"]').trigger('click');
    await click();await flushPromises();
    expect(f.open.mock.calls[0]![0].detail).toEqual({version:'4',digest:manifestHash});
    await click();await f.view.setProps({snapshot:{...snapshot,snapshotId:'10'}});release({version:'5'});await flushPromises();
    await click();await flushPromises();
    expect(f.open).toHaveBeenCalledTimes(1);
    expect(f.view.text()).toContain('permission');
  }finally{f.close()}
});

it('V02-3 binds agent and local history to different snapshots even if the old job remains selected', async () => {
  const {default:Panel}=await import('../../../src/renderer/src/components/online/OnlineExecutionPanel.vue');
  const {createOnlineExecutionStore}=await import('../../../src/renderer/src/stores/onlineExecution.js');
  const {i18n}=createI18nInstance();
  const execution=createOnlineExecutionStore({onlineExecution: async()=>[]});
  execution.context=context;
  const projectLocator={workspaceId:'w',groupId:'g',projectId:snapshot.contractProjectId};
  const job={jobId:'41',executionId:'42',agentId:'5',state:'ended',cancelState:'none',executionReleased:true,reportState:'archived',task:{scope:context.scope,submittedByUserId:'7',contractProjectId:projectLocator.projectId,snapshotId:'66',manifestHash:'a'.repeat(64),target:{kind:'workflow',workflowId:'x'},policyVersion:'0',requiredCoreBuildId:'b'.repeat(64),scriptPlanDigest:'c'.repeat(64),executionProfile:'no-script',runtimeCompatibilityId:'runtime',dispatchKind:'dedicated-task',requiredCapabilities:['task:workflow']}} as never;
  execution.jobs=[job];execution.selectedJobId='41';execution.resultSelection={kind:'agent',job} as never;
  const panel=mount(Panel,{props:{execution,projectLocator,reportOnly:true},global:{plugins:[i18n]}});
  try{
    const row=()=>panel.get('[data-testid="run-revision-info"]');
    expect(row().text()).toContain('66');
    execution.localResult={location:{kind:'local'},runId:'test',snapshotId:'77',manifestHash:'b'.repeat(64),runtimeCompatibilityId:'runtime',scriptTimeoutMs:5000,output:{kind:'failure',targetKind:'workflow',error:'missing material',result:{collectionId:'',collectionName:'workflow',startedAt:'2026-10-26T16:00:00.000Z',finishedAt:'2026-10-26T16:00:00.001Z',total:0,passed:0,failed:1,cases:[],warnings:[]}}};
    execution.resultSelection={kind:'local',runId:'test'} as never;await flushPromises();
    expect(row().text()).toContain('77');expect(row().text()).not.toContain('66');
  }finally{panel.unmount()}
});

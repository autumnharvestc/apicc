// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {enableAutoUnmount,flushPromises,mount} from '@vue/test-utils';
import {createAdminI18n} from '../../src/i18n/index.js';
import SharingRisks from '../../src/components/SharingRisks.vue';
import {currentAccess,grant,grants,logs,publication,publicationBody} from '../helpers/collaboration.js';
import type {CollaborationApi} from '../../src/api/collaboration.js';

enableAutoUnmount(afterEach);
const scope={workspaceId:'1',projectId:'2'};
function fixture() {
  const api={
    directory:vi.fn(async()=>[{id:'2',name:'Alpha',contentReadable:true},{id:'3',name:'Beta',contentReadable:true},{id:'4',name:'Hidden',contentReadable:false}]),
    access:vi.fn(async()=>({...currentAccess,capabilities:['mock.manage','mock.logs.read']})),
    publications:vi.fn(async(_s,q)=>({items:q?.cursor?[]:[{...publication,enabled:true,title:'Release notes'}],nextCursor:q?.cursor?null:'second'})),
    publication:vi.fn(async()=>({...publicationBody,enabled:true,activity:{activeRequests:2,state:'active'}})),
    grants:vi.fn(async({projectId})=>({...grants,items:[{...grant,state:'active',responsibleId:projectId+'0',revision:4}]})),
    mockLogs:vi.fn(async()=>logs),
    setMockEnabled:vi.fn(async()=>({...publicationBody,enabled:false,revision:4})),
    revokeGrant:vi.fn(async()=>undefined)
  };
  const { i18n }=createAdminI18n();
  i18n.global.locale.value='en';
  const wrapper=mount(SharingRisks,{props:{api:api as unknown as CollaborationApi,workspaceId:'1'},global:{plugins:[i18n]}});
  const click=async(name:string)=>{await wrapper.get('[data-testid='+name+']').trigger('click');await flushPromises();};
  return {wrapper,api,click};
}
it('C14 reads all pages in authorized projects, scopes identical titles and reviews selected risks before execution',async()=>{
  const {wrapper,api,click}=fixture();expect(api.directory).not.toHaveBeenCalled();
  await click('risk-scan');
  expect(api.publications).toHaveBeenCalledTimes(4);expect(api.grants).toHaveBeenCalledTimes(2);
  expect(wrapper.get('select[aria-label="Copy kind"]').text()).toContain('All kinds');
  expect(wrapper.text()).not.toContain('collaboration.states.');
  expect(wrapper.text()).toContain('Alpha');expect(wrapper.text()).toContain('Beta');
  expect(wrapper.text()).toContain('Release notes');expect(wrapper.text()).toContain('In flight 2');
  expect(wrapper.text()).toContain('Observations missing');
  await wrapper.get('[data-testid=risk-search]').setValue('20');expect(wrapper.text()).not.toContain('Beta');
  await wrapper.get('[data-testid=risk-search]').setValue('');
  await wrapper.get('[data-testid=risk-mock-2-41]').setValue(true);
  await wrapper.get('[data-testid=risk-grant-3-42]').setValue(true);
  await click('risk-review');await click('risk-cancel');
  expect(api.revokeGrant).not.toHaveBeenCalled();expect(api.setMockEnabled).not.toHaveBeenCalled();
  api.revokeGrant.mockRejectedValueOnce(Object.assign(new Error('timeout'),{status:0}));
  await click('risk-review');await click('risk-confirm');
  expect(api.setMockEnabled).toHaveBeenCalledExactlyOnceWith(scope,'41',false,3);
  expect(api.revokeGrant).toHaveBeenCalledExactlyOnceWith({...scope,projectId:'3'},'42',4);
  expect(wrapper.text()).toContain('Completed');expect(wrapper.text()).toContain('Unconfirmed');
  expect(wrapper.find('[data-testid=risk-confirm]').exists()).toBe(false);
});
it('C14 refuses changed permissions after review and never writes after a workspace switch',async()=>{
  const {wrapper,api,click}=fixture();await click('risk-scan');
  await wrapper.get('[data-testid=risk-grant-2-42]').setValue(true);await click('risk-review');
  api.access.mockResolvedValueOnce({...currentAccess,capabilities:[]});
  await click('risk-confirm');expect(api.revokeGrant).not.toHaveBeenCalled();
  expect(wrapper.text()).toContain('Permission denied');
  await click('risk-scan');await wrapper.get('[data-testid=risk-mock-2-41]').setValue(true);await click('risk-review');
  await wrapper.setProps({workspaceId:'6'});expect(wrapper.find('[data-testid=risk-confirm]').exists()).toBe(false);
  expect(wrapper.text()).not.toContain('Alpha');expect(api.setMockEnabled).not.toHaveBeenCalled();
});

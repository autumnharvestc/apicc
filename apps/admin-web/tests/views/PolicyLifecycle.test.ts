import {afterEach,describe,expect,it,vi} from 'vitest';
import {mount,flushPromises,enableAutoUnmount} from '@vue/test-utils';
import {reactive} from 'vue';
import SyncPolicyView from '../../src/views/SyncPolicyView.vue';
import {harness,currentAccess,json,policyFixture} from './sync-fixtures.js';
import {createAppRoutes} from '../../src/router/index.js';
import {createWorkspacesStore} from '../../src/stores/workspaces.js';
import {createUsersStore} from '../../src/stores/users.js';
import {createOrgStore} from '../../src/stores/org.js';
import type {SessionStore} from '../../src/stores/session.js';
import {actualPolicy,actualChannels,actualGrants,actualGrantOptions,mountSchedulingRoute,schedulingHarness,jsonResponse} from '../helpers/scheduling.js';
import ProjectScheduleGrantsView from '../../src/views/ProjectScheduleGrantsView.vue';
import {createRouter,createMemoryHistory,RouterView} from 'vue-router';
import * as policyLifecycle from '../../src/stores/syncPolicy.js';
import {suspendAdminPolicyEditors} from '../../src/stores/syncPolicy.js';
import {createAdminClient} from '../../src/api/client.js';
enableAutoUnmount(afterEach);
afterEach(()=>vi.restoreAllMocks());
function ownerContext(h:ReturnType<typeof harness>){
 const session=reactive({user:{id:'owner-a'},role:'USER'}) as unknown as SessionStore;
 createAppRoutes({client:h.client,session,workspaces:createWorkspacesStore({client:h.client}),users:createUsersStore({client:h.client}),org:createOrgStore({client:h.client})});return session;
}
const render=(h:ReturnType<typeof harness>)=>mount(SyncPolicyView,{props:{client:h.client,workspaceId:'1',projectId:'2'},global:{plugins:[h.i18n]}});
describe('policy draft and operation ownership across route remounts',()=>{
 for(const uncertain of [false,true])it(`retains application unload protection for ${uncertain?'unknown intent':'draft'} after leaving and changing policy scope`,async()=>{
  const h=harness({handler:c=>c.path.endsWith('/access')?json(currentAccess()):c.method==='PUT'?Promise.reject(Error('lost response')):json(policyFixture())});const session=ownerContext(h);
  const install=(policyLifecycle as unknown as {installAdminPolicyUnloadGuard?:(client:typeof h.client)=>()=>void}).installAdminPolicyUnloadGuard;
  const dispose=install?.(h.client)??(()=>{});
  const router=createRouter({history:createMemoryHistory(),routes:[{path:'/policy/:projectId',component:SyncPolicyView,props:route=>({client:h.client,workspaceId:'1',projectId:String(route.params.projectId)})},{path:'/other',component:{template:'<div>Other page</div>'}}]});
  await router.push('/policy/2');const view=mount(RouterView,{global:{plugins:[router,h.i18n]}});await flushPromises();
  try{
   await view.get('[data-testid="sync-input-gitDeadlineMs"]').setValue('30');if(uncertain){await view.get('[data-testid="sync-policy-save"]').trigger('click');await flushPromises();}
   await router.push('/policy/3');await flushPromises();await router.push('/other');await flushPromises();expect(router.currentRoute.value.path).toBe('/other');
   const close=()=>{const event=new Event('beforeunload',{cancelable:true});window.dispatchEvent(event);return event.defaultPrevented;};
   expect(close()).toBe(true);
   h.client.clearToken();session.user=null;suspendAdminPolicyEditors(h.client);
   expect(close()).toBe(uncertain);
   h.client.setToken('owner-b-token');session.user={id:'owner-b',username:'b',displayName:'B'};
   expect(close()).toBe(uncertain);await router.push('/policy/2');await flushPromises();expect(view.find('[data-testid="sync-policy-retry"]').exists()).toBe(false);expect((view.get('[data-testid="sync-input-gitDeadlineMs"]').element as HTMLInputElement).value).toBe('');expect(h.calls.filter(c=>c.method==='PUT')).toHaveLength(uncertain?1:0);
   await router.push('/other');await flushPromises();dispose();expect(close()).toBe(false);
  }finally{dispose();view.unmount();}
 });
 it('warns before closing the browser when a numeric policy draft would be lost',async()=>{
  const h=harness();ownerContext(h);const view=render(h);await flushPromises();await view.get('[data-testid="sync-input-gitDeadlineMs"]').setValue('30');const closing=new Event('beforeunload',{cancelable:true});window.dispatchEvent(closing);expect(closing.defaultPrevented).toBe(true);view.unmount();
 });
 it('fails closed if the application has not supplied an authenticated account owner',async()=>{
  const h=harness(),fetch=vi.fn(async()=>json(policyFixture()));const client=createAdminClient({token:'token-without-account-owner',fetch});const view=mount(SyncPolicyView,{props:{client,workspaceId:'1',projectId:'2'},global:{plugins:[h.i18n]}});await flushPromises();expect(fetch).not.toHaveBeenCalled();expect(view.find('[data-testid="sync-policy-save"]').exists()).toBe(false);view.unmount();
 });
 it('retains a non-sensitive scope draft across remount while checking current authority again',async()=>{
  const h=harness();ownerContext(h);let view=render(h);await flushPromises();await view.get('[data-testid="sync-input-gitDeadlineMs"]').setValue('30');view.unmount();view=render(h);await flushPromises();expect((view.get('[data-testid="sync-input-gitDeadlineMs"]').element as HTMLInputElement).value).toBe('30');expect(h.calls.filter(c=>c.path.endsWith('/access'))).toHaveLength(2);view.unmount();
 });
 it('keeps a pending original intent alive after unmount and retries the exact same request',async()=>{
  let reject!:(e:Error)=>void,attempt=0;const pending=new Promise<Response>((_,no)=>reject=no);const h=harness({handler:c=>c.path.endsWith('/access')?json(currentAccess()):c.method==='PUT'?(++attempt===1?pending:json({...policyFixture(),saved:{...policyFixture().saved,revision:'8',gitDeadlineMs:30000}})):json(policyFixture())});ownerContext(h);
  let view=render(h);await flushPromises();await view.get('[data-testid="sync-input-gitDeadlineMs"]').setValue('30');await view.get('[data-testid="sync-policy-save"]').trigger('click');view.unmount();reject(Error('response lost'));await flushPromises();view=render(h);await flushPromises();expect(view.text()).toContain('结果未确定');expect(view.get('[data-testid="sync-policy-save"]').attributes('disabled')).toBeDefined();await view.get('[data-testid="sync-policy-retry"]').trigger('click');await flushPromises();const writes=h.calls.filter(c=>c.method==='PUT');expect(writes).toHaveLength(2);expect(writes[1]!.body).toEqual(writes[0]!.body);view.unmount();
 });
 it('does not disclose or retry one account intent under another account, but permits the owner to resume',async()=>{
  const h=harness({handler:c=>c.path.endsWith('/access')?json(currentAccess()):c.method==='PUT'?Promise.reject(Error('unknown')):json(policyFixture())});const session=ownerContext(h);let view=render(h);await flushPromises();await view.get('[data-testid="sync-input-gitDeadlineMs"]').setValue('30');await view.get('[data-testid="sync-policy-save"]').trigger('click');await flushPromises();view.unmount();h.client.clearToken();session.user=null;h.client.setToken('synthetic-b');session.user={id:'owner-b',username:'b',displayName:'B'};view=render(h);await flushPromises();expect(view.find('[data-testid="sync-policy-retry"]').exists()).toBe(false);expect((view.get('[data-testid="sync-input-gitDeadlineMs"]').element as HTMLInputElement).value).toBe('');view.unmount();h.client.setToken('synthetic-a-new');session.user={id:'owner-a',username:'a',displayName:'A'};view=render(h);await flushPromises();expect(view.find('[data-testid="sync-policy-retry"]').exists()).toBe(true);expect(h.calls.filter(c=>c.method==='PUT')).toHaveLength(1);view.unmount();
 });
 it('logout discards ordinary numeric drafts but preserves an unknown account-bound intent for reauthentication',async()=>{
  const h=harness({handler:c=>c.path.endsWith('/access')?json(currentAccess()):c.method==='PUT'?Promise.reject(Error('unknown')):json(policyFixture())});const session=ownerContext(h);let view=render(h);await flushPromises();await view.get('[data-testid="sync-input-gitDeadlineMs"]').setValue('30');await view.get('[data-testid="sync-policy-save"]').trigger('click');await flushPromises();const intent=h.calls.find(c=>c.method==='PUT')!.body;view.unmount();h.client.clearToken();session.user=null;suspendAdminPolicyEditors(h.client);h.client.setToken('synthetic-a-relogin');session.user={id:'owner-a',username:'a',displayName:'A'};view=render(h);await flushPromises();expect(view.find('[data-testid="sync-policy-retry"]').exists()).toBe(true);expect((view.get('[data-testid="sync-input-gitDeadlineMs"]').element as HTMLInputElement).value).toBe('');await view.get('[data-testid="sync-policy-retry"]').trigger('click');await flushPromises();expect(h.calls.filter(c=>c.method==='PUT')[1]!.body).toEqual(intent);view.unmount();
 });
});
describe('scheduling forms navigation ownership',()=>{
 it('protects grant drafts when an embedded project changes through the route query',async()=>{
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);const h=schedulingHarness(c=>jsonResponse(c.path.endsWith('/options')?actualGrantOptions():actualGrants()));const router=createRouter({history:createMemoryHistory(),routes:[{path:'/grants',component:ProjectScheduleGrantsView,props:route=>({scheduling:h.scheduling,workspaceId:'1',projectId:String(route.query.projectId)})}]});await router.push('/grants?projectId=2');const view=mount(RouterView,{global:{plugins:[router,h.i18n]}});await flushPromises();const field=view.findAll<HTMLInputElement>('input[type="checkbox"]').find(item=>!item.element.disabled)!;await field.setValue(!field.element.checked);await router.push('/grants?projectId=3');await flushPromises();expect(router.currentRoute.value.query.projectId).toBe('2');expect(confirm).toHaveBeenCalledTimes(1);view.unmount();
 });
 it('does not discard channel edits when switching to another channel without confirmation',async()=>{
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);const first=actualChannels().created['host-case'],second={...first,id:'888',name:'Second'};const h=await mountSchedulingRoute('/workspaces/1/notification-channels',()=>jsonResponse({items:[first,second]}));await h.wrapper.get(`[data-testid="channel-edit-${first.id}"]`).trigger('click');await h.wrapper.get('[data-testid="channel-name"]').setValue('Unsaved');await h.wrapper.get('[data-testid="channel-edit-888"]').trigger('click');expect((h.wrapper.get('[data-testid="channel-name"]').element as HTMLInputElement).value).toBe('Unsaved');expect(confirm).toHaveBeenCalledTimes(1);
 });
 it('keeps dirty scheduling fields when leaving or changing scope is cancelled',async()=>{
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);const h=await mountSchedulingRoute('/workspaces/1/projects/2/schedule-policy',()=>jsonResponse(actualPolicy()));await h.wrapper.get('[data-testid="policy-input-lateToleranceMs"]').setValue('12');await h.router.push('/workspaces/1/projects/3/schedule-policy');await flushPromises();expect(h.router.currentRoute.value.params.projectId).toBe('2');expect((h.wrapper.get('[data-testid="policy-input-lateToleranceMs"]').element as HTMLInputElement).value).toBe('12');expect(confirm).toHaveBeenCalledTimes(1);await h.router.push('/workspaces');expect(h.router.currentRoute.value.name).toBe('project-schedule-policy');confirm.mockReturnValue(true);await h.router.push('/workspaces');await flushPromises();expect(h.router.currentRoute.value.name).toBe('workspaces');
 });
 it('prevents leaving a channel while the write is in flight and allows leaving once it settles',async()=>{
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(true);let release!:(value:Response)=>void;const pending=new Promise<Response>(yes=>release=yes),row=actualChannels().created['host-case'];const h=await mountSchedulingRoute('/workspaces/1/notification-channels',c=>c.method==='PUT'?pending:jsonResponse({items:[row]}));await h.wrapper.get(`[data-testid="channel-edit-${row.id}"]`).trigger('click');await h.wrapper.get('[data-testid="channel-name"]').setValue('Submitted');await h.wrapper.get('[data-testid="channel-save"]').trigger('click');await h.router.push('/workspaces');await flushPromises();expect(h.router.currentRoute.value.name).toBe('workspace-notification-channels');expect(confirm).not.toHaveBeenCalled();expect(h.wrapper.text()).toContain('保存中');release(jsonResponse({...row,name:'Submitted',version:'2'}));await flushPromises();await h.router.push('/workspaces');expect(h.router.currentRoute.value.name).toBe('workspaces');
 });
 it('derives the selected menu from initial deep links and programmatic navigation',async()=>{
  const h=await mountSchedulingRoute('/workspaces/1/projects/2/schedule-policy',()=>jsonResponse(actualPolicy()));expect(h.wrapper.get('[data-testid="menu-schedule-policy"]').classes()).toContain('ant-menu-item-selected');await h.router.push('/workspaces');await flushPromises();expect(h.wrapper.get('[data-testid="menu-workspaces"]').classes()).toContain('ant-menu-item-selected');expect(h.wrapper.get('[data-testid="menu-schedule-policy"]').classes()).not.toContain('ant-menu-item-selected');
 });
 it('warns that a failed channel response may have committed and clears write-only secrets only on confirmed leave',async()=>{
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);const row=actualChannels().created['host-case'];const h=await mountSchedulingRoute('/workspaces/1/notification-channels',c=>c.method==='PUT'?Promise.reject(Error('response lost')):jsonResponse({items:[row]}));await h.wrapper.get(`[data-testid="channel-edit-${row.id}"]`).trigger('click');await h.wrapper.get('[data-testid="channel-secret"]').setValue('synthetic-only-secret');await h.wrapper.get('[data-testid="channel-rotation-confirm"]').setValue(true);await h.wrapper.get('[data-testid="channel-save"]').trigger('click');await flushPromises();await h.router.push('/workspaces');expect(h.router.currentRoute.value.name).toBe('workspace-notification-channels');expect(confirm.mock.calls[0]![0]).toContain('重新读取核对');expect(h.scheduling.channelDraft?.hmacSecret).toBe('synthetic-only-secret');confirm.mockReturnValue(true);await h.router.push('/workspaces');await flushPromises();expect(h.scheduling.channelDraft).toBeNull();expect(h.calls.filter(c=>c.method==='PUT')).toHaveLength(1);
 });
});

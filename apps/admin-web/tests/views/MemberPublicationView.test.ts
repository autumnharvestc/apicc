import { afterEach, expect, it } from 'vitest';
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils';
import { createAdminClient } from '../../src/api/client.js';
import { createCollaborationApi } from '../../src/api/collaboration.js';
import { createAdminI18n } from '../../src/i18n/index.js';
import { safeDocument } from '../../../../packages/core/tests/collaboration/fixtures.js';
import { publication } from '../helpers/collaboration.js';
import MemberPublicationView from '../../src/views/MemberPublicationView.vue';
enableAutoUnmount(afterEach);

it('C02 member with only reading rights can search the reviewed copy, changing users drops it immediately', async () => {
  const { policyRevision, ...base } = publication;
  const body = { ...base, kind: 'document', source: { ...base.source, kind: 'document' }, artifact: safeDocument() };
  const calls: string[] = [];
  const client = createAdminClient({ token: 'member', fetch: async (url, init) => {
    calls.push(init?.method + ' ' + String(url));
    return calls.length === 1 ? Response.json(body) : Response.json({code:'forbidden', message:'private'}, {status:403});
  }});
  const api = createCollaborationApi(client);
  const { i18n } = createAdminI18n(); i18n.global.locale.value = 'zh-CN';
  const wrapper = mount(MemberPublicationView, {props:{api, scope:{workspaceId:'1', projectId:'2'}, publicationId:'41', userId:'5'}, global:{ plugins:[i18n] }});
  await flushPromises();
  expect(calls).toHaveLength(1);
  const launch=wrapper.get('[data-testid="member-desktop-copy"]').attributes("href")!;
  expect(launch).toBe('apitern://member/copy/1/2/41/5/'+body.digest+'?server='+encodeURIComponent(window.location.origin));
  expect(launch).not.toContain("token");
  expect(wrapper.get('[data-testid="member-desktop-current"]').attributes("href")).toBe(launch.replace("/copy/","/current/"));
  const help = wrapper.get('[data-testid="desktop-link-help"]');
  expect(help.text()).toContain("Ctrl+K");
  expect(help.findAll("input").map(input => input.element.value)).toEqual([launch,launch.replace("/copy/","/current/")]);
  expect(help.findAll("input").every(input=>input.element.readOnly)).toBe(true);
  expect(calls[0]).toMatch(/^GET .*\/workspaces\/1\/projects\/2\/collaboration\/publications\/41$/);
  for (const phrase of ['安全接口','公开示例','用例']) expect(wrapper.text()).toContain(phrase);
  expect(wrapper.text()).not.toContain('policyRevision');
  await wrapper.get('input[type=search]').setValue('不存在的关键词');
  expect(wrapper.text()).not.toContain('公开示例');
  await wrapper.get('input[type=search]').setValue('');
  await wrapper.setProps({userId:'6'});
  expect(wrapper.find('[data-testid="desktop-link-help"]').exists()).toBe(false);
  expect(wrapper.text()).not.toContain('公开示例');
  await flushPromises();
  expect(calls).toHaveLength(2);
  expect(wrapper.text()).toContain('项目管理员');
  expect(wrapper.text()).not.toContain('private');
});

it('C02 never turns a recipient grant into a member launch or a copyable link', async () => {
  const { policyRevision, ...base } = publication;
  const body = { ...base, kind: 'document', source: { ...base.source, kind: 'document' }, artifact: safeDocument() };
  const api = createCollaborationApi(createAdminClient({ token: 'recipient', fetch: async () => Response.json(body) }));
  const { i18n } = createAdminI18n(); i18n.global.locale.value = 'zh-CN';
  const view = mount(MemberPublicationView, {props:{api, scope:{workspaceId:'1', projectId:'2'}, publicationId:'41', userId:'5', grantId:'9'}, global:{ plugins:[i18n] }});
  await flushPromises();
  expect(view.text()).toContain('公开示例');
  for (const name of ['member-desktop-copy','member-desktop-current','desktop-link-help']) {
    expect(view.find('[data-testid="'+name+'"]').exists()).toBe(false);
  }
});

it.each(['removed','no-access','wrong-version','renamed'])('V02 reads the exact definition or stops before following the current asset (%s)', async outcome => {
  const { policyRevision, ...base } = publication;
  const id = '00000000-0000-4000-8000-000000000001', artifact = safeDocument();
  artifact.document!.apis[0]!.id = 'masked-document-id';
  const body = { ...base, enabled:true, kind: 'document', source: { ...base.source, kind: 'document', revision:'5' }, artifact };
  const files = [{ path:'collections/'+id+'/apis/'+id+'/api.yaml', content:'formatVersion: 1\nid: '+id+'\nmetadata:\n  name: 原名称\n  version: "1"\n  status: published', version:'1', hash:'d'.repeat(64), size:88 }];
  const assets = {workspaceId:'1',projectId:'2',groupId:'3',version:'5',manifestHash:base.source.digest,files,format:'contract-files-v1',contractProjectId:id};
  const calls:string[] = [];
  const client = createAdminClient({token:'member', fetch:async url=>{
    const path = String(url); calls.push(path);
    if(path.endsWith('/publications/41')) return Response.json(body);
    if(path.endsWith('/publications/41/origin')) return Response.json({publicationId:'41',digest:base.digest,scope:{kind:'apis',contractIds:[id]},snapshotId:null});
    if(path.endsWith('/revisions/5')) {
      if(outcome==='removed' || outcome==='no-access') return Response.json({code:'missing',message:'unavailable'},{status:outcome==='removed'?410:403});
      return Response.json({...assets,version:outcome==='wrong-version'?'6':'5'});
    }
    return Response.json({...assets,version:'7',files:[{...files[0],content:files[0]!.content.replace('原名称','新名称')}]});
  }});
  const { i18n } = createAdminI18n(); i18n.global.locale.value = 'zh-CN';
  const wrapper = mount(MemberPublicationView, {props:{api:createCollaborationApi(client),scope:{workspaceId:'1', projectId:'2'},publicationId:'41',userId:'5'},global:{plugins:[i18n]}});
  await flushPromises();
  await wrapper.get('[data-testid=origin-saved]').trigger('click');
  await flushPromises();
  expect(calls.at(-1)).toContain('/workspaces/1/projects/2/revisions/5');
  if(outcome==='renamed'){
    expect(wrapper.text()).toContain('原名称');
    await wrapper.get('[data-testid=origin-current]').trigger('click');
    await flushPromises();
    expect(calls.at(-1)).toContain('/workspaces/1/projects/2/assets');
    expect(wrapper.text()).toContain('新名称');
    expect(wrapper.text()).toContain('已改名');
    expect(wrapper.text()).not.toContain('formatVersion');
  } else {
    expect(wrapper.text()).toContain(outcome==='no-access'?'无权':'不可用');
    expect(wrapper.find('[data-testid=origin-current]').exists()).toBe(false);
    expect(calls).toHaveLength(3);
  }
});

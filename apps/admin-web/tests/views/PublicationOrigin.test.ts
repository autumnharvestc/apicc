import { afterEach, expect, it } from 'vitest';
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils';
import { createAdminI18n } from '../../src/i18n/index.js';
import { CollaborationPublicationSchema } from '@apicc/execution/client/collaboration';
import { safeReport } from '../../../../packages/core/tests/collaboration/fixtures.js';
import { publication } from '../helpers/collaboration.js';
import type { CollaborationApi } from '../../src/api/collaboration.js';
import PublicationOrigin from '../../src/components/PublicationOrigin.vue';
enableAutoUnmount(afterEach);

it.each(['renamed','deleted','expired','denied'] as const)('V02 keeps the execution snapshot distinct from the current project when %s',async outcome=>{
  const { i18n }=createAdminI18n();i18n.global.locale.value='zh-CN';
  const id='00000000-0000-4000-8000-000000000001';
  const {policyRevision: _policy, ...summary}=publication;
  const copy=CollaborationPublicationSchema.parse({...summary,kind:'report',trust:'server-archive',
    artifact:safeReport(),source:{...publication.source,kind:'server-report',revision:'22',jobId:'8'}});
  const file=(key:string,name:string)=>({path:'collections/'+id+'/apis/'+key+'/api.yaml',
    content:'formatVersion: 1\nid: '+key+'\nmetadata:\n  name: '+name+'\n  version: "v3"\n  status: published'});
  const assets={workspaceId:'1',projectId:'2',contractProjectId:id,version:'5',files:[file(id,'旧名称')]};
  let current=0;
  const api={
    publicationOrigin: async()=>({publicationId:'41',digest:copy.digest,scope:null,snapshotId:'12'}),
    publicationSnapshot: async()=>{
      if(outcome==='expired'||outcome==='denied') throw {status:outcome==='expired'?410:403};
      return {snapshotId:'12',assets};
    },
    sourceAssets:async()=>{current++;return {...assets,version:'10',files:[outcome==='deleted'?file(id.slice(0,-1)+'2','旧名称'):file(id,'新名称')]};},
  } as unknown as CollaborationApi;
  const view=mount(PublicationOrigin,{props:{api,copy,scope:{workspaceId:'1',projectId:'2'}},global:{plugins:[i18n]}});
  await view.get('[data-testid=origin-saved]').trigger('click');await flushPromises();
  expect(current).toBe(0);
  if(outcome==='expired'||outcome==='denied'){
    expect(view.text()).toContain(outcome==='expired'?'不可用':'无权');
    expect(view.find('[data-testid=origin-current]').exists()).toBe(false);return;
  }
  expect(view.text()).toContain('执行时项目版本 5');
  expect(view.text()).toContain('旧名称');expect(view.text()).toContain('仅用于核对定义');
  await view.get('[data-testid=origin-current]').trigger('click');await flushPromises();
  expect(current).toBe(1);
  expect(view.text()).toContain('当前项目版本 10');
  expect(view.text()).toContain(outcome==='deleted'?'原接口已删除':'新名称');
});

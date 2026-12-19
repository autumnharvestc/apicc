// @vitest-environment jsdom
import { afterEach, describe, it, expect } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createAdminClient } from '../../src/api/client.js';
import { createAdminI18n } from '../../src/i18n/index.js';
import OperationsView from '../../src/views/OperationsView.vue';

enableAutoUnmount(afterEach);
const failed=JSON.parse(readFileSync(resolve('../../server/src/test/resources/scheduling/final-history-failed.json'),'utf8'));
const schedule={id:'7',workspaceId:'1',projectId:'7',version:'2',revision:'1',enabled:true,subjectUserId:'61',snapshotVersion:'1',manifestHash:'a'.repeat(64),pausedReasonCode:null,nextPlannedAtUtc:null,cancellationVersion:'0',evaluatedThroughUtc:null,lastAdmittedPlannedAtUtc:null,
  name:'关键回归',rule:{kind:'once',atUtc:'2035-01-01T00:00:00Z',timeZone:'Asia/Shanghai'},policies:{lateToleranceMs:10000,misfire:'skip',catchupWindowMs:300000,overlap:'skip',queueTimeoutMs:300000},
  notifications:{inApp:true,eventKinds:['failed'],channelIds:[]},
  execution:{agentId:'5',snapshotId:'66',target:{kind:'workflow',workflowId:'00000000-0000-4000-8000-000000000091'},runConfig:{jobTimeoutMs:60000},materials:{projectId:'7',credentials:[],attachments:[]},
    preparation:{scope:{workspaceId:'1',groupId:'22',projectId:'7'},manifestHash:'a'.repeat(64),scriptPlanDigest:'c'.repeat(64),scriptRequirements:[],executionProfile:'no-script',dispatchKind:'dedicated-task',requiredCoreBuildId:'b'.repeat(64),requiredCapabilities:['task:workflow'],runtimeCompatibilityId:'compatible'}}};
const sourceId='10000000-0000-4000-8000-000000000001';
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status});
function setup(projectId?:string,hold?:Promise<Response>){
  localStorage.setItem('apicc.admin.locale','zh-CN');
  const calls:string[]=[];
  const client=createAdminClient({token:'test',fetch:async(url,init)=>{
    const path=new URL(String(url),'https://example.test').pathname;
    calls.push(init?.method+' '+path);
    if(path.endsWith('/projects'))return json([{id:'7',name:'演示项目',groupId:'2',createdAt:'2026-12-18'}]);
    if(path.endsWith('/7/schedules'))return hold??json({items:[schedule],nextBeforeId:null});
    if(path.endsWith('/7/schedules/7/history'))return json(failed);
    if(path.endsWith('/7/sync/sources'))return json([{formatVersion:1,id:sourceId,moduleId:sourceId,revision:'1',kind:'url',url:'https://example.test/hidden-url'}]);
    if(path.endsWith('/7/sync/checks'))return json({formatVersion:1,sourceId,current:null,latestSuccess:null,latestAttempt:{
      formatVersion:1,checkId:sourceId,sourceId,state:'failed',candidateId:null,createdAtMs:1000,completedAtMs:2000,reasonCode:'material-invalid'
    }});
    return json({code:'forbidden',message:'internal-secret'},403);
  }});
  const wrapper=mount(OperationsView,{props:{client,workspaceId:'1',projectId},global:{plugins:[createAdminI18n().i18n],stubs:{RouterLink:{name:'RouterLink',props:['to'],template:'<a><slot/></a>'}}}});
  return {wrapper,calls};
}
describe('M12 scoped operations',()=>{
  it('isolates project services, shows the current owner and failed occurrence, and offers a safe retry path',async()=>{
    const {wrapper,calls}=setup('7');
    await flushPromises();
    expect(wrapper.text()).toContain('关键回归');
    expect(wrapper.text()).toContain('责任人 #61');
    expect(wrapper.text()).toContain('执行失败');
    expect(wrapper.text()).toContain('客户端');
    expect(wrapper.text()).toContain('material-invalid');
    expect(wrapper.findAllComponents({name:'RouterLink'}).some(link=>link.props('to')?.query?.sourceId===sourceId)).toBe(true);
    expect(wrapper.text()).toContain('无法读取');
    expect(wrapper.text()).not.toMatch(/internal-secret|hidden-url/);
    expect(calls.every(c=>c.startsWith('GET '))).toBe(true);
  });
  it('lists scopes at workspace level without implicitly reading project schedules',async()=>{
    const {wrapper,calls}=setup();
    await flushPromises();
    expect(wrapper.text()).toContain('演示项目');
    expect(calls.some(c=>c.endsWith('/schedules'))).toBe(false);
  });
  it('translates paused plans and identifies the affected run identity without offering a direct retry',async()=>{
    const {wrapper,calls}=setup('7',Promise.resolve(json({items:[{...schedule,enabled:false,pausedReasonCode:'schedule-subject-unauthorized'}],nextBeforeId:null})));
    await flushPromises();
    expect(wrapper.text()).toContain('执行身份失去授权');
    expect(wrapper.text()).toContain('当次身份 #1');
    expect(calls.every(c=>c.startsWith('GET '))).toBe(true);
  });
  it('does not read more details or restore old results after a project change',async()=>{
    let finish!:(value:Response)=>void;
    const {wrapper,calls}=setup('7',new Promise(resolve=>finish=resolve));
    await flushPromises();
    await wrapper.setProps({projectId:'11'});
    finish(json({items:[schedule],nextBeforeId:null}));
    await flushPromises();
    expect(wrapper.text()).not.toContain('关键回归');
    expect(calls.some(c=>c.endsWith('/history'))).toBe(false);
  });
});

// @vitest-environment jsdom
import { afterEach, describe, it, expect } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {audit,grant,grants,publication,currentAccess} from '../helpers/collaboration.js';
import { createOperations } from '../../src/api/operations.js';
import { createAdminClient } from '../../src/api/client.js';
import { createAdminI18n } from '../../src/i18n/index.js';
import OperationsView from '../../src/views/OperationsView.vue';
import CopyRecovery from '../../src/components/CopyRecovery.vue';

enableAutoUnmount(afterEach);
const failed=JSON.parse(readFileSync(resolve('../../server/src/test/resources/scheduling/final-history-failed.json'),'utf8'));
const schedule={id:'7',workspaceId:'1',projectId:'7',version:'2',revision:'1',enabled:true,subjectUserId:'61',snapshotVersion:'1',manifestHash:'a'.repeat(64),pausedReasonCode:null,nextPlannedAtUtc:null,cancellationVersion:'0',evaluatedThroughUtc:null,lastAdmittedPlannedAtUtc:null,
  name:'关键回归',rule:{kind:'once',atUtc:'2035-01-01T00:00:00Z',timeZone:'Asia/Shanghai'},policies:{lateToleranceMs:10000,misfire:'skip',catchupWindowMs:300000,overlap:'skip',queueTimeoutMs:300000},
  notifications:{inApp:true,eventKinds:['failed'],channelIds:[]},
  execution:{agentId:'5',snapshotId:'66',target:{kind:'workflow',workflowId:'00000000-0000-4000-8000-000000000091'},runConfig:{jobTimeoutMs:60000},materials:{projectId:'7',credentials:[],attachments:[]},
    preparation:{scope:{workspaceId:'1',groupId:'22',projectId:'7'},manifestHash:'a'.repeat(64),scriptPlanDigest:'c'.repeat(64),scriptRequirements:[],executionProfile:'no-script',dispatchKind:'dedicated-task',requiredCoreBuildId:'b'.repeat(64),requiredCapabilities:['task:workflow'],runtimeCompatibilityId:'compatible'}}};
const sourceId='10000000-0000-4000-8000-000000000001';
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status});
function setup(projectId?:string,hold?:Promise<Response>|(()=>Response),deliveries=false,sharing?: (path:string)=>Response|undefined){
  localStorage.setItem('apicc.admin.locale','zh-CN');
  const calls:string[]=[];
  const client=createAdminClient({token:'test',fetch:async(url,init)=>{
    const path=new URL(String(url),'https://example.test').pathname;
    calls.push(init?.method+' '+path);
    const shared=sharing?.(path);
    if(shared)return shared;
    if(deliveries&&path.endsWith('/notification-deliveries'))return json({items:[{id:'2',eventId:'1',channelId:'3',version:'4',attempts:1,state:'failed',status:403,deadline:'2035-01-01T00:00:00Z',retryable:true}],nextCursor:null});
    if(deliveries&&path.endsWith('/notification-deliveries/2/retry'))return json({id:'2',eventId:'1',state:'pending'},202);
    if(path.endsWith('/projects'))return json([{id:'7',name:'演示项目',groupId:'2',createdAt:'2026-12-18'}]);
    if(path.endsWith('/7/schedules'))return typeof hold==='function'?hold():hold??json({items:[schedule],nextBeforeId:null});
    if(path.endsWith('/7/schedules/7/history'))return json(failed);
    if(path.endsWith('/7/sync/sources'))return json([{formatVersion:1,id:sourceId,moduleId:sourceId,revision:'1',kind:'url',url:'https://example.test/hidden-url'}]);
    if(path.endsWith('/7/sync/checks/failures'))return json({sourceId,items:[],nextCursor:null});
    if(path.endsWith('/7/sync/checks'))return json({formatVersion:1,sourceId,current:null,latestSuccess:null,latestAttempt:{
      formatVersion:1,checkId:sourceId,sourceId,state:'failed',candidateId:null,createdAtMs:1000,completedAtMs:2000,reasonCode:'material-invalid'
    }});
    return json({code:'forbidden',message:'internal-secret'},403);
  }});
  const wrapper=mount(OperationsView,{props:{client,workspaceId:'1',projectId},global:{plugins:[createAdminI18n().i18n],stubs:{RouterLink:{name:'RouterLink',props:['to'],template:'<a><slot/></a>'}}}});
  return {wrapper,calls};
}
describe('M12 scoped operations',()=>{
  it('distinguishes no records, filtered results, permission loss and connection failure on refresh',async()=>{
    let state='visible';
    const {wrapper}=setup('7',()=>{
      if(state==='denied')return json({code:'forbidden',message:'private'},403);
      if(state==='network')throw new Error('private');
      if(state==='expired')return json({code:'unauthorized',message:'private'},401);
      return json({items:state==='empty'?[]:[schedule],nextBeforeId:null});
    });
    await flushPromises();
    const search=wrapper.get('input[type=search]');
    await search.setValue('no-such-plan');
    expect(wrapper.text()).toContain('无匹配计划');
    await search.setValue('');
    expect(wrapper.text()).toContain('关键回归');
    expect(wrapper.text()).toContain('触发 #12');
    expect(wrapper.get('.failure time').text()).toMatch(/\.\d{3} UTC[+-]\d{2}:\d{2}/);
    expect(wrapper.get('.failure time').attributes('title')).toBe(failed.items[0].plannedAtUtc);
    const reload=async(next:string)=>{state=next;await wrapper.get('[data-testid=operations-refresh]').trigger('click');await flushPromises();};
    await reload('denied');
    expect(wrapper.text()).not.toContain('关键回归');
    expect(wrapper.text()).toContain('当前账号无权读取');
    await reload('network');
    expect(wrapper.text()).toContain('连接失败');
    expect(wrapper.text()).not.toContain('private');
    await reload('empty');
    expect(wrapper.text()).toContain('尚无定时任务');
    expect(wrapper.text()).not.toContain('无匹配计划');
    await reload('visible');
    expect(wrapper.text()).toContain('关键回归');
    await reload('expired');
    expect(wrapper.text()).toContain('登录已失效');
    expect(wrapper.text()).not.toContain('关键回归');
    expect(wrapper.text()).not.toContain('material-invalid');
  });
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
  it('opens the failed occurrence identity in place and forgets it when access is denied',async()=>{
    const {wrapper,calls}=setup('7');
    await flushPromises();
    await wrapper.get('[data-testid=member-execution] summary').trigger('click');
    await flushPromises();
    expect(calls.some(c=>c.endsWith('/projects/7/execution-access/1'))).toBe(true);
    expect(wrapper.get('[data-testid=member-execution]').text()).toContain('管理权');
    expect(wrapper.text()).not.toContain('internal-secret');
    await wrapper.get('[data-testid=member-execution] summary').trigger('click');
    expect(wrapper.text()).toContain('执行失败');
  });
  it('reads the sixth schedule and sixth history entry and rejects repeated cursors',async()=>{
    let repeat=false;
    const api=createOperations(createAdminClient({token:'test',fetch:async input=>{
      const url=new URL(String(input),'https://example.test');
      const before=url.searchParams.get('beforeId');
      if(url.pathname.endsWith('/schedules'))return json(before?{items:[schedule],nextBeforeId:repeat?'8':null}
        :{items:[12,11,10,9,8].map(id=>({...schedule,id:String(id)})),nextBeforeId:'8'});
      const id=url.pathname.split('/').at(-2);
      if(id!=='7')return json({...failed,scheduleId:id,items:[]});
      return json(before?failed:{...failed,items:[17,16,15,14,13].map(n=>({...failed.items[0],id:String(n),execution:{...failed.items[0].execution,verdict:'passed'}})),nextBeforeId:'13'});
    }}),'1','7',()=>true);
    const data=await api.schedules();
    expect(data.rows).toHaveLength(6);
    expect(data.rows[5]?.history?.failures.map(r=>r.id)).toEqual(['12']);
    repeat=true;
    await expect(api.schedules()).rejects.toThrow();
  });
  it.each(['access','grants'])('clears old grants and explains loss of authorization at %s',async denial=>{
    let denied=false;
    const {wrapper}=setup('7',undefined,false,path=>{
      if(path.endsWith('/access'))return json(denied && denial==='access'?{...currentAccess,capabilities:[]}:currentAccess);
      if(path.endsWith('/publications'))return json({items:[publication],nextCursor:null});
      if(path.endsWith('/grants'))return denied ? json({code:'forbidden',message:'internal-secret'},403)
        : json({...grants,items:[{...grant,state:'active',reason:undefined}]});
    });
    await flushPromises();
    const panel=()=>wrapper.findAll('section').find(part=>part.find('h3').text()==='外部分享风险')!;
    expect(panel().text()).toContain('授权 #42');
    await wrapper.get('input[type=search]').setValue('no-such-grant');
    expect(panel().text()).toContain('未找到匹配的外部授权');
    await wrapper.get('input[type=search]').setValue('');
    denied=true;await wrapper.get('[data-testid=operations-refresh]').trigger('click');await flushPromises();
    expect(panel().text()).toContain('当前账号无权读取');
    expect(panel().text()).not.toContain('授权 #42');
  });
  it.each(['mock.manage','publication.manage'])('isolates external grants when %s is the only remaining permission',async permission=>{
    const ids:string[]=[]; let reads=0;
    const doc={...publication,id:'51',kind:'document',source:{...publication.source,kind:'document'}};
    const api=createOperations(createAdminClient({token:'test',fetch:async input=>{
      const path=new URL(String(input),'https://example.test').pathname;
      if(path.endsWith('/access'))return json(++reads===1?currentAccess:{...currentAccess,capabilities:[permission]});
      if(path.endsWith('/publications'))return json({items:[publication,doc],nextCursor:null});
      const id=path.endsWith('/41/grants')?'41':'51'; ids.push(id);
      if((id==='41')!==(permission==='mock.manage'))return json({code:'forbidden',message:'hidden'},403);
      return json({...grants,items:[{...grant,publicationId:id,state:'active',reason:undefined}]});
    }}),'1','7',()=>true);
    const result=await api.external();
    expect(ids).toEqual(['41','51']);expect(result.limited).toBe(true);
    expect(result.rows.map(row=>row.id)).toEqual([permission==='mock.manage'?'41':'51']);
    expect(JSON.stringify(result)).not.toContain('hidden');
  });
  it('discards a previously allowed page if membership is lost before completing the scan',async()=>{
    let reads=0;
    const api=createOperations(createAdminClient({token:'test',fetch:async input=>{
      const path=new URL(String(input),'https://example.test').pathname;
      if(path.endsWith('/access'))return json(++reads===1?currentAccess:{...currentAccess,member:false,effectiveRole:null,capabilities:[]});
      if(path.endsWith('/publications'))return json({items:[publication],nextCursor:null});
      return json(grants);
    }}),'1','7',()=>true);
    await expect(api.external()).rejects.toMatchObject({status:403,code:'sharing_access_denied',message:'sharing-access-unavailable'});
  });
  it('retains a readable grant but reports the effective download restriction and policy source',async()=>{
    let downloads=false;
    const api=createOperations(createAdminClient({token:'test',fetch:async input=>{
      const path=new URL(String(input),'https://example.test').pathname;
      if(path.endsWith('/access'))return json(currentAccess);
      if(path.endsWith('/publications'))return json({items:[{...publication,kind:'document',enabled:true,source:{...publication.source,kind:'document'}}],nextCursor:null});
      return json({...grants,constraints:{...grants.constraints,externalDownloadAllowed:{value:downloads,source:'workspace'}},
        items:[{...grant,state:'active',purpose:'view',downloadAllowed:true,reason:undefined}]});
    }}),'1','7',()=>true);
    expect((await api.external()).rows[0]!.grants[0]!.download).toMatchObject({original:true,allowed:false,restriction:'download',source:'workspace'});
    downloads=true;
    expect((await api.external()).rows[0]!.grants[0]!.download).toMatchObject({original:true,allowed:true,restriction:'none'});
  });
  it('follows publication, grant, source and audit pages before filtering or counting',async()=>{
    const api=createOperations(createAdminClient({token:'test',fetch:async input=>{
      const url=new URL(String(input),'https://example.test'),path=url.pathname;
      const later=url.searchParams.has('cursor'),seq=[1,2,3,4,5];
      if(path.endsWith('/access'))return json(currentAccess);
      if(path.endsWith('/publications'))return json(later?{items:[publication],nextCursor:null}
        :{items:seq.map(id=>({...publication,id:String(id)})),nextCursor:'p2'});
      if(path.endsWith('/41/grants'))return json(later?{...grants,items:[{...grant,state:'active',reason:undefined}]}
        :{...grants,items:seq.map(id=>({...grant,id:String(id)})),nextCursor:'g2'});
      if(path.endsWith('/grants'))return json({...grants,items:[]});
      if(path.endsWith('/audit'))return json(later?{...audit,access:[],nextCursor:''}
        :{...audit,access:[],collaboration:[],nextCursor:'a2'});
      if(path.endsWith('/sources'))return json([...seq,6].map(n=>({formatVersion:1,id:sourceId.slice(0,-1)+n,moduleId:sourceId,revision:'1',kind:'url',url:'https://example.test/hidden'})));
      const source=url.searchParams.get('sourceId')!;
      if(path.endsWith('/checks'))return json({formatVersion:1,sourceId:source,current:null,latestSuccess:null,latestAttempt:null});
      if(path.endsWith('/failures')){
        const selected=source.endsWith('6'),next=url.searchParams.has('before');
        return json({sourceId:source,nextCursor:selected&&!next?sourceId:null,items:next?[{id:sourceId,revision:'1',state:'failed',createdAtMs:1000}]:[]});
      }
      throw Error('unknown path');
    }}),'1','7',()=>true);
    expect((await api.external()).rows.flatMap(p=>p.grants).map(g=>g.id)).toEqual(['42']);
    expect((await api.changes()).map(r=>r.action)).toEqual(['grant-revoked']);
    expect((await api.synchronization()).rows.flatMap(s=>s.faults).map(f=>f.id)).toEqual([sourceId]);
  });
  it('cancels delivery review without a write and queues the original event once',async()=>{
    const {wrapper,calls}=setup('7',undefined,true);await flushPromises();
    await wrapper.get('[data-testid=delivery-review]').trigger('click');
    await wrapper.get('[data-testid=delivery-cancel]').trigger('click');
    expect(calls.filter(c=>c.startsWith('POST'))).toEqual([]);
    await wrapper.get('[data-testid=delivery-review]').trigger('click');
    await wrapper.get('[data-testid=delivery-confirm]').trigger('click');await flushPromises();
    expect(wrapper.text()).toContain('已重新排队，投递 #2');
    expect(wrapper.get('[data-testid=delivery-review]').attributes('disabled')).toBeDefined();
    expect(calls.filter(c=>c.startsWith('POST'))).toHaveLength(1);
  });
  it('copies only the server and the exact schedule and occurrence identities',async()=>{
    const {wrapper}=setup('7');await flushPromises();
    await wrapper.get('[data-testid=copy-recovery]').trigger('click');await flushPromises();
    const text=(wrapper.get('.handoff input').element as HTMLInputElement).value;
    expect(text.endsWith('/api/v1#apitern-recovery/1/1/7/schedule/7/2/12/1/1')).toBe(true);
    expect(text).not.toMatch(/secret|token|https:\/\/example|hidden-url/);
  });
  it('copies only a server-bound sync recovery location and refuses unsafe bases',async()=>{
    const base='https://control.test/api/v1',check='20000000-0000-4000-8000-000000000002';
    const wrapper=mount(CopyRecovery,{props:{base,workspace:'1',project:'7',kind:'sync',parts:[sourceId,'3',check]},
      global:{plugins:[createAdminI18n().i18n]}});
    await wrapper.get('[data-testid=copy-recovery]').trigger('click');await flushPromises();
    expect((wrapper.get('.handoff input').element as HTMLInputElement).value).toBe(base+'#apitern-recovery/1/1/7/sync/'+sourceId+'/3/'+check);
    for(const unsafe of [base+'?secret=hidden',base+'#other',base.replace('control','user@control')]){
      await wrapper.setProps({base:unsafe});
      expect(wrapper.find('[data-testid=copy-recovery]').exists()).toBe(false);
      expect(wrapper.find('input').exists()).toBe(false);
    }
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

import {afterEach,describe,it,expect} from 'vitest';
import {enableAutoUnmount,flushPromises} from '@vue/test-utils';
import {mountSyncPolicyView,currentAccess,json,policyFixture} from './sync-fixtures.js';
import {AccessPolicySchema} from '../../src/api/collaboration.js';
enableAutoUnmount(afterEach);
const savedPolicy=()=>({...policyFixture(),saved:{formatVersion:1,scope:'project',revision:'8',gitDeadlineMs:30000},effective:{...policyFixture().effective!,savedRevision:'8',policy:{...policyFixture().effective!.policy,gitDeadlineMs:30000},sources:{...policyFixture().effective!.sources,gitDeadlineMs:'project',maxAttempts:'default'}}});
describe('sync policy semantics and authority',()=>{
  it('S09 keeps edits and effective policy together with technical budgets collapsed',async()=>{
    const h=await mountSyncPolicyView();
    const row=h.row('Git 检查总期限');
    expect(row.findAll('td')[0]!.find('input').exists()).toBe(true);
    expect(row.findAll('td')[1]!.text()).toContain('60 秒');
    expect(row.get('details').attributes('open')).toBeUndefined();
    expect(row.get('details').text()).toContain('工作区');
    expect(h.wrapper.get('details.limits').attributes('open')).toBeUndefined();
  });
  it('M05-1 previews explicit overrides and inheritance for the selected synchronization scope',async()=>{
    const h=await mountSyncPolicyView();
    await h.wrapper.get('[data-testid=sync-input-gitDeadlineMs]').setValue('30');
    await h.wrapper.get('[data-testid=sync-inherit-maxAttempts]').trigger('click');
    const diff=h.wrapper.find('[data-testid=sync-changes]');
    expect(diff.exists()).toBe(true);
    expect(diff.text()).toContain('项目 2');
    expect(diff.text()).toContain('30 秒');
    expect(diff.text()).toContain('1 项 → 继承');
    expect(diff.text()).toContain('下一轮检查');
    await h.wrapper.setProps({projectId:'3'});await flushPromises();
    expect(h.wrapper.find('[data-testid=sync-changes]').exists()).toBe(false);
    expect(h.calls.every(c=>c.method==='GET')).toBe(true);
  });
  it('uses workspace management authority and the actual workspace scope without project content requests',async()=>{
    const project=policyFixture();const workspace={...project,saved:project.inherited,inherited:null,effective:{...project.effective!,savedRevision:'4',sources:{...project.effective!.sources,maxAttempts:'default'}}};
    const authority=AccessPolicySchema.parse({revision:1,defaults:{},capabilities:[{code:'sync.manage',mode:'inherit',effective:true,source:'builtin-role',roleFloor:'EDITOR',reason:'builtin-role'}]});
    const h=await mountSyncPolicyView({workspace:true,handler:c=>c.path.endsWith('/access-policy')?json(authority):json(workspace)});expect(h.wrapper.text()).toContain('工作区版本 4');expect(h.wrapper.find('[data-testid="sync-policy-save"]').exists()).toBe(true);expect(h.calls.some(c=>c.path.includes('/projects/'))).toBe(false);expect(h.row('Git 检查总期限').text()).toContain('显式保存');expect(h.row('Git 检查总期限').text()).toContain('不适用');
  });
  it('shows inherited effective values, explicit default, revisions, units and retention scope without raw configuration',async()=>{
    const h=await mountSyncPolicyView();expect(h.wrapper.text()).toContain('Git 检查总期限');
    expect(h.row('Git 检查总期限').text()).toContain('60 秒');expect(h.row('Git 检查总期限').text()).toContain('工作区');
    expect(h.row('总尝试次数').text()).toContain('显式保存');expect(h.wrapper.text()).toContain('版本 7');expect(h.wrapper.text()).toContain('工作区版本 4');
    expect(h.wrapper.text()).toContain('每来源');expect(h.wrapper.text()).toContain('项目／全局');expect(h.wrapper.text()).toContain('轻量回执');expect(h.wrapper.text()).toContain('下一轮检查');
    expect(h.wrapper.text()).toContain('32 MiB');expect(h.primaryConfigurationPre()).toHaveLength(0);expect(h.wrapper.text()).not.toContain('[object Object]');
  });
  it('preserves invalid saved overrides and parent limits without an executable effective fallback',async()=>{
    const h=await mountSyncPolicyView({invalid:true});expect(h.wrapper.text()).toContain('修正');expect(h.wrapper.text()).toContain('SYNC_POLICY_INVALID');
    expect(h.wrapper.text()).toContain('Git 检查总期限');expect(h.row('Git 检查总期限').text()).toContain('120 秒');expect(h.row('Git 检查总期限').text()).toContain('60 秒');expect(h.row('Git 检查总期限').text()).toContain('无有效值');
  });
  it('allows a genuinely delegated EDITOR to save an exact next revision and inherit reset',async()=>{
    const h=await mountSyncPolicyView({handler:c=>c.path.endsWith('/access')?json(currentAccess(['sync.manage'],'EDITOR')):json(c.method==='PUT'?savedPolicy():policyFixture())});
    expect(h.wrapper.find('[data-testid="sync-policy-save"]').exists()).toBe(true);
    await h.wrapper.get('[data-testid="sync-input-gitDeadlineMs"]').setValue('30');await h.wrapper.get('[data-testid="sync-inherit-maxAttempts"]').trigger('click');await h.wrapper.get('[data-testid="sync-policy-save"]').trigger('click');await flushPromises();
    expect(h.calls.find(c=>c.method==='PUT')?.body).toEqual({formatVersion:1,intentId:expect.any(String),expectedRevision:'7',policy:{formatVersion:1,scope:'project',revision:'8',gitDeadlineMs:30000}});
  });
  it('hides write controls under explicit deny and never reads content for NONE',async()=>{
    const denied=await mountSyncPolicyView({access:currentAccess(['sync.check'],'EDITOR')});expect(denied.wrapper.text()).toContain('Git 检查总期限');expect(denied.wrapper.find('[data-testid="sync-policy-save"]').exists()).toBe(false);
    const none=await mountSyncPolicyView({access:currentAccess([],null)});expect(none.wrapper.text()).toContain('无项目内容读取权限');expect(none.calls.some(c=>c.path.endsWith('/sync/policy'))).toBe(false);
  });
  it('preserves rejected parent or cross-budget drafts with readable English reasons from server authority',async()=>{
    const h=await mountSyncPolicyView({locale:'en',handler:c=>c.path.endsWith('/access')?json(currentAccess()):c.method==='PUT'?json({code:'SYNC_POLICY_INVALID',message:'opaque'},400):json(policyFixture())});expect(h.wrapper.text()).toContain('Git check deadline');expect(h.wrapper.find('[data-testid="sync-input-gitDeadlineMs"]').exists()).toBe(true);
    await h.wrapper.get('[data-testid="sync-input-gitDeadlineMs"]').setValue('180');await h.wrapper.get('[data-testid="sync-policy-save"]').trigger('click');await flushPromises();expect(h.wrapper.text()).toContain('parent');expect((h.wrapper.get('[data-testid="sync-input-gitDeadlineMs"]').element as HTMLInputElement).value).toBe('180');
    await h.wrapper.get('[data-testid="sync-input-gitDeadlineMs"]').setValue('30');await h.wrapper.get('[data-testid="sync-input-maxSourceBytes"]').setValue('16');await h.wrapper.get('[data-testid="sync-input-maxCompareInputBytes"]').setValue('8');await h.wrapper.get('[data-testid="sync-policy-save"]').trigger('click');await flushPromises();expect(h.wrapper.text()).toContain('budget');expect(h.calls.filter(c=>c.method==='PUT')).toHaveLength(2);expect(h.row('Git check deadline').text()).toContain('60 seconds');
  });
  it('requires explicit conflict reload and never resubmits a changed intent automatically',async()=>{
    const h=await mountSyncPolicyView({handler:c=>c.path.endsWith('/access')?json(currentAccess()):c.method==='PUT'?json({code:'SYNC_POLICY_REVISION_CHANGED',message:'opaque'},409):json(policyFixture())});
    expect(h.wrapper.find('[data-testid="sync-policy-save"]').exists()).toBe(true);await h.wrapper.get('[data-testid="sync-input-gitDeadlineMs"]').setValue('30');await h.wrapper.get('[data-testid="sync-policy-save"]').trigger('click');await flushPromises();expect(h.wrapper.text()).toContain('版本已变化');expect(h.wrapper.get('[data-testid="sync-policy-save"]').attributes('disabled')).toBeDefined();await h.wrapper.get('[data-testid="sync-policy-reload"]').trigger('click');await flushPromises();expect(h.calls.filter(c=>c.method==='PUT')).toHaveLength(1);expect((h.wrapper.get('[data-testid="sync-input-gitDeadlineMs"]').element as HTMLInputElement).value).toBe('30');
  });
  it('clears scope state synchronously and discards an old successful read',async()=>{
    let release!:(r:Response)=>void;const late=new Promise<Response>(r=>release=r);const h=await mountSyncPolicyView({handler:c=>c.path.endsWith('/access')?json(currentAccess()):c.path.includes('/projects/2/')?late:json({code:'forbidden',message:'opaque'},403)});
    expect(h.calls.some(c=>c.path==='/api/v1/workspaces/1/projects/2/sync/policy')).toBe(true);await h.wrapper.setProps({projectId:'3'});await flushPromises();expect(h.wrapper.text()).toContain('权限');release(json(policyFixture()));await flushPromises();expect(h.wrapper.text()).not.toContain('Git 检查总期限');expect(h.wrapper.find('[data-testid="sync-policy-save"]').exists()).toBe(false);
  });
  it('locks an uncertain write and retries exactly the original policy intent',async()=>{
    let writes=0;const h=await mountSyncPolicyView({handler:c=>c.path.endsWith('/access')?json(currentAccess()):c.method==='PUT'?(writes++===0?Promise.reject(new Error('connection lost')):json({...savedPolicy(),saved:{...savedPolicy().saved,maxAttempts:1},effective:{...savedPolicy().effective,sources:{...savedPolicy().effective.sources,maxAttempts:'project'}}})):json(policyFixture())});
    expect(h.wrapper.find('[data-testid="sync-policy-save"]').exists()).toBe(true);await h.wrapper.get('[data-testid="sync-input-gitDeadlineMs"]').setValue('30');await h.wrapper.get('[data-testid="sync-policy-save"]').trigger('click');await flushPromises();expect(h.wrapper.text()).toContain('结果未确定');expect(h.wrapper.get('[data-testid="sync-input-gitDeadlineMs"]').attributes('disabled')).toBeDefined();await h.wrapper.get('[data-testid="sync-policy-retry"]').trigger('click');await flushPromises();const writesMade=h.calls.filter(c=>c.method==='PUT');expect(writesMade).toHaveLength(2);expect(writesMade[1]!.body).toEqual(writesMade[0]!.body);expect(h.wrapper.text()).toContain('版本 8');expect(h.wrapper.text()).not.toContain('结果未确定');expect(h.wrapper.get('[data-testid="sync-input-gitDeadlineMs"]').attributes('disabled')).toBeUndefined();
  });
});
describe('T13 fix1 current authority and write ownership',()=>{
  it('fix1 keeps strict success visible while another active attempt settles after the latest result was unknown',async()=>{
    let releaseFirst!:(r:Response)=>void,releaseSecond!:(r:Response)=>void,rejectThird!:(e:Error)=>void,writes=0,committed=false;
    const first=new Promise<Response>(resolve=>releaseFirst=resolve),second=new Promise<Response>(resolve=>releaseSecond=resolve),third=new Promise<Response>((_,reject)=>rejectThird=reject);
    const saved=()=>({...savedPolicy(),saved:{...savedPolicy().saved,maxAttempts:1},effective:{...savedPolicy().effective,sources:{...savedPolicy().effective.sources,maxAttempts:'project'}}});
    const h=await mountSyncPolicyView({handler:c=>c.path.endsWith('/access')?json(currentAccess()):c.method==='PUT'?(++writes===1?first:writes===2?second:third):json(committed?saved():policyFixture())});
    await h.wrapper.get('[data-testid="sync-input-gitDeadlineMs"]').setValue('30');await h.wrapper.get('[data-testid="sync-policy-save"]').trigger('click');await flushPromises();
    for(let i=0;i<2;i++){await h.wrapper.setProps({projectId:'3'});await flushPromises();await h.wrapper.setProps({projectId:'2'});await flushPromises();await h.wrapper.get('[data-testid="sync-policy-retry"]').trigger('click');await flushPromises();}
    expect(writes).toBe(3);const bodies=h.calls.filter(c=>c.method==='PUT').map(c=>c.body);expect(bodies[1]).toEqual(bodies[0]);expect(bodies[2]).toEqual(bodies[0]);rejectThird(new Error('latest result unknown'));await flushPromises();expect(h.wrapper.text()).toContain('结果未确定');committed=true;releaseFirst(json(saved()));await flushPromises();expect(h.wrapper.text()).toContain('保存已确认');expect(h.wrapper.text()).not.toContain('结果未确定');expect(h.wrapper.get('[data-testid="sync-policy-save"]').attributes('disabled')).toBeDefined();expect(h.wrapper.text()).toContain('版本 7');
    releaseSecond(json({code:'forbidden',message:'opaque'},403));await flushPromises();expect(h.wrapper.text()).toContain('保存已确认');expect(h.wrapper.get('[data-testid="sync-policy-save"]').attributes('disabled')).toBeDefined();await h.wrapper.get('[data-testid="sync-policy-reload"]').trigger('click');await flushPromises();expect(h.wrapper.text()).toContain('版本 8');expect(writes).toBe(3);
  });
  it.each(['unknown','known-reject'] as const)('fix1 retains the original intent when the newer retry is forbidden until the older attempt settles as %s',async(olderResult)=>{
    let resolveFirst!:(r:Response)=>void,rejectFirst!:(e:Error)=>void,writes=0;const first=new Promise<Response>((resolve,reject)=>{resolveFirst=resolve;rejectFirst=reject;});const committed=()=>({...savedPolicy(),saved:{...savedPolicy().saved,maxAttempts:1},effective:{...savedPolicy().effective,sources:{...savedPolicy().effective.sources,maxAttempts:'project'}}});
    const h=await mountSyncPolicyView({handler:c=>c.path.endsWith('/access')?json(currentAccess()):c.method==='PUT'?(++writes===1?first:writes===2?json({code:'forbidden',message:'opaque'},403):json(committed())):json(policyFixture())});
    await h.wrapper.get('[data-testid="sync-input-gitDeadlineMs"]').setValue('30');await h.wrapper.get('[data-testid="sync-policy-save"]').trigger('click');await flushPromises();const original=h.calls.find(c=>c.method==='PUT')!.body;await h.wrapper.setProps({projectId:'3'});await flushPromises();await h.wrapper.setProps({projectId:'2'});await flushPromises();await h.wrapper.get('[data-testid="sync-policy-retry"]').trigger('click');await flushPromises();expect(writes).toBe(2);expect(h.calls.filter(c=>c.method==='PUT')[1]!.body).toEqual(original);
    await h.wrapper.setProps({projectId:'3'});await flushPromises();await h.wrapper.setProps({projectId:'2'});await flushPromises();expect(h.wrapper.get('[data-testid="sync-policy-save"]').attributes('disabled')).toBeDefined();
    if(olderResult==='unknown'){rejectFirst(new Error('older response lost'));await flushPromises();expect(h.wrapper.get('[data-testid="sync-policy-save"]').attributes('disabled')).toBeDefined();expect(h.wrapper.text()).toContain('结果未确定');await h.wrapper.get('[data-testid="sync-policy-retry"]').trigger('click');await flushPromises();expect(h.calls.filter(c=>c.method==='PUT')[2]!.body).toEqual(original);}
    else{resolveFirst(json({code:'forbidden',message:'opaque'},403));await flushPromises();expect(h.wrapper.get('[data-testid="sync-policy-save"]').attributes('disabled')).toBeUndefined();await h.wrapper.get('[data-testid="sync-input-gitDeadlineMs"]').setValue('30');await h.wrapper.get('[data-testid="sync-policy-save"]').trigger('click');await flushPromises();expect(h.calls.filter(c=>c.method==='PUT')[2]!.body.intentId).not.toBe(original.intentId);}
    expect(writes).toBe(3);expect(h.wrapper.text()).toContain('版本 8');
  });
  it.each(['NONE','403'] as const)('fix1 removes same-scope policy authority after reload returns %s and restores the preserved draft only after fresh authorization',async(mode)=>{
    let accessReads=0,recovered=false;const h=await mountSyncPolicyView({handler:c=>c.path.endsWith('/access')?(accessReads++===0||recovered?json(currentAccess()):mode==='NONE'?json(currentAccess([],null)):json({code:'forbidden',message:'opaque'},403)):c.method==='PUT'?json({code:'SYNC_POLICY_REVISION_CHANGED',message:'opaque'},409):json(policyFixture())});
    expect(h.wrapper.text()).toContain('Git 检查总期限');await h.wrapper.get('[data-testid="sync-input-gitDeadlineMs"]').setValue('30');await h.wrapper.get('[data-testid="sync-policy-save"]').trigger('click');await flushPromises();await h.wrapper.get('[data-testid="sync-policy-reload"]').trigger('click');await flushPromises();
    expect(accessReads).toBe(2);expect(h.wrapper.text()).toContain(mode==='NONE'?'无项目内容读取权限':'当前权限');expect(h.wrapper.text()).not.toContain('Git 检查总期限');expect(h.wrapper.find('[data-testid="sync-policy-save"]').exists()).toBe(false);
    recovered=true;await h.wrapper.get('[data-testid="sync-policy-reload"]').trigger('click');await flushPromises();expect((h.wrapper.get('[data-testid="sync-input-gitDeadlineMs"]').element as HTMLInputElement).value).toBe('30');expect(h.calls.filter(c=>c.method==='PUT')).toHaveLength(1);
  });
  it('fix1 revokes policy write authority on a current forbidden save without discarding its draft',async()=>{
    let recovered=false,lost=false;const h=await mountSyncPolicyView({handler:c=>c.path.endsWith('/access')?json(lost&&!recovered?currentAccess(['sync.check'],'EDITOR'):currentAccess()):c.method==='PUT'?(lost=true,json({code:'project_forbidden',message:'opaque'},403)):json(policyFixture())});
    await h.wrapper.get('[data-testid="sync-input-gitDeadlineMs"]').setValue('30');await h.wrapper.get('[data-testid="sync-policy-save"]').trigger('click');await flushPromises();expect(h.wrapper.text()).toContain('权限');expect(h.wrapper.find('[data-testid="sync-policy-save"]').exists()).toBe(false);expect(h.wrapper.text()).not.toContain('Git 检查总期限');
    recovered=true;await h.wrapper.get('[data-testid="sync-policy-reload"]').trigger('click');await flushPromises();expect((h.wrapper.get('[data-testid="sync-input-gitDeadlineMs"]').element as HTMLInputElement).value).toBe('30');
  });
  it('fix1 hides current policy during a pending same-scope authority revalidation',async()=>{
    let reads=0,release!:(r:Response)=>void;const pendingAccess=new Promise<Response>(r=>release=r);const h=await mountSyncPolicyView({handler:c=>c.path.endsWith('/access')?(reads++===0?json(currentAccess()):pendingAccess):c.method==='PUT'?json({code:'SYNC_POLICY_REVISION_CHANGED',message:'opaque'},409):json(policyFixture())});
    await h.wrapper.get('[data-testid="sync-input-gitDeadlineMs"]').setValue('30');await h.wrapper.get('[data-testid="sync-policy-save"]').trigger('click');await flushPromises();await h.wrapper.get('[data-testid="sync-policy-reload"]').trigger('click');await flushPromises();expect(reads).toBe(2);expect(h.wrapper.text()).not.toContain('Git 检查总期限');release(json(currentAccess()));await flushPromises();expect((h.wrapper.get('[data-testid="sync-input-gitDeadlineMs"]').element as HTMLInputElement).value).toBe('30');
  });
  it('fix1 keeps an unknown original intent while current authority is rejected and explicitly restored',async()=>{
    let reads=0,writes=0,recovered=false;const committed=()=>({...savedPolicy(),saved:{...savedPolicy().saved,maxAttempts:1},effective:{...savedPolicy().effective,sources:{...savedPolicy().effective.sources,maxAttempts:'project'}}});
    const h=await mountSyncPolicyView({handler:c=>c.path.endsWith('/access')?(reads++===0||recovered?json(currentAccess()):json({code:'forbidden',message:'opaque'},403)):c.method==='PUT'?(++writes===1?Promise.reject(new Error('original result unknown')):json(committed())):json(policyFixture())});
    await h.wrapper.get('[data-testid="sync-input-gitDeadlineMs"]').setValue('30');await h.wrapper.get('[data-testid="sync-policy-save"]').trigger('click');await flushPromises();expect(h.wrapper.text()).toContain('结果未确定');const original=h.calls.find(c=>c.method==='PUT')!.body;await h.wrapper.get('[data-testid="sync-policy-reload"]').trigger('click');await flushPromises();expect(reads).toBe(2);expect(h.wrapper.text()).not.toContain('Git 检查总期限');expect(h.wrapper.find('[data-testid="sync-policy-retry"]').exists()).toBe(false);expect(writes).toBe(1);
    recovered=true;await h.wrapper.get('[data-testid="sync-policy-reload"]').trigger('click');await flushPromises();expect((h.wrapper.get('[data-testid="sync-input-gitDeadlineMs"]').element as HTMLInputElement).value).toBe('30');expect(h.wrapper.get('[data-testid="sync-policy-save"]').attributes('disabled')).toBeDefined();await h.wrapper.get('[data-testid="sync-policy-retry"]').trigger('click');await flushPromises();expect(h.calls.filter(c=>c.method==='PUT')[1]!.body).toEqual(original);expect(h.wrapper.text()).toContain('版本 8');
  });
  it.each(['forbidden','succeeded'] as const)('fix1 keeps newer retry ownership when the old attempt is %s across mounted A/B/A scopes',async(result)=>{
    let releaseFirst!:(r:Response)=>void,rejectRetry!:(e:Error)=>void,writes=0,committed=false;const first=new Promise<Response>(r=>releaseFirst=r),retry=new Promise<Response>((_,r)=>rejectRetry=r);
    const committedPolicy=()=>({...savedPolicy(),saved:{...savedPolicy().saved,maxAttempts:1},effective:{...savedPolicy().effective,sources:{...savedPolicy().effective.sources,maxAttempts:'project'}}});
    const laterPolicy=()=>({...committedPolicy(),saved:{...committedPolicy().saved,revision:'9',gitDeadlineMs:20000},effective:{...committedPolicy().effective,savedRevision:'9',policy:{...committedPolicy().effective.policy,gitDeadlineMs:20000}}});
    const h=await mountSyncPolicyView({handler:c=>c.path.endsWith('/access')?json(currentAccess()):c.method==='PUT'?(++writes===1?first:writes===2?retry:json(committedPolicy())):json(committed?laterPolicy():policyFixture())});
    await h.wrapper.get('[data-testid="sync-input-gitDeadlineMs"]').setValue('30');await h.wrapper.get('[data-testid="sync-policy-save"]').trigger('click');await flushPromises();expect(writes).toBe(1);await h.wrapper.setProps({projectId:'3'});await flushPromises();await h.wrapper.setProps({projectId:'2'});await flushPromises();await h.wrapper.get('[data-testid="sync-policy-retry"]').trigger('click');await flushPromises();expect(writes).toBe(2);const original=h.calls.filter(c=>c.method==='PUT')[0]!.body;expect(h.calls.filter(c=>c.method==='PUT')[1]!.body).toEqual(original);
    committed=result==='succeeded';releaseFirst(result==='succeeded'?json(committedPolicy()):json({code:'forbidden',message:'opaque'},403));await flushPromises();await h.wrapper.setProps({projectId:'3'});await flushPromises();await h.wrapper.setProps({projectId:'2'});await flushPromises();expect(h.wrapper.get('[data-testid="sync-policy-save"]').attributes('disabled')).toBeDefined();expect(writes).toBe(2);
    rejectRetry(new Error('retry response lost'));await flushPromises();
    if(result==='succeeded'){expect(h.wrapper.text()).toContain('保存已确认');expect(h.wrapper.text()).not.toContain('结果未确定');expect(h.wrapper.text()).toContain('版本 9');expect(h.wrapper.get('[data-testid="sync-policy-save"]').attributes('disabled')).toBeDefined();await h.wrapper.get('[data-testid="sync-policy-reload"]').trigger('click');await flushPromises();expect(h.wrapper.text()).toContain('版本 9');expect(writes).toBe(2);}
    else{expect(h.wrapper.text()).toContain('结果未确定');await h.wrapper.get('[data-testid="sync-policy-retry"]').trigger('click');await flushPromises();expect(writes).toBe(3);expect(h.calls.filter(c=>c.method==='PUT')[2]!.body).toEqual(original);expect(h.wrapper.text()).toContain('版本 8');}
    expect(h.wrapper.get('[data-testid="sync-policy-save"]').attributes('disabled')).toBeUndefined();
  });
});

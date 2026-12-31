// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { enableAutoUnmount, mount, flushPromises } from '@vue/test-utils';
import CollaborationPanel from '../../../src/renderer/src/components/online/CollaborationPanel.vue';
import { createCollaborationStore } from '../../../src/renderer/src/stores/collaboration.js';
import { context, port, publication, grant, server, source } from './collaboration-fixtures.js';
import { createI18nInstance } from '../../../src/renderer/src/i18n/index.js';
enableAutoUnmount(afterEach);
const receiptIntent = '40000000-0000-4000-8000-000000000312';
async function pendingPublication(path: 'confirm' | 'auto' | 'reconcile' | 'directory', refusedByHost = false) {
  const api = port(), store = createCollaborationStore(api);
  await store.activate(context);
  if (path === 'reconcile') {
    store.pending = [{ command: 'publication', intentId: receiptIntent, target: 'b'.repeat(64), startedAt: 1970000000000 }];
  } else {
    await store.selectOnline({ title: 'Test', includeEvidence: false, source: { kind: 'server-report', jobId: '40' } });
  }
  const operation = path === 'reconcile' ? 'reconcile-publication' : 'confirm-publication';
  let finish!: () => void;
  const waiting = new Promise<void>(resolve => { finish = resolve; });
  api.override(async input => {
    if (input.operation === (path === 'directory' ? 'publications' : operation)) {
      await waiting;
      if (refusedByHost) throw new Error('collaboration-source-changed');
      if (path === 'auto' || path === 'reconcile') {
        return { stage: 'publication-reconciled', receipt: { publicationIntentId: receiptIntent,
          state: 'committed', publicationId: '41', candidateDigest: 'b'.repeat(64) } };
      }
    }
    if (input.operation === 'read-publication') throw new Error('forbidden');
  });
  const pending = path === 'reconcile' ? store.reconcile('publication', receiptIntent) : store.confirmPublication();
  await flushPromises();
  expect(store.publishing).toBe(true);
  expect(api.calls.at(-1)?.operation).toBe(path === 'directory' ? 'publications' : operation);
  return { api, store, pending, finish, operation };
}
it.each([
  ['confirm', 'visible'], ['auto', 'visible'], ['reconcile', 'visible'], ['directory', 'visible'],
  ['confirm', 'hidden'], ['auto', 'hidden'], ['reconcile', 'hidden'],
  ['confirm', 'host'], ['reconcile', 'host'],
] as const)('CO-14 delayed %s cannot restore a forbidden receipt or body (%s)', async (path, mode) => {
  const { api, store, pending, finish, operation } = await pendingPublication(path, mode === 'host');
  await expect(store.readPublication('41')).rejects.toThrow('forbidden');
  if (mode === 'hidden') await store.close();
  finish();
  if (mode === 'host') await expect(pending).rejects.toThrow('collaboration-source-changed');
  else await pending;
  await flushPromises();
  expect.soft(store.result).toBeNull();
  expect.soft(store.publication).toBeNull();
  expect.soft(store.error).toBe('forbidden');
  expect(store.publishing).toBe(false);
  expect(store.busy).toBe(false);
  if (mode === 'hidden') {
    api.override(() => undefined);
    await store.activate(context);
    expect.soft(api.calls.filter(input => input.operation === 'read-publication')).toHaveLength(1);
    expect.soft(store.result).toBeNull();
  }
  expect(api.calls.filter(input => input.operation === operation)).toHaveLength(1);
});
it.each(['confirm', 'reconcile'] as const)('CO-14 delayed %s keeps a receipt when only an unrelated publication is denied', async path => {
  const { store, pending, finish } = await pendingPublication(path);
  store.publications.push({ ...store.publications[0]!, id: '43' });
  await expect(store.readPublication('43')).rejects.toThrow('forbidden');
  finish(); await pending;
  expect(store.result).toMatchObject(path === 'confirm'
    ? { stage: 'published', publication: { id: '41' } }
    : { stage: 'publication-reconciled', receipt: { publicationId: '41' } });
});
it.each(['confirm', 'reconcile'] as const)('CO-14 delayed %s cannot cross project activation even with the same publication number', async path => {
  const { store, pending, finish } = await pendingPublication(path);
  const other = { ...context, scope: { ...context.scope, projectId: '57' } };
  await store.activate(other);
  finish(); await pending;
  expect(store.context).toEqual(other);
  expect(store.result).toBeNull();
  expect(store.publication).toBeNull();
  expect(store.publications[0]?.id).toBe('41');
});
async function publishedPanel(withGrant: boolean) {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance();
  await store.selectLocal(context, source, 'Test');
  await store.confirmUpload(); await store.confirmPublication();
  expect(store.result?.stage).toBe('published');
  if (withGrant) {
    await store.loadGrants('41');
    await store.createGrant('external', 60000, false);
    expect(store.availableGrantId).toBe('42');
  }
  const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } });
  expect(view.get('[data-testid=fixed-content]').text()).toContain('Selected safe report');
  const click = async (id: string) => { await view.get('[data-testid=' + id + ']').trigger('click'); await flushPromises(); };
  return { api, store, view, click };
}
it.each(['copy-member', 'read-publication'] as const)('CO-07 denies the displayed grant and fixed content after a forbidden %s', async operation => {
  const { api, store, view, click } = await publishedPanel(true);
  const row = store.grants[0]!;
  expect(view.get('[data-testid=copy-grant]').attributes('disabled')).toBeUndefined();
  api.override(input => { if (input.operation === operation) throw new Error('forbidden'); });
  await click(operation);
  expect(api.calls.at(-1)).toMatchObject({ operation, input: { publicationId: '41' } });
  expect(store.error).toBe('forbidden');
  expect.soft(view.find('[data-testid=fixed-content]').exists()).toBe(false);
  expect.soft(store.publication).toBeNull();
  expect.soft(store.result).toBeNull();
  expect.soft(store.availableGrantId).toBe('');
  expect.soft(store.grants).toHaveLength(0);
  expect.soft(view.find('[data-testid=copy-grant]:enabled').exists()).toBe(false);
  await store.grantCommand('copy', row);
  expect(api.calls.filter(input => input.operation === 'copy-grant')).toHaveLength(0);
});
it.each(['copy-member', 'read-publication'] as const)('CO-14 removes the just-published receipt after a forbidden %s', async operation => {
  const { api, store, view, click } = await publishedPanel(false);
  expect(view.get('header .notice .mono').text()).toContain('41');
  api.override(input => { if (input.operation === operation) throw new Error('forbidden'); });
  await click(operation);
  expect(store.error).toBe('forbidden');
  expect.soft(store.publication).toBeNull();
  expect.soft(view.find('header .notice .mono').exists()).toBe(false);
  expect(store.result).toBeNull();
});
it('CO-07 does not restore a denied publication from its delayed grants request', async () => {
  const { api, store, click } = await publishedPanel(false);
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  api.override(input => {
    if (input.operation === 'grants') return pending;
    if (input.operation === 'read-publication') throw new Error('forbidden');
  });
  await click('manage-grants');
  expect(api.calls.slice(-2).map(input => input.operation)).toEqual(['grants', 'read-publication']);
  expect(store.error).toBe('forbidden');
  finish(); await flushPromises();
  expect(store.grants).toHaveLength(0);
  expect(store.grantConstraints).toBeNull();
  expect(store.result).toBeNull();
});
it('CO-07 drops a late same-copy read after a member link denial and permits a new authorized read', async () => {
  const { api, store, view, click } = await publishedPanel(true);
  let reject!: (reason: Error) => void, finish!: () => void;
  const denial = new Promise<void>((_, no) => { reject = no; });
  const pending = new Promise<void>(resolve => { finish = resolve; });
  api.override(input => input.operation === 'copy-member' ? denial : input.operation === 'read-publication' ? pending : undefined);
  await click('copy-member');
  await click('read-publication');
  reject(new Error('forbidden')); await flushPromises();
  finish(); await flushPromises();
  expect(store.availableGrantId).toBe('');
  expect(view.find('[data-testid=fixed-content]').exists()).toBe(false);
  api.override(() => undefined);
  await click('read-publication');
  expect(store.publication?.id).toBe('41');
  expect(store.availableGrantId).toBe('');
});
it('CO-07 does not clear a different publication or its key on a delayed member link refusal', async () => {
  const { api, store, click } = await publishedPanel(false);
  let reject!: (reason: Error) => void;
  const denial = new Promise<void>((_, no) => { reject = no; });
  api.override(input => {
    if (input.operation === 'copy-member') return denial;
    if (input.operation === 'read-publication') return { stage: 'publication', publication: { ...publication(), id: '43' } };
    if (input.operation === 'create-grant') return { stage: 'grant', grant: { ...grant(), publicationId: '43', id: '44' }, keyAvailable: true };
  });
  await click('copy-member');
  store.publications.push({ ...store.publications[0]!, id: '43' });
  await store.readPublication('43'); await store.loadGrants('43'); await store.createGrant('external', 60000, false);
  expect(store.availableGrantId).toBe('44');
  reject(new Error('forbidden')); await flushPromises();
  expect(store.publication?.id).toBe('43');
  expect(store.availableGrantId).toBe('44');
  expect(store.result).toMatchObject({ stage: 'grant', grant: { id: '44' } });
  expect(store.error).toBe('');
});
async function memberUploadPanel() {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance();
  i18n.global.locale.value = 'zh-CN';
  await store.activate(context);
  const copy = publication();
  store.publication = { ...copy, source: { ...copy.source, kind: 'member-history', uploadId: '122' } };
  const view = mount(CollaborationPanel, { attachTo: document.body, props: { collaboration: store }, global: { plugins: [i18n] } });
  const click = async (id: string) => { await view.get('[data-testid=' + id + ']').trigger('click'); await flushPromises(); };
  return { api, store, view, click };
}
it.each([
  ['run', 'b'.repeat(64), true], ['run', 'short', false], ['stress', 'b'.repeat(64), false],
] as const)('CO-06 exposes a local lookup only for a run with a complete digest (%s, %s)', async (category, digest, expected) => {
  const { api, store, view, click } = await memberUploadPanel();
  const copy = publication(), artifact = copy.artifact;
  if (artifact.kind !== 'report') throw new Error('fixture');
  artifact.source.digest = digest;
  artifact.report.sourceCategory = category;
  if (category === 'run') delete artifact.report.stress;
  store.publication = copy;
  api.override(input => input.operation === 'read-history' ? { stage: 'history-body', history: { ...input.input, artifact } } : undefined);
  await click('origin-upload');
  const lookup = view.get('[data-testid=member-upload]').find('input[readonly]');
  expect(lookup.exists()).toBe(expected);
  if (expected) expect((lookup.element as HTMLInputElement).value).toBe('apitern-run:' + digest);
});
it.each(['open', 'pending'] as const)('CO-06 clears member upload (%s) after the history filter is forbidden', async state => {
  const { api, store, view, click } = await memberUploadPanel();
  let finish!: () => void;
  const waiting = new Promise<void>(resolve => { finish = resolve; });
  api.override(input => {
    if (input.operation === 'read-history' && state === 'pending') return waiting;
    if (input.operation === 'history') throw new Error('forbidden');
  });
  await click('origin-upload');
  expect(api.calls.at(-1)).toMatchObject({ operation: 'read-history', input: { id: '122' } });
  if (state === 'open') expect(view.get('[data-testid=member-upload]').text()).toContain('122');
  await click('history-filter');
  expect(store.historyState).toBe('denied');
  finish(); await flushPromises();
  expect(view.find('[data-testid=member-upload]').exists()).toBe(false);
  expect(store.history).toEqual([]);
  expect(store.historyBody).toBeNull();
  expect(store.historyCursor).toBeNull();
  expect(store.publication?.id).toBe('41');
});
it.each(['open', 'pending'] as const)('CO-06 clears shared detail (%s) when reading the member upload is forbidden', async state => {
  const { api, store, view, click } = await memberUploadPanel();
  await click('history-next');
  expect(store.historyParents).toHaveLength(1);
  let finish!: () => void;
  const waiting = new Promise<void>(resolve => { finish = resolve; });
  api.override(input => {
    if (input.operation !== 'read-history') return;
    if (input.input.id === '122') throw new Error('forbidden');
    if (state === 'pending') return waiting;
  });
  await click('history-read');
  expect(api.calls.at(-1)).toMatchObject({ operation: 'read-history', input: { id: '40' } });
  if (state === 'open') expect(view.get('.history-detail').text()).toContain('Selected safe report');
  await click('origin-upload');
  finish(); await flushPromises();
  expect(view.get('[data-testid=fixed-content]').text()).toContain('无权');
  expect.soft(view.find('.history-detail').exists()).toBe(false);
  expect.soft(store.historyBody).toBeNull();
  expect.soft(store.history).toHaveLength(0);
  expect.soft(store.historyParents).toEqual([]);
  expect.soft(store.historyCursor).toBeNull();
  expect(store.historyState).toBe('denied');
});
it('CO-06 drops the open upload when a history row is forbidden and allows a fresh history read', async () => {
  const { api, store, view, click } = await memberUploadPanel();
  await click('origin-upload');
  expect(view.get('[data-testid=member-upload]').text()).toContain('122');
  api.override(input => { if (input.operation === 'read-history') throw new Error('forbidden'); });
  await click('history-read');
  expect(view.find('[data-testid=member-upload]').exists()).toBe(false);
  expect(store.historyState).toBe('denied');
  expect(store.history).toEqual([]);
  api.override(() => undefined);
  await click('history-filter');
  expect(store.historyState).toBe('loaded');
  await click('history-read');
  expect(view.get('.history-detail').text()).toContain('Selected safe report');
  expect(view.find('[data-testid=member-upload]').exists()).toBe(false);
});
it.each(['revoke', 'rotate'] as const)('C14 disables grant copy after a forbidden %s', async command => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance();
  await store.activate(context);
  await store.loadGrants('41');
  await store.createGrant('external', 60000, false);
  const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } });
  const copy = view.get('[data-testid=copy-grant]');
  expect(copy.attributes('disabled')).toBeUndefined();
  expect(store.availableGrantId).toBe('42');
  api.override(input => { if (input.operation === command + '-grant') throw new Error('forbidden'); });
  await view.get('[data-testid=' + command + '-grant]').trigger('click'); await flushPromises();
  expect(Number(document.querySelector<HTMLElement>('[data-testid=dialog-confirm]')?.closest<HTMLElement>(".ant-modal-wrap")?.style.zIndex)).toBeGreaterThan(1050);
  document.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!.click(); await flushPromises();
  expect(api.calls.at(-1)).toMatchObject({ operation: command + '-grant', input: { grantId: '42' } });
  expect(store.error).toBe('forbidden');
  expect.soft(store.availableGrantId).toBe('');
  expect.soft(copy.attributes('disabled')).toBeDefined();
  await copy.trigger('click'); await flushPromises();
  await store.grantCommand('copy', store.grants[0]!);
  expect(api.calls.filter(row => row.operation === 'copy-grant')).toHaveLength(0);
});
it('CO-14 removes a restored receipt when the next directory read is forbidden', async () => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance();
  await store.activate(context);
  await store.selectOnline({ title: 'Test', includeEvidence: false, source: { kind: 'server-report', jobId: '40' } });
  let finish!: () => void;
  const waiting = new Promise<void>(resolve => { finish = resolve; });
  api.override(input => input.operation === 'confirm-publication' ? waiting : undefined);
  const submitting = store.confirmPublication();
  await store.close(); finish(); await submitting;
  expect(store.result).toBeNull();
  await store.activate(context);
  expect(api.calls.filter(row => row.operation === 'read-publication')).toHaveLength(1);
  expect(store.result?.stage).toBe('published');
  const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } });
  expect(view.get('header .notice .mono').text()).toContain('41');
  api.override(input => { if (input.operation === 'publications') throw new Error('forbidden'); });
  await view.get('[data-testid=load-publications]').trigger('click'); await flushPromises();
  expect(store.publicationState).toBe('denied');
  expect.soft(view.find('header .notice .mono').exists()).toBe(false);
  expect(store.result).toBeNull();
});
it('CO-14 clears the receipt when the first access check after a local publication is forbidden', async () => {
  const api = port(), store = createCollaborationStore(api);
  await store.selectLocal(context, source, 'Test');
  await store.confirmUpload();
  api.override(input => { if (input.operation === 'access') throw new Error('forbidden'); });
  await store.confirmPublication();
  expect(store.error).toBe('forbidden');
  expect(store.result).toBeNull();
  expect(store.publication).toBeNull();
  expect(api.calls.map(row => row.operation)).toEqual(['preview-local', 'confirm-upload', 'confirm-publication', 'access']);
});
it.each(['access', 'publications', 'downgrade'] as const)('CO-14 removes the published copy and receipt after %s refusal or permission change', async reason => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance();
  store.visible = true;
  await store.selectLocal(context, source, 'Test');
  await store.confirmUpload(); await store.confirmPublication();
  const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } });
  expect(store.result?.stage).toBe('published');
  expect(view.get('header .notice .mono').text()).toContain('41');
  api.override(input => {
    if (input.operation === reason) throw new Error('forbidden');
    if (reason === 'downgrade' && input.operation === 'access') {
      return { stage: 'access', access: { ...store.access!, effectiveRole: 'VIEWER', capabilities: ['history.read'] } };
    }
  });
  await view.get('[data-testid=load-publications]').trigger('click'); await flushPromises();
  expect(store.publication).toBeNull();
  expect.soft(view.find('header .notice .mono').exists()).toBe(false);
  expect(store.result).toBeNull();
  expect(api.calls.filter(row => row.operation === 'confirm-publication')).toHaveLength(1);
});
it('CO-06 reopens a member upload outside the current history page and keeps the list unchanged', async () => {
  const api=port(),store=createCollaborationStore(api),{i18n}=createI18nInstance();
  i18n.global.locale.value = 'zh-CN';
  await store.activate(context);await store.loadHistory();
  const copy=publication();
  store.publication={...copy,source:{...copy.source,kind:'member-history',uploadId:'122'}};
  const view=mount(CollaborationPanel,{props:{collaboration:store},global:{plugins:[i18n]}});
  const open=async()=>{await view.get('[data-testid=origin-upload]').trigger('click');await flushPromises();};
  await open();
  expect(api.calls.at(-1)).toEqual({operation:'read-history',context,input:{source:'member-history',id:'122'}});
  expect(view.get('[data-testid=member-upload]').text()).toContain('122');
  expect(store.history.some(row=>row.id==='122')).toBe(false);expect(store.historyCursor).toBe('next');
  await view.get('[data-testid=upload-back]').trigger('click');
  expect(view.find('[data-testid=member-upload]').exists()).toBe(false);
  api.override(input=>{if(input.operation==='read-history')throw new Error('forbidden');});
  await open();
  expect(view.get('[data-testid=fixed-content]').text()).toContain('无权');
  expect(view.find('[data-testid=member-upload]').exists()).toBe(false);
});
it('rechecks selected grant download constraints and ends one-time copying when publications refresh',async()=>{
  const api=port(),store=createCollaborationStore(api),{i18n}=createI18nInstance();i18n.global.locale.value="zh-CN";
  await store.activate(context); await store.loadPublications();
  const result=await api.onlineCollaboration({operation:'grants',context,input:{publicationId:'41'}});
  if(result.stage!=='grants')throw Error('fixture');
  let allowed=true;
  api.override(input=>input.operation==='grants'?{...result,page:{...result.page,
    items:result.page.items.map(item=>({...item,downloadAllowed:true})),
    constraints:{...result.page.constraints,externalDownloadAllowed:{source:'project',value:allowed}}}}:undefined);
  await store.loadGrants("41");store.availableGrantId="42";
  const view=mount(CollaborationPanel,{props:{collaboration:store},global:{plugins:[i18n]}});
  expect(view.get('[data-testid="grant-download-state"]').text()).toContain("当前策略允许下载");
  allowed=false;await view.get('[data-testid="load-publications"]').trigger('click');await flushPromises();
  const facts=view.get('[data-testid="grant-download-state"]').text();
  expect(facts).toContain("授权原值允许下载");expect(facts).toContain("当前策略禁止下载");
  expect(store.availableGrantId).toBe("");expect(store.grants[0]?.state).toBe("active");
  i18n.global.locale.value="en";await flushPromises();
  expect(view.get('[data-testid="grant-download-state"]').text()).toContain("Current policy prohibits downloads");
});
it.each([['create','online'],['rotate','local']] as const)('addendum N01 original %s pending survives same-context %s preview selection and can reconcile',async(command,selection)=>{
  const api=port(),store=createCollaborationStore(api),{i18n}=createI18nInstance();await store.activate(context);await store.loadGrants('41');
  let reject!:(error:Error)=>void;const waiting=new Promise<any>((_,no)=>{reject=no;});api.override(input=>input.operation===`${command}-grant`?waiting:undefined);
  const original=(command==='create'?store.createGrant('members',60000,false):store.grantCommand('rotate',store.grants[0]!)).catch(()=>{});
  await flushPromises();expect(store.grantBusy).toBe(true);expect(api.calls.filter(row=>row.operation===`${command}-grant`)).toHaveLength(1);
  if(selection==='online')await store.selectOnline({title:'New saved preview',includeEvidence:false,source:{kind:'document',revision:'12',manifestHash:'c'.repeat(64),scope:{kind:'project'}}});
  else await store.selectLocal(context,source,'New selected local preview');
  expect(store.preview?.stage).toBe(selection==='online'?'server':'local');reject(new Error('collaboration-grant-pending'));await original;
  expect.soft(store.grantBusy).toBe(false);expect.soft(store.grantPending).toBe(true);expect.soft(store.error).toBe('collaboration-grant-pending');
  const view=mount(CollaborationPanel,{props:{collaboration:store},global:{plugins:[i18n]}});
  expect.soft(view.get('[data-testid="reconcile-grant"]').attributes('disabled')).toBeUndefined();await view.get('[data-testid="reconcile-grant"]').trigger('click');await flushPromises();
  expect.soft(api.calls.filter(row=>row.operation==='reconcile-grant')).toHaveLength(1);expect.soft(store.result?.stage).toBe('grant-reconciled');expect.soft(store.grantBusy).toBe(false);expect.soft(store.grantPending).toBe(false);
  expect(api.calls.filter(row=>row.operation===`${command}-grant`)).toHaveLength(1);
});
it('addendum N01 admitted original reconciliation settles across another same-context preview',async()=>{
  const api=port(),store=createCollaborationStore(api);store.context=context;await store.loadPublications();await store.loadGrants('41');await store.createGrant('members',60000,false);expect(store.result?.stage).toBe('grant');
  let release!:(result:any)=>void;const waiting=new Promise<any>(yes=>{release=yes;});api.override(input=>input.operation==='reconcile-grant'?waiting:undefined);
  const reconciling=store.reconcile('grant');await flushPromises();expect(store.grantBusy).toBe(true);expect(api.calls.filter(row=>row.operation==='reconcile-grant')).toHaveLength(1);
  await store.selectOnline({title:'New saved preview',includeEvidence:false,source:{kind:'document',revision:'12',manifestHash:'c'.repeat(64),scope:{kind:'project'}}});expect(store.preview?.stage).toBe('server');
  release({stage:'grant-reconciled',receipt:{grantId:'42',command:'create',revision:1,generation:1,keyObtained:false}});await reconciling;
  expect.soft(store.grantBusy).toBe(false);expect.soft(store.result?.stage).toBe('grant-reconciled');expect.soft(store.preview?.stage).toBe('server');expect(api.calls.filter(row=>row.operation==='create-grant')).toHaveLength(1);
});
it('final I04 replacement activation clears only old renderer pending ownership before a new explicit command',async()=>{
  const api=port(),store=createCollaborationStore(api);store.context=context;await store.loadPublications();await store.loadGrants('41');
  api.override(input=>{if(input.operation==='create-grant')throw new Error('collaboration-grant-pending');});await store.createGrant('members',60000,false).catch(()=>{});
  api.override(()=>undefined);await store.activate(context);await store.loadGrants('41');await store.createGrant('members',60000,false);
  expect.soft(api.calls.filter(row=>row.operation==='create-grant')).toHaveLength(2);expect(store.result?.stage).toBe('grant');
});
it.each([['zh-CN','授权结果未决','先对账原操作'],['en','Grant result is pending','Reconcile the original operation first']] as const)('final I04 shows %s busy and pending recovery without another command',async(language,pendingText,hint)=>{
  const api=port(),store=createCollaborationStore(api),{i18n}=createI18nInstance();i18n.global.locale.value=language;await store.activate(context);await store.loadPublications();await store.loadGrants('41');
  let reject!:(error:Error)=>void;const gate=new Promise<any>((_,no)=>{reject=no;});api.override(input=>input.operation==='create-grant'?gate:undefined);
  const view=mount(CollaborationPanel,{props:{collaboration:store},global:{plugins:[i18n]}});expect(view.text()).toContain('42'); await reviewExternal(store, view);
  const first=store.createGrant('members',60000,false).catch(()=>{});await flushPromises();
  expect.soft(view.get('[data-testid="create-grant"]').attributes('disabled')).toBeDefined();expect.soft(view.get('[data-testid="rotate-grant"]').attributes('disabled')).toBeDefined();
  const duplicate=store.createGrant('members',60000,false).catch(()=>{});reject(new Error('collaboration-grant-pending'));await Promise.all([first,duplicate]);await flushPromises();
  expect.soft(api.calls.filter(row=>row.operation==='create-grant')).toHaveLength(1);expect.soft(view.text()).toContain(pendingText);expect.soft(view.text()).toContain(hint);
  expect.soft(view.get('[data-testid="create-grant"]').attributes('disabled')).toBeDefined();await view.get('[data-testid="reconcile-grant"]').trigger('click');await flushPromises();
  expect.soft(view.text()).toContain(language==='en'?'key was not obtained':'密钥未取得');expect(api.calls.filter(row=>row.operation==='rotate-grant')).toHaveLength(0);
});
const saved = { revision: '12', manifestHash: 'c'.repeat(64) };
function savedDocumentProject() {
  const api = (id: string, status: string) => ({ contract: { id, request: { protocol: 'http', method: 'GET', path: '/' + id }, metadata: { name: id, version: '1', status, tags: ['orders', 'all'] } } });
  return { name: 'Orders', collections: [
    { id: 'orders', name: 'Orders', apis: [api('draft-api','draft'),api('old-api','deprecated')], folders: [{ id: 'list', name: 'List', folders: [], apis: [api('orders-list','published')] }] },
    { id: 'billing', name: 'Billing', apis: [], folders: [{ id: 'list-2', name: 'List', folders: [], apis: [api('billing-list','published')] }] },
  ] } as unknown as import('@apitern/core').ContractProject;
}
async function documentHarness(initialScope = '', dirty = false) {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance();
  await store.activate(context);
  const view = mount(CollaborationPanel, { props: { collaboration: store, saved, project: savedDocumentProject(), initialScope, dirty }, global: { plugins: [i18n] } });
  return { api, store, i18n, view };
}
it.each([['zh-CN','接口文档'],['en','API documentation']] as const)('C01 requires an explicit saved scope and localized title in %s',async(language,title)=>{
  const { api, i18n, view } = await documentHarness();
  i18n.global.locale.value=language;
  await view.get('[data-testid=preview-document]').trigger('click');
  await flushPromises();
  expect(api.calls.some(c => c.operation === 'preview-online')).toBe(false);
  const scope = view.get('[data-testid=document-scope]');
  expect(scope.text()).toContain('Orders / List');
  expect(scope.text()).toContain('Billing / List');
  await scope.setValue('folder:orders/list');
  await view.get('[data-testid=document-preview]').trigger('click');
  expect(api.calls.at(-1)).toMatchObject({operation:'preview-online', input:{ title, source: { ...saved, scope: { kind: 'apis', contractIds: ['orders-list'] } } }});
});
it('C01 shows unsaved changes but previews only the selected saved API and invalidates on scope or revision changes', async () => {
  const { api, store, view } = await documentHarness('api:orders-list', true);
  expect(view.text()).toContain('Unsaved');
  await view.get('[data-testid=document-preview]').trigger('click');
  await flushPromises();
  expect(api.calls.at(-1)).toMatchObject({ operation: 'preview-online', input: { source: { ...saved, scope: { kind: 'apis', contractIds: ['orders-list'] } } } });
  await view.get('[data-testid=document-scope]').setValue('api:draft-api');
  expect(store.preview).toBeNull();
  expect(view.get('[data-testid=document-preview]').attributes('disabled')).toBeDefined();
  await view.get('[data-testid=include-draft]').setValue(true);
  await view.get('[data-testid=document-preview]').trigger('click');
  await flushPromises();
  expect(api.calls.at(-1)).toMatchObject({ input: { source: { scope: { contractIds: ['draft-api'] } } } });
  await view.setProps({ saved: { ...saved, revision: '13' } });
  expect(store.preview).toBeNull();
  expect(api.calls.filter(c => c.operation === 'confirm-publication')).toHaveLength(0);
});
it('C01 unions tag matches and explicitly includes deprecated APIs without draft APIs', async () => {
  const { api, view } = await documentHarness('tags');
  expect(view.get('[data-testid=document-preview]').attributes('disabled')).toBeDefined();
  await view.get('[data-testid=document-tags]').setValue(['all', 'orders']);
  await view.get('[data-testid=include-deprecated]').setValue(true);
  await view.get('[data-testid=document-preview]').trigger('click');
  expect(api.calls.at(-1)).toMatchObject({ input: { source: { scope: { kind: 'apis', contractIds: ['old-api','orders-list','billing-list'] } } } });
});
// I4: a changed server default during explicit conflict refresh must not replace an edited draft.
it.each([[180000, 240000], [60000, 90000]])('round2 preserves edited duration across conflict refresh to default %s and maximum %s', async (nextDefault, nextMaximum) => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance(); await store.activate(context); await store.loadPublications(); await store.loadGrants('41');
  const refreshed = await api.onlineCollaboration({ operation: 'grants', context, input: { publicationId: '41' } }); if (refreshed.stage !== 'grants') throw new Error('fixture');
  const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } }); await reviewExternal(store, view); expect(view.text()).toContain('42'); expect((view.get('[data-testid="grant-duration"]').element as HTMLInputElement).value).toBe('7');
  await view.get('[data-testid="grant-unit"]').setValue('60000'); await view.get('[data-testid="grant-duration"]').setValue('2'); const count = api.calls.length;
  api.override(input => { if (input.operation === 'create-grant') throw new Error('publication_revision_conflict'); });
  await view.get('[data-testid="create-grant"]').trigger('click'); await flushPromises(); expect(api.calls.slice(count).map(row => row.operation)).toEqual(['create-grant']); expect(view.text()).toContain('Publication revision changed');
  refreshed.page.constraints.defaultShareDurationMs.value = nextDefault; refreshed.page.constraints.maxShareDurationMs.value = nextMaximum;
  api.override(input => input.operation === 'grants' ? refreshed : undefined);
  await view.get('[data-testid="refresh-collaboration"]').trigger('click'); await flushPromises(); expect(store.grantConstraints!.defaultShareDurationMs.value).toBe(nextDefault); expect(store.grantConstraints!.maxShareDurationMs.value).toBe(nextMaximum);
  expect.soft((view.get('[data-testid="grant-duration"]').element as HTMLInputElement).value).toBe('2'); expect.soft(api.calls.slice(count).map(row => row.operation)).toEqual(['create-grant', 'publications', 'grants']);
  if (nextMaximum < 120000) { await view.get('[data-testid="confirm-content"]').setValue(true); await view.get('[data-testid="create-grant"]').trigger('click'); await flushPromises(); expect.soft((view.get('[data-testid="grant-duration"]').element as HTMLInputElement).value).toBe('2'); expect.soft(view.text()).toContain('Use a whole-millisecond duration from 60,000 ms through the current maximum'); expect.soft(api.calls.slice(count).map(row => row.operation)).toEqual(['create-grant', 'publications', 'grants']); }
});
it.each([1, 59999])('round1 refuses sub-minute grant duration %s after a lawful minimum choice', async duration => {
  const api = port(), store = createCollaborationStore(api); store.context = context; await store.loadPublications(); await store.loadGrants('41'); await store.createGrant('members', 60000, false); expect(api.calls.at(-1)!.operation).toBe('create-grant'); const count = api.calls.length;
  await expect(store.createGrant('members', duration, false)).rejects.toThrow('collaboration-grant-input-invalid'); expect(api.calls).toHaveLength(count);
});
it.each([['zh-CN', '最短 60,000 ms', '期限从服务器创建时开始'], ['en', 'Minimum 60,000 ms', 'Duration starts at server creation']] as const)('round1 explains the real minimum and server-started duration in %s before creation', async (language, minimum, start) => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance(); i18n.global.locale.value = language; await store.activate(context); await store.loadPublications(); await store.loadGrants('41'); const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } }); await reviewExternal(store, view); expect(view.text()).toContain('42'); expect.soft(view.text()).toContain(minimum); expect.soft(view.text()).toContain(start);
});
it.each([['create', 'publication_revision_conflict', '发布副本修订已变化', 'Publication revision changed'], ['rotate', 'grant_revision_conflict', '授权修订已变化', 'Grant revision changed']] as const)('round1 preserves form input after %s CAS conflict and refreshes only on explicit action', async (command, code, zh, en) => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance(); await store.activate(context); await store.loadPublications(); await store.loadGrants('41'); const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } }); await reviewExternal(store, view); expect(view.text()).toContain('42');
  await view.get('[data-testid="grant-audience"]').setValue('external'); await view.get('[data-testid="grant-unit"]').setValue('60000'); await view.get('[data-testid="grant-duration"]').setValue('2'); const count = api.calls.length;
  api.override(input => { if (input.operation === `${command}-grant`) throw new Error(code); }); await view.get(`[data-testid="${command}-grant"]`).trigger('click'); await flushPromises();
  if (command === 'rotate') { document.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!.click(); await flushPromises(); }
  i18n.global.locale.value = 'zh-CN'; await flushPromises(); expect.soft(view.text()).toContain(zh); expect.soft(view.text()).toContain('明确刷新当前修订'); i18n.global.locale.value = 'en'; await flushPromises(); expect.soft(view.text()).toContain(en); expect.soft(view.text()).toContain('explicitly refresh current revisions');
  expect((view.get('[data-testid="grant-duration"]').element as HTMLInputElement).value).toBe('2'); expect((view.get('[data-testid="grant-audience"]').element as HTMLSelectElement).value).toBe('external'); expect(api.calls.slice(count).map(row => row.operation)).toEqual([`${command}-grant`]);
  await view.get('[data-testid="refresh-collaboration"]').trigger('click'); await flushPromises(); expect(api.calls.slice(count).map(row => row.operation)).toEqual([`${command}-grant`, 'publications', 'grants']); expect((view.get('[data-testid="grant-duration"]').element as HTMLInputElement).value).toBe('2');
});
// I2: context alone is not a management-selection identity within one project.
it.each(['create', 'rotate', 'revoke'] as const)('round1 keeps publication B when publication A has a late %s receipt', async command => {
  const api = port(), store = createCollaborationStore(api); store.context = context; await store.loadPublications(); store.publications.push({ ...store.publications[0]!, id: '43' }); await store.loadGrants('41');
  const run = () => command === 'create' ? store.createGrant('members', 60000, false) : store.grantCommand(command, store.grants[0]!);
  await run(); expect(api.calls.at(-1)!.operation).toBe(`${command}-grant`); await store.loadGrants('41');
  const page = await api.onlineCollaboration({ operation: 'grants', context, input: { publicationId: '41' } }); if (page.stage !== 'grants') throw new Error('fixture');
  let release!: (value: any) => void; const waiting = new Promise<any>(yes => { release = yes; });
  api.override(input => input.operation === `${command}-grant` ? waiting : input.operation === 'grants' && input.input.publicationId === '43' ? { ...page, page: { ...page.page, items: [{ ...grant(), id: '99', publicationId: '43' }] } } : undefined);
  const pending = run(); await store.loadGrants('43'); expect(store.grants[0]!.id).toBe('99');
  release(command === 'revoke' ? { stage: 'revoked' } : { stage: 'grant', grant: { ...grant(), id: '98', publicationId: '41', revision: 2 }, keyAvailable: true }); await pending;
  expect.soft(store.selectedPublicationId).toBe('43'); expect.soft(store.grants.map(row => row.id)).toEqual(['99']); expect.soft(store.result).toBeNull();
  expect(api.calls.filter(row => row.operation === `${command}-grant`)).toHaveLength(2);
});
it('round1 clears old management facts immediately while a new publication directory is pending', async () => {
  const api = port(), store = createCollaborationStore(api); store.context = context; await store.loadGrants('41'); store.result = { stage: 'grant', grant: grant(), keyAvailable: false }; expect(store.grants).toHaveLength(1); expect(store.grantConstraints).not.toBeNull();
  const response = await api.onlineCollaboration({ operation: 'grants', context, input: { publicationId: '41' } }); let release!: (value: any) => void; const waiting = new Promise<any>(yes => { release = yes; }); api.override(input => input.operation === 'grants' ? waiting : undefined);
  const pending = store.loadGrants('43'); expect.soft(store.grants).toEqual([]); expect.soft(store.grantConstraints).toBeNull(); expect.soft(store.result).toBeNull(); release(response); await pending;
});
it.each(['return-to-A', 'late-error'] as const)('round1 binds pending grant feedback to its management selection generation: %s', async outcome => {
  const api = port(), store = createCollaborationStore(api); store.context = context; await store.loadPublications(); store.publications.push({ ...store.publications[0]!, id: '43' }); await store.loadGrants('41'); await store.createGrant('members', 60000, false); expect(store.result?.stage).toBe('grant');
  let release!: (value: any) => void, fail!: (error: Error) => void; const waiting = new Promise<any>((yes, no) => { release = yes; fail = no; }); api.override(input => input.operation === 'create-grant' ? waiting : undefined);
  const pending = store.createGrant('members', 60000, false).catch(() => {}); await store.loadGrants('43'); if (outcome === 'return-to-A') await store.loadGrants('41'); store.error = '';
  if (outcome === 'late-error') fail(new Error('grant_revision_conflict')); else release({ stage: 'grant', grant: { ...grant(), id: '98' }, keyAvailable: true }); await pending;
  expect.soft(store.grants.map(row => row.id)).toEqual(['42']); expect.soft(store.result).toBeNull(); expect.soft(store.error).toBe('');
});
it.each([['zh-CN', '已失活', '责任资格已变化', '策略已变化', '未知'], ['en', 'Inactive', 'Responsibility changed', 'Policy changed', 'Unknown']] as const)('round1 renders real inactive grant states and reasons in %s without translation keys', async (language, inactive, responsibility, policy, unknown) => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance(); i18n.global.locale.value = language; store.context = context;
  const page = await api.onlineCollaboration({ operation: 'grants', context, input: { publicationId: '41' } }); if (page.stage !== 'grants') throw new Error('fixture');
  api.override(input => input.operation === 'grants' ? { ...page, page: { ...page.page, items: ['revoked','expired','responsibility_changed','policy_changed','future-reason'].map((reason, index) => ({ ...grant(), id: String(42 + index), state: 'inactive', reason, revision: 2 })) } } : undefined);
  await store.loadGrants('41'); const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } }); expect(view.text()).toContain('42');
  for (const label of [inactive, language === 'zh-CN' ? '已撤销' : 'Revoked', language === 'zh-CN' ? '已到期' : 'Expired', responsibility, policy, unknown, 'future-reason']) expect.soft(view.text()).toContain(label);
  expect(view.text()).toContain(language === 'zh-CN' ? '无法收回已下载的文件' : 'Downloaded files cannot be recalled');
  expect.soft(view.text()).not.toContain('collaboration.codes.inactive'); expect(store.grants[0]!.revision).toBe(2);
});
it('round1 requires an explicit authoritative refresh after revoke rather than inventing state or revision', async () => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance(); store.context = context; await store.loadGrants('41'); const row = store.grants[0]!; expect(row.revision).toBe(1); const count = api.calls.length;
  const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } }); await store.grantCommand('revoke', row); await flushPromises();
  expect.soft(store.grants).toEqual([]); expect.soft(view.text()).toContain('Grant revoked; refresh the directory for current revisions'); expect(api.calls.slice(count).map(row => row.operation)).toEqual(['revoke-grant']);
  const page = await api.onlineCollaboration({ operation: 'grants', context, input: { publicationId: '41' } }); if (page.stage !== 'grants') throw new Error('fixture'); api.override(input => input.operation === 'grants' ? { ...page, page: { ...page.page, items: [{ ...grant(), state: 'inactive', reason: 'revoked', revision: 2 }] } } : undefined);
  await view.get('[data-testid="refresh-grants"]').trigger('click'); await flushPromises(); expect(store.grants[0]).toMatchObject({ state: 'inactive', reason: 'revoked', revision: 2 });
});
it('C13 invalidates an open confirmation and destroys the temporary key when authentication expires', async () => {
  const api = port(), store = createCollaborationStore(api);
  await store.activate(context);
  await store.loadGrants('41');
  await store.createGrant('external', 60000, false);
  expect(store.result).toMatchObject({ stage: 'grant', keyAvailable: true });
  await store.selectOnline({ title: 'Pending', includeEvidence: false, source: { kind: 'document', revision: '12', manifestHash: 'c'.repeat(64), scope: { kind: 'project' } } });
  const candidate = store.preview!.candidateId;
  expect(typeof store.invalidateSessionConfirmations).toBe('function');
  store.invalidateSessionConfirmations();
  expect(store.result).toBeNull();
  expect(store.visible).toBe(false);
  await expect(store.confirmPublication(candidate)).rejects.toThrow('collaboration-source-changed');
  expect(api.calls.at(-1)).toEqual({ operation: 'cancel-preview', context });
});
it('C13 shows individual queries for unresolved operations only and uses the selected intent', async () => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance();
  const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } });
  await store.activate(context);
  expect(view.find('[data-testid=reconcile-grant]').exists()).toBe(false);
  expect(view.find('[data-testid=reconcile-publication]').exists()).toBe(false);
  const pending = [
    { command: 'publication', intentId: '40000000-0000-4000-8000-000000000003', target: 'b'.repeat(64), startedAt: 1970000000000 },
    { command: 'create', intentId: '40000000-0000-4000-8000-000000000004', target: '41', startedAt: 1970000000001 },
    { command: 'rotate', intentId: '40000000-0000-4000-8000-000000000005', target: '42', startedAt: 1970000000002 },
  ] as const;
  api.override(input => input.operation === 'activate' ? { stage: 'idle', pending: [...pending] } : undefined);
  await store.activate(context);
  expect(view.findAll('[data-testid=reconcile-grant]')).toHaveLength(2);
  const count = api.calls.length;
  await view.findAll('[data-testid=reconcile-grant]')[1]!.trigger('click');
  await flushPromises();
  expect(api.calls.slice(count)).toEqual([{ operation: 'reconcile-grant', context, input: { intentId: pending[2].intentId } }]);
  expect(view.findAll('[data-testid=reconcile-grant]')).toHaveLength(1);
  expect(view.findAll('[data-testid=reconcile-publication]')).toHaveLength(1);
});
it('shows the publication operation receipt after a lost return without replaying publication', async () => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance();
  await store.activate(context);
  await store.selectOnline({ title: 'Test', includeEvidence: false, source: { kind: 'server-report', jobId: '40' } });
  api.calls.length = 0;
  const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } }); expect(view.text()).toContain('Selected safe report');
  api.override(input => input.operation === 'confirm-publication' ? { stage: 'publication-reconciled', receipt: { publicationIntentId: 'saved-intent', publicationId: '41', state: 'committed', candidateDigest: 'b'.repeat(64) } } : undefined); await store.confirmPublication(); await flushPromises(); expect(view.text()).toContain('Fixed copy committed'); expect(view.text()).toContain('41'); expect(api.calls.map(call => call.operation)).toEqual(['confirm-publication']);
});
it.each([['zh-CN', '版本', '报告副本', '外部可用开关'], ['en', 'Version', 'Report copy', 'External availability']] as const)('keeps %s saved publication metadata readable rather than raw enum rows', async (locale, version, kind, state) => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance(); i18n.global.locale.value = locale; store.context = context; await store.loadPublications(); const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } }); expect(view.text()).toContain('41'); for (const label of [version, kind, state]) expect.soft(view.text()).toContain(label);
});
it('keeps the newly selected fixed publication when an older grant directory response arrives last', async () => {
  const api = port(), store = createCollaborationStore(api); store.context = context; await store.loadPublications(); store.publications.push({ ...store.publications[0]!, id: '43' }); await store.loadGrants('41'); expect(store.grants[0]!.publicationId).toBe('41'); const old = await api.onlineCollaboration({ operation: 'grants', context, input: { publicationId: '41' } }); if (old.stage !== 'grants') throw new Error('fixture');
  let release!: (result: any) => void; const wait = new Promise<any>(yes => { release = yes; }); api.override(input => input.operation === 'grants' ? input.input.publicationId === '41' ? wait : { ...old, page: { ...old.page, items: [{ ...grant(), id: '99', publicationId: '43' }] } } : undefined);
  const pending = store.loadGrants('41'); await store.loadGrants('43'); expect(store.grants[0]!.id).toBe('99'); release(old); await pending; expect.soft(store.selectedPublicationId).toBe('43'); expect.soft(store.grants[0]!.id).toBe('99');
});
it('enables only an explicitly selected saved Mock using its current revision and displays independent activity', async () => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance(); await store.activate(context); const { artifact: _, ...metadata } = publication(), mock = { ...metadata, kind: 'mock' as const, trust: 'saved-contract' as const, enabled: false, source: { kind: 'mock' as const, revision: '12', digest: 'c'.repeat(64), uploadId: null, uploadedBy: null, jobId: null } };
  api.override(input => input.operation === 'publications' ? { stage: 'publications', page: { items: [{ ...mock, policyRevision: 2 }], nextCursor: null } } : input.operation === 'set-mock' ? { stage: 'published', publication: { ...mock, enabled: true, revision: 4, plan: { sourceProjectRevision: 'c'.repeat(64), routes: [] }, planFingerprint: 'd'.repeat(64), activity: { state: 'active', activeRequests: 1, stateLabel: '正在处理请求' } } } : undefined);
  await store.loadPublications(); const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } }); expect(view.text()).toContain('41'); expect(api.calls.some(call => call.operation === 'set-mock')).toBe(false);
  await view.get('[data-testid="mock-enable"]').trigger('click'); await flushPromises();
  expect(Number(document.querySelector<HTMLElement>('[data-testid=dialog-confirm]')?.closest<HTMLElement>(".ant-modal-wrap")?.style.zIndex)).toBeGreaterThan(1050);
  expect(api.calls.some(call => call.operation === 'set-mock')).toBe(false);
  document.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!.click(); await flushPromises(); expect(api.calls.at(-1)).toEqual({ operation: 'set-mock', context, input: { publicationId: '41', enabled: true, expectedRevision: 3 } }); expect(view.text()).toContain('Already admitted requests'); expect(store.publications[0]).toMatchObject({ revision: 4, enabled: true });
  const count = api.calls.length; await store.close(); expect(api.calls.slice(count).map(call => call.operation)).toEqual(['cancel-preview']);
});

it.each(['publications', 'grants'] as const)('offers bounded next-page management for %s and keeps the selected publication', async kind => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance(); store.context = context; const first = await api.onlineCollaboration({ operation: kind, context, input: kind === 'grants' ? { publicationId: '41' } : {} } as any); if (first.stage !== kind) throw new Error('fixture'); first.page.nextCursor = 'next-management';
  api.override(input => input.operation === kind ? first : undefined); await store.loadPublications(); if (kind === 'grants') await store.loadGrants('41'); const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } }); expect(view.text()).toContain(kind === 'grants' ? '42' : '41');
  await view.get(`[data-testid="${kind}-next"]`).trigger('click'); await flushPromises(); expect(api.calls.at(-1)).toEqual({ operation: kind, context, input: { ...(kind === 'grants' ? { publicationId: '41' } : {}), cursor: 'next-management' } });
});
it('shows an explicit key-unavailable remedy after a real successful copy without exposing or retrying a secret', async () => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance();
  store.context = context; await store.loadPublications(); await store.loadGrants('41'); await store.createGrant('external', 60000, false);
  const row = store.grants[0]!; await store.grantCommand('copy', row); expect(store.result?.stage).toBe('copied');
  api.override(input => { if (input.operation === 'copy-grant') throw new Error('collaboration-key-unavailable'); }); await expect(store.grantCommand('copy', row)).rejects.toThrow('collaboration-key-unavailable');
  const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } }); expect(view.text()).toContain('42'); expect(view.text()).toContain('The key is not available; explicitly rotate to obtain a new key'); expect(api.calls.filter(call => call.operation === 'rotate-grant')).toEqual([]);
});
it('keeps revoked grant metadata readable but explains that rotation cannot revive it', async () => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance(); await store.activate(context); await store.loadGrants('41'); const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } }); expect(view.get('[data-testid="rotate-grant"]').attributes('disabled')).toBeUndefined(); store.grants[0]!.state = 'inactive'; store.grants[0]!.reason = 'revoked'; await flushPromises();
  expect.soft(view.get('[data-testid="rotate-grant"]').attributes('disabled')).toBeDefined(); expect.soft(view.text()).toContain('Inactive grants cannot be revived; create a new grant explicitly');
});
it.each(['create', 'rotate'] as const)('does not restore a late grant %s result into another selected project', async command => {
  const api = port(), store = createCollaborationStore(api); store.context = context; await store.loadPublications(); await store.loadGrants('41'); const run = () => command === 'create' ? store.createGrant('members', 60000, false) : store.grantCommand('rotate', store.grants[0]!); await run(); expect(store.result?.stage).toBe('grant');
  let release!: (value: any) => void; const wait = new Promise<any>(yes => { release = yes; }); api.override(input => input.operation === command + '-grant' ? wait : undefined); const pending = run();
  await store.selectLocal({ ...context, scope: { ...context.scope, projectId: '44' } }, { kind: 'online-local', runId: '40000000-0000-4000-8000-000000000019' }, 'Another project'); expect(store.result).toBeNull(); release({ stage: 'grant', grant: { ...grant(), id: '99' }, keyAvailable: true }); await pending; expect.soft(store.result).toBeNull(); expect.soft(store.grants).toEqual([]);
});

it('keeps a newer initialization capability result when an older same-project read arrives last', async () => {
  const api = port(), store = createCollaborationStore(api); await store.activate(context); expect(store.access!.effectiveRole).toBe('EDITOR'); const previous = await api.onlineCollaboration({ operation: 'access', context, input: {} }); if (previous.stage !== 'access') throw new Error('fixture');
  const newer = { stage: 'access' as const, access: { ...previous.access, workspaceRole: 'VIEWER' as const, effectiveRole: 'VIEWER' as const, capabilities: ['history.read' as const], accessRevision: 3 } };
  let release!: (value: any) => void, reads = 0; const wait = new Promise<any>(yes => { release = yes; }); api.override(input => input.operation === 'access' ? ++reads === 1 ? wait : newer : undefined);
  const old = store.activate(context); await flushPromises(); await store.activate(context); expect(store.access!.effectiveRole).toBe('VIEWER'); release(previous); await old; expect(store.access!.effectiveRole).toBe('VIEWER');
});

it('clears old target facts and candidate before a changed-project initialization returns', async () => {
  const api = port(), store = createCollaborationStore(api); await store.activate(context); await store.selectOnline({ title: 'Saved', includeEvidence: false, source: { kind: 'document', revision: '12', manifestHash: 'c'.repeat(64), scope: { kind: 'project' } } }); const oldId = store.preview!.candidateId;
  const response = await api.onlineCollaboration({ operation: 'access', context, input: {} }); let release!: (value: any) => void; const wait = new Promise<any>(yes => { release = yes; }); api.override(input => input.operation === 'access' ? wait : undefined);
  const pending = store.activate({ ...context, scope: { ...context.scope, projectId: '44' } });
  expect.soft(store.history).toEqual([]); expect.soft(store.publications).toEqual([]); expect.soft(store.access).toBeNull(); expect.soft(store.preview).toBeNull();
  await expect(store.confirmPublication(oldId)).rejects.toThrow('collaboration-source-changed'); release(response); await pending;
});

it.each(['activate', 'access', 'history'] as const)('stops late %s initialization after the panel closes without another member read', async stage => {
  const api = port(), store = createCollaborationStore(api); await store.activate(context); expect(store.history).toHaveLength(2); const response = await api.onlineCollaboration(stage === 'activate' ? { operation: stage, context } : { operation: stage, context, input: {} } as any);
  let release!: (result: any) => void; const wait = new Promise<any>(yes => { release = yes; }); api.override(input => input.operation === stage ? wait : undefined);
  const pending = store.activate(context); await flushPromises(); await store.close(); const count = api.calls.length; release(response); await pending;
  expect.soft(store.visible).toBe(false); expect.soft(api.calls).toHaveLength(count);
});
it('initializes readable publication metadata without history capability rather than making a denied history request', async () => {
  const api = port(), store = createCollaborationStore(api), access = await api.onlineCollaboration({ operation: 'access', context, input: {} }); if (access.stage !== 'access') throw new Error('fixture'); access.access.capabilities = [];
  api.override(input => input.operation === 'access' ? access : input.operation === 'publications' ? { stage: 'publications', page: { items: [], nextCursor: null } } : undefined); api.calls.length = 0; await store.activate(context);
  expect(api.calls.map(call => call.operation)).toEqual(['activate', 'access', 'publications']);
});
it('uses the actual current default grant duration and disables policy-forbidden download input', async () => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance(); await store.activate(context); const result = await api.onlineCollaboration({ operation: 'grants', context, input: { publicationId: '41' } }); if (result.stage !== 'grants') throw new Error('fixture'); result.page.constraints.defaultShareDurationMs.value = 120000; api.override(input => input.operation === 'grants' ? result : undefined); await store.loadPublications(); await store.loadGrants('41');
  const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } }); await reviewExternal(store, view); expect(view.text()).toContain('120000 ms');
  expect.soft((view.get('[data-testid="grant-duration"]').element as HTMLInputElement).value).toBe('2'); expect.soft(view.get('input[type="checkbox"]').attributes('disabled')).toBeDefined();
});

it.each(['mock'] as const)('requires saving dirty %s edits before another preview can be sent', async kind => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance(); await store.activate(context); api.calls.length = 0; store.result = { stage: 'published', publication: publication() };
  const view = mount(CollaborationPanel, { props: { collaboration: store, saved: { revision: '12', manifestHash: 'c'.repeat(64) }, dirty: false }, global: { plugins: [i18n] } });
  await view.get(`[data-testid="preview-${kind}"]`).trigger('click'); await flushPromises(); expect(store.preview?.stage).toBe('server'); const count = api.calls.length;
  await view.setProps({ dirty: true }); await view.get(`[data-testid="preview-${kind}"]`).trigger('click'); await flushPromises();
  expect.soft(api.calls.map(call => call.operation)).toEqual(['preview-online', 'cancel-preview']); expect.soft(store.preview).toBeNull(); expect.soft(view.text()).toContain('Save the contract and Mock rules before previewing');
});
it('does not restore a late saved-source preview after the user cancels it', async () => {
  const api = port(), store = createCollaborationStore(api); store.context = context;
  const input = { title: 'Saved', includeEvidence: false, source: { kind: 'document' as const, revision: '12', manifestHash: 'c'.repeat(64), scope: { kind: 'project' as const } } }; await store.selectOnline(input); expect(store.preview?.stage).toBe('server');
  let release!: (result: any) => void; const wait = new Promise<any>(yes => { release = yes; }); const first = store.preview!;
  api.override(input => input.operation === 'preview-online' ? wait : undefined); const pending = store.selectOnline(input); await store.cancelPreview(); expect(store.preview).toBeNull(); release(first); await pending; expect(store.preview).toBeNull();
});
it.each(['history', 'publications', 'grants', 'read-history'] as const)('does not put a late %s response into a different selected target project', async operation => {
  const api = port(), store = createCollaborationStore(api); store.context = context;
  const run = () => operation === 'history' ? store.loadHistory() : operation === 'publications' ? store.loadPublications() : operation === 'grants' ? store.loadGrants('41') : store.readHistory({ id: store.context?.scope.projectId === '44' ? '99' : '40', source: 'member-history' });
  await run(); const key = operation === 'read-history' ? 'historyBody' : operation;
  expect((store as any)[key]).toBeTruthy();
  let release!: (result: any) => void; const wait = new Promise<any>(yes => { release = yes; }); const response = await api.onlineCollaboration({ operation, context, input: operation === 'grants' ? { publicationId: '41' } : operation === 'read-history' ? { id: '40', source: 'member-history' } : {} } as any);
  const fresh: any = JSON.parse(JSON.stringify(response)); if (operation === 'read-history') fresh.history.id = '99'; else fresh.page.items[0].id = '99';
  api.override(input => input.operation === operation ? input.context.scope.projectId === '44' ? fresh : wait : undefined); const pending = run();
  await store.selectLocal({ ...context, scope: { ...context.scope, projectId: '44' } }, { kind: 'online-local', runId: '40000000-0000-4000-8000-000000000019' }, 'Another target');
  expect.soft((store as any)[key]).toEqual(operation === 'read-history' ? null : []);
  await run(); expect(operation === 'read-history' ? store.historyBody!.id : (store as any)[key][0].id).toBe('99');
  release(response); await pending; expect(operation === 'read-history' ? store.historyBody!.id : (store as any)[key][0].id).toBe('99');
});

it('disables grant writes without the corresponding current purpose capability while keeping metadata visible', async () => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance(); store.context = context; await store.loadPublications(); await store.loadGrants('41');
  const access = await api.onlineCollaboration({ operation: 'access', context, input: {} }); Object.assign(store, { access: access.stage === 'access' ? access.access : null });
  const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } }); await reviewExternal(store, view); expect(view.text()).toContain('42'); expect(view.get('[data-testid="create-grant"]').attributes('disabled')).toBeUndefined();
  Object.assign(store, { access: { ...(store as any).access, capabilities: ['history.read'] } }); await flushPromises();
  for (const command of ['create', 'rotate', 'revoke']) expect.soft(view.get(`[data-testid="${command}-grant"]`).attributes('disabled')).toBeDefined();
});
it.each([0, 7776000001, 1.5])('refuses invalid grant duration %s after a legal explicit creation without another write', async duration => {
  const api = port(), store = createCollaborationStore(api); store.context = context; await store.loadPublications(); await store.loadGrants('41');
  await store.createGrant('members', 60000, false); expect(api.calls.at(-1)!.operation).toBe('create-grant'); const count = api.calls.length;
  await expect(store.createGrant('members', duration, false)).rejects.toThrow('collaboration-grant-input-invalid'); expect(api.calls).toHaveLength(count); expect(store.error).toBe('collaboration-grant-input-invalid');
});
it.each(['mock'] as const)('previews only the selected saved %s descriptor instead of uploading a renderer artifact', async kind => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance(); await store.activate(context); store.result = { stage: 'published', publication: publication() };
  const saved = { revision: '12', manifestHash: 'c'.repeat(64) }, view = mount(CollaborationPanel, { props: { collaboration: store, saved, dirty: false }, global: { plugins: [i18n] } }); expect(view.text()).toContain('41');
  await view.get(`[data-testid="preview-${kind}"]`).trigger('click'); await flushPromises();
  expect(api.calls.at(-1)).toEqual({ operation: 'preview-online', context, input: { title: 'Mock', includeEvidence: false, source: { kind, ...saved, scope: { kind: 'project' } } } }); expect(store.preview?.stage).toBe('server');
});

it('creates only after explicit audience, duration and download review, using the fixed publication revision', async () => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance(); await store.activate(context); store.result = { stage: 'published', publication: publication() }; await store.loadPublications(); await store.loadGrants('41');
  const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } }); await reviewExternal(store, view); expect(view.text()).toContain('42');
  expect(api.calls.filter(call => call.operation === 'create-grant')).toHaveLength(0);
  await view.get('[data-testid="grant-unit"]').setValue('60000'); await view.get('[data-testid="grant-duration"]').setValue('1');
  await view.get('[data-testid="create-grant"]').trigger('click'); await flushPromises();
  const call = api.calls.find(call => call.operation === 'create-grant')!; expect(call).toMatchObject({ context, input: { publicationId: '41', purpose: 'view', audience: 'external', downloadAllowed: false, expectedRevision: 3 } });
  expect(call.input).toMatchObject({ durationMs: 60000 }); expect(call.input).not.toHaveProperty('expiresAt');
});
it.each([['zh-CN', '授权已创建，但密钥未取得', '仅明确轮换才生成新密钥'], ['en', 'The grant was created, but its key was not obtained', 'Only an explicit rotation creates a new key']] as const)('explains %s lost-create reconciliation without a hidden write retry', async (locale, reason, next) => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance(); i18n.global.locale.value = locale; store.context = context; await store.loadGrants('41'); store.result = { stage: 'grant-reconciled', receipt: { grantId: '42', command: 'create', revision: 1, generation: 1, keyObtained: false } };
  const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } }); expect(view.text()).toContain('42'); expect.soft(view.text()).toContain(reason); expect.soft(view.text()).toContain(next); expect(api.calls.map(call => call.operation)).toEqual(['grants']);
});
it.each([['zh-CN', '外部受众', '授权到期时间', '下载权限', '修订', '查看用途'], ['en', 'External audience', 'Grant expiry', 'Download permission', 'Revision', 'View purpose']] as const)('keeps %s grant audience, millisecond expiry and revision readable without a secret URL', async (locale, audience, expiry, download, revision, purpose) => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance(); i18n.global.locale.value = locale; store.context = context; await store.loadGrants('41');
  const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } }); expect(view.text()).toContain('42');
  for (const value of [audience, expiry, download, revision, purpose, '.123', 'GMT']) expect.soft(view.text()).toContain(value);
  expect(view.text()).not.toContain('https://public.test');
});

it('reopens a fixed publication and recovers nonsecret grant management after the create response is gone', async () => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance(); await store.activate(context); api.calls.length = 0; store.result = { stage: 'published', publication: publication() };
  const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } });
  expect(view.text()).toContain('41');
  await view.get('[data-testid="load-publications"]').trigger('click'); await flushPromises();
  await view.get('[data-testid="manage-grants"]').trigger('click'); await flushPromises();
  expect(api.calls.map(call => call.operation)).toEqual(['access', 'publications', 'grants', 'read-publication']); expect(view.text()).toContain('42');
  expect.soft(view.text()).toContain('604800000 ms'); expect.soft(view.text()).toContain('7776000000 ms'); expect.soft(view.text()).not.toContain('https://public.test');
  expect.soft(view.text()).not.toContain('intent'); expect(view.find('pre').exists()).toBe(false);
});

it.each(['copy', 'rotate', 'revoke'] as const)('performs only the explicit %s action using the displayed grant revision', async command => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance(); await store.activate(context); api.calls.length = 0; store.result = { stage: 'published', publication: publication() };
  const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } }); expect(view.text()).toContain('41');
  await view.get('[data-testid="load-publications"]').trigger('click'); await flushPromises(); await view.get('[data-testid="manage-grants"]').trigger('click'); await flushPromises();
  expect(view.text()).toContain('42'); if (command === 'copy') { store.availableGrantId = '42'; await flushPromises(); } const count = api.calls.length;
  await view.get(`[data-testid="${command}-grant"]`).trigger('click'); await flushPromises();
  if (command !== 'copy') { document.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!.click(); await flushPromises(); }
  expect(api.calls[count]).toEqual({ operation: `${command}-grant`, context, input: command === 'copy' ? { grantId: '42' } : { grantId: '42', expectedRevision: 1 } });
});

// The project menu and its translated action are exercised through App.test.ts (T9).

it.each(['rotate', 'revoke'] as const)('confirms %s only for the original publication and revision', async command => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance();
  await store.activate(context); await store.loadGrants('41');
  const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } });
  i18n.global.locale.value = 'zh-CN';
  const open = async () => { await view.get('[data-testid="'+command+'-grant"]').trigger('click'); await flushPromises(); };
  const button = (key: string) => document.querySelector<HTMLButtonElement>('[data-testid="dialog-'+key+'"]');
  const writes = () => api.calls.filter(c => c.operation === command + '-grant');
  await open(); expect(writes()).toHaveLength(0);
  expect(button('confirm')?.textContent).toContain(command === 'rotate' ? '轮换密钥' : '撤销授权');
  button('cancel')!.click(); await flushPromises(); expect(writes()).toHaveLength(0);
  await open(); const stale = button('confirm')!;
  store.grants[0]!.revision = 2; await flushPromises(); stale.click(); await flushPromises();
  expect(button('confirm')).toBeNull(); expect(writes()).toHaveLength(0);
  await open(); const submit = button('confirm')!; submit.click(); submit.click(); await flushPromises();
  expect(writes()).toHaveLength(1); expect(writes()[0]).toMatchObject({ input: { grantId: '42', expectedRevision: 2 } });
  expect(button('confirm')).toBeNull();
});

it('C02 copies a member locator repeatedly, reads the fixed copy before issuing an external grant', async () => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance();
  await store.activate(context);
  const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } });
  await view.get('[data-testid="read-publication"]').trigger('click'); await flushPromises();
  expect(view.text()).toContain('Selected safe report');
  for (let i = 0; i < 2; i++) {
    await view.get('[data-testid="copy-member"]').trigger('click');
    await flushPromises();
  }
  expect(api.calls.filter(row => row.operation === 'copy-member')).toHaveLength(2);
  expect(api.calls.filter(row => row.operation === 'create-grant')).toHaveLength(0);
  await view.get('[data-testid="manage-grants"]').trigger('click'); await flushPromises();
  expect(view.find('[data-testid="grant-duration"]').exists()).toBe(false);
  await view.get('[data-testid="grant-audience"]').setValue('external');
  expect(view.get('[data-testid="create-grant"]').attributes('disabled')).toBeDefined();
  await view.get('[data-testid="confirm-content"]').setValue(true);
  await view.get('[data-testid="create-grant"]').trigger('click'); await flushPromises();
  expect(api.calls.filter(row => row.operation === 'create-grant')).toHaveLength(1);
  expect((view.get('[data-testid="confirm-content"]').element as HTMLInputElement).checked).toBe(false);
});
it('C03 does not expose writes while rights are unknown, still offers member read', async () => {
  const api = port(), store = createCollaborationStore(api), { i18n } = createI18nInstance();
  store.context = context; await store.loadPublications();
  const view = mount(CollaborationPanel, { props: { collaboration: store }, global: { plugins: [i18n] } });
  expect(view.find('[data-testid="manage-grants"]').exists()).toBe(false);
  expect(view.find('[data-testid="read-publication"]').exists()).toBe(true);
});

async function reviewExternal(store: ReturnType<typeof createCollaborationStore>, view: ReturnType<typeof mount>) {
  await store.readPublication('41');
  await view.get('[data-testid="grant-audience"]').setValue('external');
  await view.get('[data-testid="confirm-content"]').setValue(true);
}

it('C01-10 verifies the latest saved revision on read, never showing a stale editor or a late reply', async () => {
  const api = port(), {i18n} = createI18nInstance();
  i18n.global.locale.value = 'zh-CN';
  let calls = 0, release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  const store = createCollaborationStore({ ...api, projectRevision: async (input: import('../../../src/shared/revisions.js').RevisionInput) => {
    expect(input).toEqual({operation:'list', scope:{kind:'online',context}});
    const call = ++calls;
    if (call === 1) await delayed;
    if (call === 3) throw Error('forbidden');
    return {entries:[{version:call === 1 ? '16' : '17', createdAt:'2026-12-23T15:02:00Z', source:'save', manifestHash:'d'.repeat(64), retentionDays:30}]};
  }});
  await store.activate(context);
  const { safeDocument } = await import('../../../../../packages/core/tests/collaboration/fixtures.js');
  const { CollaborationPublicationSchema } = await import('@apitern/execution/client/collaboration');
  const source = { ...publication().source, kind:'document',revision:'15',digest:'c'.repeat(64) };
  const copy = CollaborationPublicationSchema.parse({ ...publication(),kind:'document',source,artifact:safeDocument() });
  const view = mount(CollaborationPanel,{ props:{collaboration:store,saved:{revision:'15',manifestHash:source.digest}},global:{plugins:[i18n]} });
  store.publication = copy; await flushPromises();
  expect(view.get('[data-testid=fixed-content]').text()).not.toContain('当前已保存版本 15');
  store.closePublication();
  store.publication = { ...copy }; await flushPromises();
  expect(view.get('[data-testid=fixed-content]').text()).toContain('发布时版本 15 · 当前已保存版本 17');
  release(); await flushPromises();
  expect(view.get('[data-testid=fixed-content]').text()).toContain('当前已保存版本 17');
  store.closePublication();
  store.publication = { ...copy }; await flushPromises();
  expect(view.get('[data-testid=fixed-content]').text()).toContain('未核对');
  i18n.global.locale.value = 'en'; await flushPromises();
  expect(view.get('[data-testid=fixed-content]').text()).toContain('not verified');
});

it('V02 forwards the saved manifest identity and selected API IDs to definition history', async () => {
  const api = port(), store = createCollaborationStore(api), {i18n} = createI18nInstance();
  await store.activate(context);
  const { safeDocument } = await import('../../../../../packages/core/tests/collaboration/fixtures.js');
  const source = { ...publication().source,kind:'document' as const,revision:'15',digest:'c'.repeat(64) };
  const { CollaborationPublicationSchema } = await import('@apitern/execution/client/collaboration');
  store.publication = CollaborationPublicationSchema.parse({ ...publication(),kind:'document',source,artifact:safeDocument() });
  const view = mount(CollaborationPanel,{props:{collaboration:store},global:{plugins:[i18n]}});
  api.override(input => input.operation === 'read-origin' ? {stage:'origin',origin:{
    publicationId:'41',digest:publication().digest,scope:{kind:'apis',contractIds:['original-id']},snapshotId:null,
  }}:undefined);
  let captured: unknown;
  window.addEventListener('apicc:revision', event => { captured = (event as CustomEvent).detail; }, {once:true});
  await view.get('[data-testid=origin-saved]').trigger('click');
  await flushPromises();
  expect(captured).toEqual({version:'15',digest:source.digest,apiIds:['original-id']});
});

it('C04 C07 returns from an empty page, clears invisible selection and ignores older responses', async () => {
  const api = port(), store = createCollaborationStore(api), {i18n} = createI18nInstance();
  await store.activate(context); await store.loadGrants('41'); await store.readPublication('41');
  store.publicationsCursor = 'next';
  const page = store.publications;
  let release!: (value:unknown) => void;
  const delayed = new Promise<any>(resolve => {release=resolve;});
  api.override(input => input.operation === 'publications' ?
    input.input.cursor === 'old' ? delayed : {stage:'publications',page:{items:input.input.cursor ? [] : page, nextCursor:null}} : undefined);
  const view = mount(CollaborationPanel,{props:{collaboration:store},global:{plugins:[i18n]}});
  const old = store.loadPublications({cursor:'old'});
  await store.nextPublications();
  release({stage:'publications',page:{items:page,nextCursor:'stale'}});await old;
  expect(store.publications).toEqual([]);
  expect(store.publication).toBeNull(); expect(store.selectedPublicationId).toBe(''); expect(store.grantConstraints).toBeNull();
  await view.get('[data-testid=publications-prev]').trigger('click');await flushPromises();
  expect(store.publications).toEqual(page);
  expect(api.calls.at(-1)).toMatchObject({operation:'publications',input:{}});
});
it('C04 C07 returns to selected grant page and distinguishes loaded empty from unread',async()=>{
  const api = port(), store = createCollaborationStore(api), {i18n} = createI18nInstance();
  i18n.global.locale.value = 'zh-CN';
  await store.activate(context);await store.loadGrants('41');
  const constraints = store.grantConstraints!;
  store.grantsCursor = 'next';
  api.override(input=>input.operation==='grants' ? {stage:'grants',page:{items:input.input.cursor?[]:[grant()],constraints,nextCursor:null}}:undefined);
  const view = mount(CollaborationPanel,{props:{collaboration:store},global:{plugins:[i18n]}});
  await view.get('[data-testid=grants-next]').trigger('click');await flushPromises();
  expect(view.text()).toContain('本页暂无记录。');
  expect(view.text()).not.toContain('collaboration.directory.');
  expect(view.text()).not.toContain('尚未读取授权');
  await view.get('[data-testid=grants-prev]').trigger('click');await flushPromises();
  expect(store.grants[0]?.publicationId).toBe('41');
});
it('C10 closes the innermost preview before the fixed copy and restores focus',async()=>{
  const api = port(), store = createCollaborationStore(api), {i18n} = createI18nInstance();
  await store.activate(context);
  const view = mount(CollaborationPanel,{attachTo:document.body,props:{collaboration:store},global:{plugins:[i18n]}});
  const row = view.get('[data-testid=read-publication]');
  await row.trigger('click');await flushPromises();
  store.preview = server() as any;
  await view.trigger('keydown',{key:'Escape'});await flushPromises();
  expect(store.preview).toBeNull();expect(store.publication).not.toBeNull();
  await view.trigger('keydown',{key:'Escape'});await flushPromises();
  expect(store.publication).toBeNull();expect(document.activeElement).toBe(row.element);
});

it('C05 C06 uses explicit hours and keeps the key only for the current grant, copying twice then refreshing', async()=>{
  const api = port(), store = createCollaborationStore(api), {i18n} = createI18nInstance();
  await store.activate(context);await store.loadGrants('41');
  const view = mount(CollaborationPanel,{props:{collaboration:store},global:{plugins:[i18n]}});
  expect(view.get('[data-testid=copy-grant]').attributes('disabled')).toBeDefined();
  await reviewExternal(store,view);
  expect((view.get('[data-testid=grant-duration]').element as HTMLInputElement).value).toBe('7');
  await view.get('[data-testid=grant-unit]').setValue('3600000');
  await view.get('[data-testid=grant-duration]').setValue('2');
  await view.get('[data-testid=create-grant]').trigger('click');await flushPromises();
  expect(api.calls.at(-1)).toMatchObject({operation:'create-grant',input:{durationMs:7200000,downloadAllowed:false}});
  for(let i=0;i<2;i++){await view.get('[data-testid=copy-grant]').trigger('click');await flushPromises();}
  expect(api.calls.filter(input=>input.operation==='copy-grant')).toHaveLength(2);
  await store.loadGrants('41');
  expect(view.get('[data-testid=copy-grant]').attributes('disabled')).toBeDefined();
});

it('C08 C09 only reads recent visits or a fixed mock log on demand and never exposes a grant secret or denied detail',async()=>{
  const api = port(), store = createCollaborationStore(api), {i18n}=createI18nInstance();i18n.global.locale.value='zh-CN';
  await store.activate(context);
  store.publications[0]!.kind='mock';
  const view=mount(CollaborationPanel,{props:{collaboration:store},global:{plugins:[i18n]}});
  expect(view.find('[data-testid=read-visits]').exists()).toBe(false);
  store.access!.capabilities.push('audit.read','mock.logs.read');await flushPromises();
  const facts={nextCursor:null,scannedCount:1,pageLimit:20};
  api.override(input=>input.operation==='audit'?{stage:'audit',page:{...facts,execution:[],access:[],
    collaboration:[{id:'11',action:'PUBLIC_DOWNLOAD',reason:'SUCCESS',actorId:null,time:'2026-11-02T00:00:00Z',objectId:'41',objectKind:'ARTIFACT',revision:null}],
    accessDetails:{state:'bounded',retentionMs:60000}}}:input.operation==='mock-logs'?{stage:'mock-logs',page:{...facts,state:'observations-missing',integrityLabel:'partial',discarded:1,retentionMs:60000,maxEntries:10,items:[
      {id:'2',publicationId:'41',version:2,time:'2026-11-02T00:00:01Z',method:'POST',routeTemplate:null,ruleId:null,status:404,durationMs:2,reason:'NO_ROUTE',requestId:'34',grantPublicId:null},
      {id:'3',publicationId:'41',version:2,time:'2026-11-02T00:00:02Z',method:'GET',routeTemplate:null,ruleId:null,status:0,durationMs:5,reason:'CANCELLED',requestId:null,grantPublicId:null},
      {id:'1',publicationId:'41',version:2,time:'2026-11-02T00:00:00Z',method:'GET',routeTemplate:'/orders',ruleId:'7',status:200,durationMs:34,reason:null,requestId:'33',grantPublicId:'secret-not-shown'},
    ]}}:undefined);
  await view.get('[data-testid=read-visits]').trigger('click');await flushPromises();
  expect(view.text()).toContain('外部下载');expect(view.text()).toContain('匿名');
  await view.get('[data-testid=mock-logs]').trigger('click');await flushPromises();
  expect(api.calls.at(-1)).toMatchObject({operation:'mock-logs',input:{publicationId:'41'}});
  expect(view.text()).toContain('/orders');expect(view.text()).toContain('34 ms');expect(view.text()).toContain('观测不完整');
  expect(view.text()).not.toContain('secret-not-shown');
  expect(view.text()).toContain('没有匹配的路由');expect(view.text()).toContain('未收到 HTTP 响应');
  expect(view.text()).not.toContain('HTTP 0');
  i18n.global.locale.value='en';await flushPromises();
  expect(view.text()).toContain('No route matched');expect(view.text()).toContain('No HTTP response');
  store.access!.capabilities=[];await flushPromises();
  expect(view.text()).not.toContain('/orders');
});
it('C09 previews matching conditions and decoded mock response; confirmed disable is scoped and cancellable', async()=>{
  const api=port(),store=createCollaborationStore(api),{i18n}=createI18nInstance();i18n.global.locale.value='zh-CN';
  await store.activate(context);store.publications[0]!.kind='mock';
  const candidate=server();if(candidate.stage!=='server')throw Error('fixture');
  const {artifact:_,...preview}=candidate.preview as Extract<typeof candidate.preview,{artifact:unknown}>;
  const plan={sourceProjectRevision:'12',routes:[{contractId:'contract-1',method:'GET' as const,pathTemplate:'/orders',segments:[],rules:[
    {id:'rule-1',contractId:'contract-1',responseBindingId:'res',conditions:[{source:'query' as const,op:'equals' as const,name:'mode',value:'approved'}],status:200,mediaType:'application/json',headers:{},body:[...new TextEncoder().encode('{"confirmed":true}')],delayMs:7}]}]};
  store.preview={...candidate,preview:{...preview,source:{...publication().source,kind:'mock'},plan,planFingerprint:'a'.repeat(64)}};
  const view=mount(CollaborationPanel,{props:{collaboration:store},global:{plugins:[i18n]}});
  expect(view.text()).toContain('approved');expect(view.text()).toContain('confirmed');expect(view.text()).toContain('7 ms');
  await view.get('[data-testid=mock-disable]').trigger('click');await flushPromises();
  expect(api.calls.some(input=>input.operation==='set-mock')).toBe(false);
  document.querySelector<HTMLButtonElement>('[data-testid=dialog-cancel]')!.click();await flushPromises();
  expect(api.calls.some(input=>input.operation==='set-mock')).toBe(false);
  await view.get('[data-testid=mock-disable]').trigger('click');await flushPromises();
  document.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!.click();await flushPromises();
  expect(api.calls.at(-1)).toMatchObject({operation:'set-mock',input:{publicationId:'41',enabled:false,expectedRevision:3}});
});

it('C09 tries only a live issued Mock key and removes the response after refreshing the grant',async()=>{
  const api=port(),store=createCollaborationStore(api),{i18n}=createI18nInstance();
  await store.activate(context);store.publications[0]!.kind='mock';
  await store.loadGrants('41');
  store.grants[0]!.purpose='call'; store.availableGrantId=store.grants[0]!.id;
  const view=mount(CollaborationPanel,{props:{collaboration:store},global:{plugins:[i18n]}});
  api.override(input=>input.operation==='try-mock'?{stage:'trial',status:200,body:'confirmed response',omitted:false}:undefined);
  await view.get('[data-testid=try-mock-path]').setValue('/release-mock');
  await view.get('[data-testid=try-mock]').trigger('click');await flushPromises();
  expect(api.calls.at(-1)).toMatchObject({operation:'try-mock',input:{method:'GET',path:'/release-mock',grantId:'42'}});
  expect(view.text()).toContain('confirmed response');
  await store.loadGrants('41');await flushPromises();
  expect(view.text()).not.toContain('confirmed response');expect(view.find('[data-testid=try-mock]').exists()).toBe(false);
});

it('C05 names each fixed copy with visible source facts and filters server pages without old selection leakage',async()=>{
  const api=port(),store=createCollaborationStore(api),{i18n}=createI18nInstance();
  await store.activate(context);
  const row={...store.publications[0]!,title:'June release',activeExternalGrants:2,apiCount:3};
  api.override(input=>input.operation==='publications'?{stage:'publications',page:{items:input.input.kind?[]:[row],nextCursor:null}}:undefined);
  await store.loadPublications();
  const view=mount(CollaborationPanel,{props:{collaboration:store},global:{plugins:[i18n]}});
  expect(view.text()).toContain('June release');expect(view.text()).toContain('Active external grants: 2');
  await store.loadGrants('41');
  await view.get('[data-testid=filter-kind]').setValue('mock');await flushPromises();
  expect(api.calls.at(-1)).toMatchObject({operation:'publications',input:{kind:'mock'}});
  expect(view.text()).not.toContain('June release');expect(view.text()).toContain('No matching copies');
  expect(store.selectedPublicationId).toBe('');
});

it('C03 refuses saved previews without the specific project permission and keeps readable copies',async()=>{
  const {store,view,api}=await documentHarness('project');
  store.access={...store.access!,capabilities:['history.read']};await flushPromises();
  expect(view.find('[data-testid=document-scope]').exists()).toBe(false);
  for(const kind of ['document','mock'])expect(view.get('[data-testid=preview-'+kind+']').attributes('disabled')).toBeDefined();
  expect(store.publications[0]?.id).toBe('41');
  store.access={...store.access!,capabilities:['mock.manage']};await flushPromises();
  expect(view.get('[data-testid=preview-mock]').attributes('disabled')).toBeUndefined();
  expect(view.get('[data-testid=preview-document]').attributes('disabled')).toBeDefined();
  store.access=null;await flushPromises();
  expect(view.get('[data-testid=preview-mock]').attributes('disabled')).toBeDefined();
  expect(api.calls.some(c=>c.operation==='preview-online')).toBe(false);
});
it('C04 rechecks server counts and keeps the last revoked grant visible for an indexed copy',async()=>{
  const api=port(),store=createCollaborationStore(api);await store.activate(context);await store.loadGrants('41');
  const copy=store.publications[0]!,constraints=store.grantConstraints!;
  let active=1;
  api.override(input=>input.operation==='publications'?{stage:'publications',page:{items:[{...copy,activeExternalGrants:active}],nextCursor:null}}:
    input.operation==='grants'?{stage:'grants',page:{items:[{...grant(),revision:2,state:'inactive',reason:'revoked'}],constraints,nextCursor:null}}:undefined);
  await store.loadPublications();active=0;await store.grantCommand('revoke',store.grants[0]!);
  expect(store.publications[0]?.activeExternalGrants).toBe(0);
  expect(store.grants[0]).toMatchObject({state:'inactive',revision:2,reason:'revoked'});
  expect(api.calls.filter(i=>i.operation==='revoke-grant')).toHaveLength(1);
});

it('C12 locates a published local result in the selected project after a fresh access read',async()=>{
  const api=port(),store=createCollaborationStore(api);store.visible=true;
  await store.selectLocal(context,source,'Test');
  expect(api.calls.map(call=>call.operation)).toEqual(['preview-local']);
  await store.confirmUpload();await store.confirmPublication();
  expect(api.calls.map(call=>call.operation)).toEqual(['preview-local','confirm-upload','confirm-publication','access','publications']);
  expect(store.publication?.id).toBe('41');
  expect(store.access?.capabilities).toContain('publication.manage');
});

it('C03 keeps the original review open when navigating to project policy and gives other members contact guidance',async()=>{
  const {view,api,store}=await documentHarness('project');
  expect(view.find('[data-testid=open-sharing-policy]').exists()).toBe(false);
  expect(view.text()).toContain('Contact a workspace owner');
  store.access={...store.access!,effectiveRole:'ADMIN'};
  api.override(input=>input.operation==='open-policy'?{stage:'idle'}:undefined);
  await flushPromises();await view.get('[data-testid=open-sharing-policy]').trigger('click');await flushPromises();
  expect(api.calls.at(-1)).toEqual({operation:'open-policy',context});
  expect(view.find('[data-testid=document-scope]').exists()).toBe(true);
});

it('C12 previews the immutable agent archive only after checking current rights, with no upload or automatic grant',async()=>{
  const api=port(),store=createCollaborationStore(api);
  await store.selectArchive(context,'40','Selected run');
  expect(api.calls.map(call=>call.operation)).toEqual(['access','preview-online']);
  expect(api.calls.at(-1)).toEqual({operation:'preview-online',context,input:{title:'Selected run',source:{kind:'server-report',jobId:'40'},includeEvidence:false}});
  expect(store.preview?.stage).toBe('server');
  const readOnly={...store.access!,capabilities:['history.read' as const]};
  api.override(input=>input.operation==='access'?{stage:'access',access:readOnly}:undefined);
  await store.selectArchive(context,'41','Another run');
  expect(store.preview).toBeNull();
  expect(api.calls.map(c=>c.operation)).toEqual(['access','preview-online','access']);
  expect(store.error).toBe('forbidden');
});

it('C03 refreshes grant constraints on a stale submission without retrying the write', async () => {
  const api=port(), store=createCollaborationStore(api);
  store.context=context;
  await store.loadPublications();
  await store.loadGrants('41');
  api.override(input => input.operation==='create-grant' ? Promise.reject(new Error('grant_policy_disabled')) : undefined);
  await expect(store.createGrant('external',60000,false)).rejects.toThrow('grant_policy_disabled');
  expect(api.calls.filter(row=>row.operation==='create-grant')).toHaveLength(1);
  expect(api.calls.filter(row=>row.operation==='grants')).toHaveLength(2);
  expect(store.error).toBe('grant_policy_disabled');
  expect(store.grantBusy).toBe(false);
});

it('C14 rechecks the role when explicitly refreshing copies after a downgrade', async()=>{
  const api=port(), store=createCollaborationStore(api);
  await store.activate(context);
  await store.loadGrants('41');
  expect(store.access?.capabilities).toContain('publication.manage');
  await store.selectOnline({title:'Report',includeEvidence:false,source:{kind:'server-report',jobId:'12'}});
  expect(store.preview).not.toBeNull();
  api.override(input=>input.operation==='access' ? Promise.resolve({
    stage:'access',access:{...store.access,workspaceRole:'VIEWER',effectiveRole:'VIEWER',capabilities:[],accessRevision:3}
  } as any) : undefined);
  await store.loadPublications({},false,true);
  expect(store.access?.effectiveRole).toBe('VIEWER');
  expect(store.preview).toBeNull();
  expect(store.grants).toEqual([]);
  expect(store.selectedPublicationId).toBeFalsy();
  expect(store.publicationState).toBe('loaded');
});

it('C14 prevents late previews from returning after an access recheck fails',async()=>{
  const api=port(),store=createCollaborationStore(api);
  await store.activate(context);
  let release!:(result:ReturnType<typeof server>)=>void;
  const candidate=new Promise<ReturnType<typeof server>>(resolve=>{release=resolve});
  api.override(input=>input.operation==='preview-online' ? candidate :
    input.operation==='access' ? Promise.reject(new Error('forbidden')) : undefined);
  const reading=store.selectOnline({title:'Fixed',includeEvidence:false,source:{kind:'server-report',jobId:'12'}});
  await expect(store.loadPublications({},false,true)).rejects.toThrow('forbidden');
  release(server());await reading;
  expect(store.preview).toBeNull();
  expect(store.access).toBeNull();
  expect(store.publicationState).toBe('denied');
  expect(api.calls.filter(row=>row.operation==='cancel-preview')).toHaveLength(1);
});

// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { parse, stringify } from 'yaml';
import type { ApiAsset, DebugResult } from '@apitern/core';
import { ApiAssetSchema, ContractWorkspaceSchema, resolveRequestSettings } from '@apitern/core/schema';
import { workspaceFixture } from '../../../../../packages/core/tests/helpers/contractFixtures.js';
import { createI18nInstance } from '../../../src/renderer/src/i18n/index.js';
import { createMemoryApi, ONLINE_SEED_PROJECT_ID } from '../../../src/renderer/src/api/memory.js';
import { createOnlineStore } from '../../../src/renderer/src/stores/online.js';
import { useWorkspaceStore } from '../../../src/renderer/src/stores/workspace.js';
import { useEditorStore } from '../../../src/renderer/src/stores/editor.js';
import type { LocalApiTreeNodeDTO, LocalTreeNodeDTO } from '../../../src/shared/tree-dto.js';
import ResponseViewer from '../../../src/renderer/src/components/ResponseViewer.vue';
import OnlineApiEditor from '../../../src/renderer/src/components/OnlineApiEditor.vue';
import OnlineApiDesign from '../../../src/renderer/src/components/OnlineApiDesign.vue';

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (media: string) => ({
    media, matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
  }) });
});
enableAutoUnmount(afterEach);
const body = () => new DOMWrapper(document.body);
function fixture() {
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = 'zh-CN';
  const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  const asset = project.collections[0]!.apis[0]!;
  asset.contract.request = { protocol: 'http', method: 'GET', baseUrl: 'https://orders.invalid', path: '/customer',
    pathParams: [], query: [], headers: [], cookies: [], body: { kind: 'none' }, auth: { kind: 'none' } };
  asset.contract.responses = [{ kind: 'inline', status: '200', id: crypto.randomUUID(), description: '订单',
    headers: {}, content: { 'application/json': { examples: [{ kind: 'inline', name: '已有示例', id: crypto.randomUUID(), value: { total: 7 } }] } } }];
  const startedAt = '2026-12-01T01:00:00.123Z', finishedAt = '2026-12-01T01:00:00.456Z';
  const text = '{"order":42,"data":[{"password":"fake-1","accessToken":"fake-2","cookie":"sid=fake-3"}],"memo":"Bearer fake-4"}';
  const result: DebugResult = {
    runId: 'debug-example', source: { sourceKind: 'asset', locator: { workspaceId: 'w', groupId: 'g', projectId: project.id,
      collectionId: project.collections[0]!.id, apiId: asset.contract.id, folderIds: [] }, sourceApiRevision: 'old-api' },
    sourceProjectRevision: 'revision', executionSnapshotRevision: 'snapshot', mode: 'request', startedAt, finishedAt,
    run: { collectionName: 'Orders', startedAt, finishedAt, total: 1, passed: 1, failed: 0 }, outcomes: [],
    exchanges: [{ source: { sourceKind: 'unavailable' }, rowIndex: 0, hopIndex: 0, order: 1, transportState: 'responded',
      settings: resolveRequestSettings(), startedAt, finishedAt, durationMs: 333,
      response: { status: 200, headers: [['Content-Type','application/json; charset=utf-8'],['Set-Cookie','fake-5']], cookies: ['fake-6'],
        body: { kind: 'text', text, contentBytes: text.length, truncated: false } } }],
    exchangeTotal: 1, omittedExchangeCount: 0,
    replay: { mode: 'request', sourceKind: 'asset', parameters: {}, fields: [], available: false }, console: [], warnings: [],
  };
  function viewer(api: ApiAsset = asset): VueWrapper {
    const options = { props: { result, exampleTarget: { subject: 'initial', api } }, global: { plugins: [i18n] } };
    return mount(ResponseViewer, options);
  }
  return { i18n, project, asset, result, viewer };
}
const trigger = '[data-testid="response-example-capture"]';
const confirm = '[data-testid="response-example-confirm"]';
const preview = '[data-testid="response-example-preview"]';
function firstApi(node: LocalTreeNodeDTO): LocalApiTreeNodeDTO | undefined {
  if (node.kind === 'api') return node;
  for (const child of node.children ?? []) {
    const match = firstApi(child);
    if (match) return match;
  }
}
describe('captured response examples', () => {
  it('previews a masked copy, allows cancellation, then appends once without touching the request, previous examples or tests', async () => {
    const { asset, result, viewer } = fixture();
    const before = JSON.parse(JSON.stringify(asset)) as ApiAsset;
    const wrapper = viewer();
    await wrapper.get(trigger).trigger('click'); await flushPromises();
    expect(body().get(preview).text()).toContain('42');
    expect(body().get(preview).text()).not.toContain('fake-');
    expect(body().get(confirm).text()).toBe('添加到草稿');
    await body().get('[data-testid="response-example-cancel"]').trigger('click');
    expect(asset).toEqual(before);
    await wrapper.get(trigger).trigger('click'); await flushPromises();
    await body().get('[data-testid="response-example-name"]').setValue('订单 42');
    const add = body().get(confirm);
    await add.trigger('click'); await add.trigger('click'); await flushPromises();
    const saved = ApiAssetSchema.parse(asset);
    expect(saved.contract.responses).toHaveLength(1);
    expect(saved.contract.responses[0]).toMatchObject({ kind: 'inline', description: '订单', headers: {}, content: {
      'application/json': { examples: [{ name: '已有示例', value: {total: 7} }, { name: '订单 42', value: { order: 42 } }] },
    } });
    expect(JSON.stringify(saved)).not.toContain('fake-');
    expect(saved.contract.request).toEqual(before.contract.request);
    expect(saved.cases).toEqual(before.cases);
    expect(JSON.stringify(result)).toContain('fake-1');
    expect(wrapper.text()).toContain('未保存');
  });

  it('preserves a local example as a draft through request-only save and persists it on full save', async () => {
    const { result, viewer } = fixture();
    const api = createMemoryApi();
    api.seedWorkspace();
    const workspace = useWorkspaceStore(api);
    await workspace.open(await api.wsPickDirectory());
    const editor = useEditorStore(api, () => ({root: workspace.root, readOnly: workspace.readOnly}));
    const { locator } = firstApi(workspace.tree!)!;
    await editor.load(locator);
    const baseline = await api.apiGet(locator);
    if (result.source.sourceKind !== 'asset') throw new Error('Missing asset');
    result.source.locator = locator;
    result.exchanges[0]!.response!.status = 208;
    const wrapper = viewer(editor.api!);
    await wrapper.get(trigger).trigger('click'); await flushPromises();
    await body().get(confirm).trigger('click');
    expect(editor.dirty).toBe(true);
    await editor.saveRequestDraft();
    expect((await api.apiGet(locator)).api.contract.responses).toEqual(baseline.api.contract.responses);
    expect(editor.dirty).toBe(true);
    await editor.save();
    expect(editor.dirty).toBe(false);
    const saved = (await api.apiGet(locator)).api;
    expect(saved.contract.responses.at(-1)).toMatchObject({ status:'208', content: { 'application/json': { examples: [{value: {order:42}}] } } });
    expect(saved.cases).toEqual(baseline.api.cases);
    expect(JSON.stringify(saved)).not.toContain('fake-');
  });

  it('retains safe text and masks embedded authorization and sensitive fields before confirming a previous result', async () => {
    const { result, viewer } = fixture();
    const response = result.exchanges[0]!.response!;
    const text = 'order=42\nCookie: sid=fake-1\n<token>fake-2</token>\nAuthorization: Bearer fake-3\nresult={"password":"fake-4"}\nprivateKey=fake-5';
    response.body = {kind:'text', text, contentBytes:text.length, truncated:false};
    response.contentType = 'text/plain';
    const wrapper = viewer();
    await wrapper.setProps({stale:true});
    await wrapper.get(trigger).trigger('click'); await flushPromises();
    expect(body().get(preview).text()).toContain('order=42');
    expect(body().get(preview).text()).not.toContain('fake-');
    expect(body().text()).toContain('上次结果');
    expect(body().get('[data-testid="response-example-source"]').text()).toContain('old-api');
  });

  it('rejects a conflicting shared response and disables confirmation when the target is no longer writable', async () => {
    const { asset, viewer } = fixture();
    const id = crypto.randomUUID();
    asset.contract.responses = [{kind:'componentRef',id:crypto.randomUUID(),componentId:id,expectedKind:'response'}];
    const target = {subject:'initial',api:asset,components:[{kind:'response' as const, formatVersion:1 as const, id, name:'共享响应',description:'',
      definition:{status:'200',description:'订单',headers:{},content:{}}}]};
    const wrapper = viewer();
    await wrapper.setProps({exampleTarget:target});
    await wrapper.get(trigger).trigger('click'); await flushPromises();
    expect(body().get(confirm).attributes('disabled')).toBeDefined();
    expect(body().text()).toContain('共享响应');
    await body().get('[data-testid="response-example-cancel"]').trigger('click');
    asset.contract.responses = [];
    await wrapper.get(trigger).trigger('click'); await flushPromises();
    const button = body().get(confirm);
    await wrapper.setProps({exampleTarget:{...target, disabled:true}});
    await button.trigger('click');
    expect(asset.contract.responses).toEqual([]);
    expect(target.components[0]!.definition.content).toEqual({});
  });

  it.each(['md','html','openapi-3.0','openapi-3.1'])('keeps saved folders separate from the draft and same-named APIs for %s', async format=>{
    const {project,asset,i18n}=fixture(), module=project.collections[0]!;
    const nested=ApiAssetSchema.parse(asset); nested.contract.id=crypto.randomUUID(); nested.contract.request.path='/nested';
    const folder={id:crypto.randomUUID(),name:'Same folder',apis:[nested],folders:[],preOperations:[],postOperations:[]};
    module.folders.push(folder);
    project.collections.push({...module,id:crypto.randomUUID(),name:'Other module',folders:[{...folder,id:crypto.randomUUID(),apis:[{...asset,contract:{...asset.contract,id:crypto.randomUUID()}}]}],apis:[]});
    const draft=ApiAssetSchema.parse(asset);draft.contract.request.path='/unsaved';
    const saveFile=vi.fn().mockResolvedValue('');
    const wrapper=mount(OnlineApiDesign,{props:{project,asset:draft,invalid:false,readOnly:true,revision:'saved-1',saveFile},global:{plugins:[i18n]}});
    const scope=wrapper.get('[data-testid="online-design-scope"]');
    expect(scope.text()).toContain('Other module / Same folder');
    await scope.setValue('folder:'+module.id+'/'+folder.id);
    await wrapper.get('[data-testid="online-design-format"] input[value="'+format+'"]').setValue();
    expect(saveFile).not.toHaveBeenCalled();
    expect(wrapper.get('[data-testid="design-scope-preview"]').text()).toContain('/nested');
    await wrapper.get('[data-testid="online-design-export"]').trigger("click"); await flushPromises();
    const content=saveFile.mock.calls[0]?.[1];
    expect(content).toContain('/nested');expect(content).not.toContain('/unsaved');expect(content).not.toContain('/customer');
    if(format.startsWith('openapi')) expect(Object.keys(JSON.parse(content).paths)).toEqual(['/nested']);
  });
  it('keeps read-only online previews, snippets and export available without leaking credentials or projecting an invalid draft', async () => {
    const {project, asset, i18n} = fixture();
    asset.contract.request.auth = {kind:'bearer',token:{id:'fake-secret-ref',policy:'local'}};
    const saveFile = vi.fn().mockResolvedValue('');
    const wrapper = mount(OnlineApiDesign,{props:{project,asset,invalid:false,readOnly:true,revision:'saved-1',saveFile},global:{plugins:[i18n]}});
    const button = wrapper.get('[data-testid="online-design-export"]');
    expect(wrapper.get('[data-testid="design-content"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('details[data-testid="online-design-source"]').text()).toContain('saved-1');
    expect(wrapper.get('details[data-testid="document-response-example"] summary').text()).toContain('已有示例');
    expect(wrapper.get('details[data-testid="document-response-example"] pre').text()).toContain('total');
    expect(wrapper.get('[data-testid="snippet-code"]').text()).toContain('Bearer');
    await button.trigger('click'); await flushPromises();
    expect(saveFile).toHaveBeenCalledOnce();
    expect(saveFile.mock.calls[0]?.[1]).not.toContain('fake-secret-ref');
    await wrapper.setProps({invalid:true});
    expect(wrapper.find('[data-testid="snippet-code"]').exists()).toBe(false);
    expect(button.attributes('disabled')).toBeDefined();
  });

  it.each([['3.0','json','3.0.3'],['3.1','yaml','3.1.0']] as const)('exports only the visible online draft as OpenAPI %s %s with typed constraints', async (version, encoding, expected) => {
    const {project,asset,i18n} = fixture();
    const draft = ApiAssetSchema.parse(asset);
    draft.contract.request.path = '/draft';
    draft.contract.request.auth = {kind:'bearer',token:{id:'fake-secret-ref',policy:'local'}};
    const reply = draft.contract.responses[0]!;
    if(reply.kind !== 'inline') throw new Error('expected inline response');
    reply.content['application/json']!.schema = {kind:'scalar',type:'integer',nullable:true,maximum:106,minimum:1,default:0};
    const saveFile = vi.fn().mockResolvedValue('out.'+encoding);
    const wrapper = mount(OnlineApiDesign,{props:{project,asset:draft,invalid:false,readOnly:true,revision:'saved-1',saveFile},global:{plugins:[i18n]}});
    const formats = wrapper.get('[data-testid="online-design-format"]');
    expect(formats.text()).toContain('OpenAPI '+version);
    await formats.get('input[value="openapi-'+version+'"]').setValue();
    await wrapper.get('[data-testid="online-design-encoding"] input[value="'+encoding+'"]').setValue();
    await wrapper.get('[data-testid="online-design-export"]').trigger('click');
    await flushPromises();
    expect(saveFile).toHaveBeenCalledOnce();
    const [name,content] = saveFile.mock.calls[0]!;
    expect(name).toBe('api.openapi.'+encoding);
    expect(content).not.toContain('fake-secret-ref');
    const doc = encoding === 'json' ? JSON.parse(content) : parse(content);
    expect(doc.openapi).toBe(expected);
    expect(Object.keys(doc.paths)).toEqual(['/draft']);
    expect(doc.paths['/draft'].get.responses['200'].content['application/json'].schema).toMatchObject({
      maximum:106,minimum:1,default:0,...(version==='3.0'?{type:'integer',nullable:true}:{type:['integer','null']}),
    });
    expect(asset.contract.request.path).toBe('/customer');
    expect(wrapper.text()).toContain('out.'+encoding);
  });

  it('requires a fresh confirmation for lossy online exports and discards it on cancellation, draft or format changes', async () => {
    const {project,asset,i18n} = fixture();
    const response = asset.contract.responses[0]!;
    if(response.kind !== 'inline') throw new Error('expected inline response');
    response.content['application/json']!.schema = {kind:'scalar',type:'null'};
    const saveFile = vi.fn().mockResolvedValue('');
    const wrapper = mount(OnlineApiDesign,{props:{project,asset,invalid:false,readOnly:false,revision:'saved-1',saveFile},global:{plugins:[i18n]}});
    const format = wrapper.get('[data-testid="online-design-format"]');
    await format.get('input[value="openapi-3.0"]').setValue();
    const start = () => wrapper.get('[data-testid="online-design-export"]').trigger('click');
    const confirm = '[data-testid="online-design-confirm"]';
    await start();
    const notice = wrapper.get('[data-testid="online-design-diagnostics"]');
    expect(notice.text()).toContain('null');
    expect(notice.text()).toContain('responses');
    expect(notice.text()).toContain('OPENAPI_NULL_SCHEMA_UNSUPPORTED');
    expect(wrapper.get(confirm).text()).toBe('仍然导出');
    await wrapper.get('[data-testid="online-design-cancel"]').trigger('click');
    expect(wrapper.find(confirm).exists()).toBe(false);
    await start();
    await wrapper.setProps({revision:'saved-2'});
    expect(wrapper.find(confirm).exists()).toBe(false);
    await start();
    await format.get('input[value="openapi-3.1"]').setValue();
    expect(wrapper.find(confirm).exists()).toBe(false);
    await format.get('input[value="openapi-3.0"]').setValue();
    await start();
    const changed=ApiAssetSchema.parse(asset);
    changed.contract.request.path='/updated';
    await wrapper.setProps({asset:changed});
    expect(wrapper.find(confirm).exists()).toBe(false);
    await start();
    expect(saveFile).not.toHaveBeenCalled();
    await wrapper.get(confirm).trigger('click');
    await flushPromises();
    expect(saveFile).toHaveBeenCalledOnce();
    expect(JSON.parse(saveFile.mock.calls[0]![1]).paths['/updated']).toBeDefined();
    expect(wrapper.find(confirm).exists()).toBe(false);
  });

  it('blocks structural errors with a location, and never offers a save without a projection or file boundary', async () => {
    const {project,asset,i18n} = fixture();
    asset.contract.responses=[];
    const saveFile = vi.fn().mockResolvedValue('');
    const wrapper = mount(OnlineApiDesign,{props:{project,asset,invalid:false,readOnly:false,revision:'saved-1',saveFile},global:{plugins:[i18n]}});
    await wrapper.get('[data-testid="online-design-format"] input[value="openapi-3.1"]').setValue();
    const exportButton = '[data-testid="online-design-export"]';
    await wrapper.get(exportButton).trigger('click');
    expect(wrapper.get('[data-testid="online-design-diagnostics"]').text()).toContain('contract.responses');
    expect(wrapper.text()).toContain('至少');
    expect(wrapper.find('[data-testid="online-design-confirm"]').exists()).toBe(false);
    await wrapper.setProps({invalid:true});
    expect(wrapper.get(exportButton).attributes('disabled')).toBeDefined();
    await wrapper.setProps({invalid:false,saveFile:undefined});
    expect(wrapper.find(exportButton).exists()).toBe(false);
    expect(saveFile).not.toHaveBeenCalled();
  });

  it('binds confirmation to the original API, result and selected exchange, never copying an incomplete body', async () => {
    const { asset, result, viewer } = fixture();
    const old = result.exchanges[0]!;
    result.exchanges.push({ ...old, order: 2, response: { ...old.response!, status: 503, headers: [],
      body: { kind: 'text', text: 'offline', contentBytes: 7, truncated: false } } });
    result.exchangeTotal = 2;
    const wrapper = viewer();
    await wrapper.get(trigger).trigger('click'); await flushPromises();
    expect(body().get(preview).text()).toContain('offline');
    const oldButton = body().get(confirm);
    await wrapper.get('[data-testid="response-tab-exchanges"]').trigger('click');
    await wrapper.get('[data-testid="response-exchange-1"]').trigger('click');
    await oldButton.trigger('click');
    expect(asset.contract.responses).toHaveLength(1);
    await wrapper.get('[data-testid="response-tab-body"]').trigger('click');
    await wrapper.get(trigger).trigger('click'); await flushPromises();
    const nextButton = body().get(confirm);
    const other = fixture().asset;
    other.contract.id = crypto.randomUUID();
    await wrapper.setProps({ exampleTarget: { subject: 'another-tab', api: other } });
    await nextButton.trigger('click');
    expect(asset.contract.responses).toHaveLength(1);
    expect(other.contract.responses).toHaveLength(1);
    expect(wrapper.find(trigger).exists()).toBe(false);
    await wrapper.setProps({ exampleTarget: { subject: 'initial', api: asset }, result: { ...result, exchanges: [{ ...old,
      response: { ...old.response!, body: { kind: 'text', text: 'partial', contentBytes: 120, truncated: true } } }] } });
    expect(wrapper.find(trigger).exists()).toBe(false);
  });

  it('round-trips a new media type, pending documentation and request edits through normal online save', async () => {
    const { project, asset, i18n, result, viewer } = fixture();
    const api = createMemoryApi();
    const online = createOnlineStore({ api, storage: sessionStorage });
    sessionStorage.clear();
    online.addProfile('http://127.0.0.1:8080', '测试');
    await online.login('alice', 'password8'); await online.refreshWorkspaces(); await online.openWorkspace(online.workspaces[0]!);
    const path = ONLINE_SEED_PROJECT_ID + '/collections/示例集合/apis/示例接口/api.yaml';
    const workspaceId = online.activeWorkspaceId!;
    await api.onlineFilePut({ workspaceId, path, content: stringify(asset), baseVersion: 1 });
    await online.selectNode('api', path);
    online.execution.project = project;
    const put = vi.spyOn(api, 'onlineFilePut');
    const download = vi.spyOn(api, 'debugSaveProjected').mockResolvedValue('saved.md');
    const wrapper = mount(OnlineApiEditor, { props: { online, api }, global: { plugins: [i18n] } });
    await wrapper.get('[data-testid="online-editor-url"]').setValue('/orders/draft');
    await wrapper.get('[data-testid="online-design-tab"]').trigger('click');
    await wrapper.get('[data-testid="design-content"]').setValue('订单说明');
    expect(wrapper.get('[data-testid="design-readable-document"]').text()).toContain('订单说明');
    expect(wrapper.get('[data-testid="snippet-code"]').text()).toContain('/orders/draft');
    await wrapper.get('[data-testid="snippet-language-javascript"]').trigger('click');
    expect(wrapper.get('[data-testid="snippet-code"]').text()).toContain('fetch(');
    await wrapper.get('[data-testid="online-design-export"]').trigger('click');
    expect(download.mock.calls[0]?.[1]).toContain('订单说明');
    await wrapper.get('[data-testid="online-debug-tab"]').trigger('click');
    result.exchanges[0]!.response!.status = 201;
    const response = viewer(online.editorApi!);
    await response.get(trigger).trigger('click'); await flushPromises();
    await body().get(confirm).trigger('click');
    expect(put).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="online-save-btn"]').trigger('click'); await flushPromises();
    expect(put).toHaveBeenCalledOnce();
    const file = (await api.onlineFilesGet({workspaceId, paths:[path]})).files[0]!;
    const saved = ApiAssetSchema.parse(parse(file.content));
    expect(saved.documentation).toBe('订单说明');
    expect(saved.contract.responses[1]).toMatchObject({ status: '201', content: { 'application/json': { examples: [{ value: {order:42} }] } } });
    expect(saved.contract.request.path).toBe('/orders/draft');
    expect(saved.cases).toEqual(asset.cases);
    expect(file.content).not.toContain('fake-');
  });
});

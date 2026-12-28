/** Self-contained CI160 synthetic exercise. Upgrade only copies of the dedicated template. */
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { encodeContractProjectFiles, fileStorage } from '../packages/core/dist/index.js';

const collectionId = '92000000-0000-4000-8000-000000000160';
const names = {
  text: '文本与枚举', graphql: 'GraphQL 多操作', xml: 'XML 命名空间', binary: '二进制文件',
  multipart: '多部分表单', json: 'JSON 嵌套订单', urlencoded: '表单 URL 编码', none: '无正文',
};
const quantity = { kind: 'scalar', type: 'integer', minimum: 1, maximum: 5 };
const string = { kind: 'scalar', type: 'string' };
const object = (properties, required = Object.keys(properties)) => ({ kind: 'object', properties, required, additionalProperties: true });
const upload = { minBytes: 2, maxBytes: 5, extensions: ['.bin'], mediaTypes: ['application/octet-stream'] };
const sample = () => ({ path: '', sampleBytes: 3 });
const field = (name, value) => ({ id: randomUUID(), name, value, enabled: true });
function inputs() {
  return {
    text: { kind: 'text', mediaType: 'text/custom', content: 'abcde', required: true,
      schema: { ...string, minLength: 2, maxLength: 5, pattern: '^[a-z]+$', enum: ['ab','abcde'], examples: ['ab','abcde'] } },
    graphql: { kind: 'graphql', operationName: 'Search',
      query: 'query Search($qty: Int! = 3) { orders }\nquery Detail($id: ID!) { order }', variables: '{"qty":4}',
      variableSchemas: { Search: object({ qty: { ...quantity, default: 3 } }, []) } },
    xml: { kind: 'xml', mediaType: 'application/xml',
      content: '<o:order xmlns:o="urn:q" qty="3"><o:qty>2</o:qty><memo>QA-preserve</memo></o:order>',
      schema: object({ '/{urn:q}order/@qty': quantity, '/{urn:q}order/{urn:q}qty': { kind: 'array', minItems: 1, maxItems: 2, items: quantity } }) },
    binary: { kind: 'binary', file: sample(), contentType: 'application/octet-stream', upload },
    multipart: { kind: 'multipart', entries: [{ kind: 'text', ...field('amount','3') }, { kind: 'text', ...field('memo','QA-note') },
      { id: randomUUID(), kind: 'file', name: 'item', filename: 'sample.bin', file: sample(), contentType: 'application/octet-stream',
        upload: { ...upload, minFiles: 1, maxFiles: 2 }, enabled: true }], schema: object({ item: string, memo: string, amount: quantity }, ['item','amount']) },
    json: { kind: 'json', content: '{"nested":{"qty":3},"memo":"QA-json"}',
      schema: { ...object({ nested: object({ qty: quantity }), memo: string }),
        examples: [{ nested: { qty: 1 }, memo: '示例一' }, { nested: { qty: 5 }, memo: '示例二' }] } },
    urlencoded: { kind: 'urlencoded', fields: [field('amount','3'), field('memo','中文 + a&b')], schema: object({ amount: quantity, memo: string }, ['amount']) },
    none: { kind: 'none' },
  };
}
function parameter(name, value) {
  return { kind: 'inline', ...field(name, value), required: true, description: name === 'QA-count' ? '合成验证标记' : '整数 1～5',
    schema: name === 'QA-count' ? { ...string, minLength: 3, maxLength: 32 } : { ...quantity, default: Number(value) } };
}
function response(status, description, marker) {
  return { kind: 'inline', id: randomUUID(), status, description, headers: { 'X-QA-Mode': marker },
    content: { 'application/json': { schema: object({ ok: { kind: 'scalar', type: 'boolean' }, item: string }, []),
      examples: [{ kind: 'inline', id: randomUUID(), name: '示例 ' + status, value: { ok: true, item: marker } }] },
      'text/plain': { schema: string, examples: [] } } };
}
export function createPracticeCollection() {
  const bodies = inputs();
  const apis = Object.keys(names).map((kind, index) => {
    const name = '0' + (index + 1) + ' ' + names[kind];
    return { contract: { formatVersion: 1, id: randomUUID(),
      metadata: { name, description: 'CI160 · 契约练习', tags: ['CI160'], version: '1.0.0', status: 'draft' },
      request: { protocol: 'http', method: 'POST', baseUrl: '{{fixtureOrigin}}', path: '/echo/lab-' + kind + '/{orderId}',
        pathParams: [parameter('orderId','3')], query: [parameter('pageSize','2')], headers: [parameter('X-QA-Header','2')],
        cookies: [parameter('QA-count','qa-lab-count')], auth: { kind: 'none' }, body: bodies[kind] },
      responses: [response('200','成功','first'), response('202','已受理','second')] },
      documentation: '# ' + name + '\n\n使用本场回显服务。\n', cases: [] };
  });
  return revisePracticeCollection({ id: collectionId, name: '契约练习', variables: {}, preOperations: [], postOperations: [], folders: [], apis });
}

const failureId = 'ci160-expected-failure';
const status = expected => ({ id: 'status', target: 'status', match: 'first', op: 'eq', expected });
export function revisePracticeCollection(source) {
  if (source.id !== collectionId || source.name !== '契约练习' || source.apis.length !== 8) throw Error('仅支持 CI160 契约练习模板');
  const result = structuredClone(source);
  for (const [kind, title] of Object.entries(names)) {
    const api = result.apis.find(a => a.contract.request.path === '/echo/lab-' + kind + '/{orderId}');
    if (!api || api.contract.request.body.kind !== kind) throw Error('模板缺少对应输入 ' + kind);
    const request = api.contract.request;
    request.cookies[0] = { ...parameter('QA-count', 'qa-lab-count'), id: request.cookies[0].id };
    const base = { id: 'base', name: '回显 ' + title, scope: 'base', parameters: {}, preOperations: [], postOperations: [],
      assertions: [status('200'), { id: 'echo-item', target: 'bodyJson', match: 'first', path: '$.item', op: 'regex', expected: '^lab-' + kind + '/[1-5]$' }],
      tags: [], extractors: [{ id: 'echo-item', name: 'echo_' + kind, selector: { target: 'bodyJson', match: 'first', path: '$.item' },
        required: true, sensitive: false, method: 'value' }] };
    api.cases = [base, ...api.cases.filter(c => c.scope !== 'base' || !['base', failureId].includes(c.id))];
    if (kind === 'json') api.cases.push({ ...base, id: failureId, name: '预期失败 · 回显返回 200，错误期望 201',
      requestOverride: { ...structuredClone(request), path: '/echo/lab-negative/4', pathParams: [],
        body: { kind: 'json', content: '{"nested":{"qty":4},"memo":"negative"}' } },
      assertions: [status('201')], extractors: [] });
  }
  return result;
}

async function practiceTemplate(source) {
  if (!source || !existsSync(source)) throw Error('缺少验收工作区模板');
  const loaded = await fileStorage.load(source);
  if (loaded.readOnly || loaded.problems.length) throw Error('请检查模板格式');
  const group = loaded.workspace.groups.find(g => g.id === '82000000-0000-4000-8000-000000000002');
  const project = group?.projects.find(p => p.id === '82000000-0000-4000-8000-000000000003');
  const index = project?.collections.findIndex(c => c.id === collectionId);
  if (index === undefined || index < 0) throw Error('找不到 CI160 专用项目');
  const before = encodeContractProjectFiles(project).files;
  project.collections[index] = revisePracticeCollection(project.collections[index]);
  const after = encodeContractProjectFiles(project).files;
  return { before, after, group, project };
}

/** Inspect what ships, independently from the in-memory generator. Never repair in place. */
export async function checkPracticeTemplate(source) {
  const { before, after } = await practiceTemplate(source);
  if (before.size !== after.size || [...after].some(([name, content]) => before.get(name) !== content))
    throw Error('契约练习与回显服务不匹配。请从原模板生成独立副本，再检查交付目录。');
}

/** Write an isolated upgraded workspace without changing the original template. */
export async function upgrade(source, output) {
  if (!source || !output || existsSync(output) || resolve(output).startsWith(resolve(source) + sep))
    throw Error('请指定模板路径和独立、尚不存在的输出目录');
  source = resolve(source);
  output = resolve(output);
  const { before, after, group, project } = await practiceTemplate(source);
  cpSync(source, output, { recursive: true, force: false, errorOnExist: true });
  for (const [path, content] of after) {
    if (before.get(path) === content) continue;
    if (!path.startsWith('collections/' + collectionId + '/') || path.includes('..')) throw Error('非练习文件');
    const file = join(output, 'groups', group.id, 'projects', project.id, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  await checkPracticeTemplate(output);
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [source, output] = process.argv.slice(2);
  if (source === '--check') await checkPracticeTemplate(output);
  else await upgrade(source, output);
}

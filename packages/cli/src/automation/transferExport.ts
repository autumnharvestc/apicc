import { z } from "zod";
import { buildDocumentProjection, DocumentScopeSchema, exportOpenapi, renderDocumentHtml, renderDocumentMarkdown,
  type DocumentDiagnostic, type DocumentProjection, type DocumentScope } from "@apitern/core";
import type { Operation, OperationContext } from "./operations.js";
import { apis } from "./catalog.js";
import { projectStore } from "./transferImport.js";
import { digest } from "./transferStore.js";
import { generateBusinessClient } from "./generateClient.js";

const options = z.object({ revision: z.string().min(1).max(256).optional(), scope: DocumentScopeSchema.optional(),
  allowLossy: z.boolean().default(false) });
const exportSpec = options.extend({ format: z.enum(["openapi-3.0","openapi-3.1","html","markdown","design"]),
  apiPath: z.string().min(1).max(4096).optional() });
const ref = z.object({ artifactId: z.uuid() });
const savedArtifact = z.object({ revision: z.string(), fileName: z.string(), content: z.string(), digest: z.string() }).strict();

function target(ctx: OperationContext, input: z.infer<typeof exportSpec>): DocumentScope {
  if (input.revision !== undefined && ctx.project.revision !== input.revision) throw new Error("export-conflict");
  if (input.format === "design") {
    if (!input.apiPath || !input.revision || input.scope) throw new Error("export-api-required");
    const row = Array.from(apis(ctx.project)).find(item => item.apiPath === input.apiPath);
    if (!row) throw new Error("export-api-required");
    return { kind: "apis", contractIds: [row.api.contract.id] };
  }
  if (input.apiPath) throw new Error("export-scope");
  return input.scope ?? { kind: "project" };
}
function diagnosticSummary(diagnostics: DocumentDiagnostic[]) {
  return { lossy: diagnostics.some(d => d.lossy), diagnosticCount: diagnostics.length,
    diagnostics: diagnostics.slice(0, 100).map(({ code, severity, lossy, ownerId }) => ({ code, severity, lossy, ownerId })) };
}

// Keep published schemas, named examples and the case table. Runtime input values and local filenames
// are not part of the shareable design, even when their field names look innocuous.
function publicDocumentation(projection: DocumentProjection) {
  for (const api of projection.apis) {
    const request = api.request;
    let hidden = false;
    const omit = (value: string) => { hidden ||= !!value; return value ? "[已省略 / omitted]" : value; };
    for (const item of [...request.headers, ...request.query, ...request.pathParams, ...request.cookies]) {
      if ("value" in item && item.value) item.value = omit(item.value);
    }
    if (request.protocol === "soap") request.envelope = omit(request.envelope);
    if (request.protocol === "websocket" && request.message) request.message = omit(request.message);
    if (request.protocol === "http") {
      const body = request.body;
      if ("content" in body && body.content) {
        const placeholder = omit(body.content);
        body.content = body.kind === "json" ? JSON.stringify(placeholder) : placeholder;
      }
      if (body.kind === "graphql") {
        body.query = omit(body.query);
        if (body.variables) body.variables = omit(body.variables);
      }
      if (body.kind === "urlencoded") for (const field of body.fields) field.value = omit(field.value);
      if (body.kind === "multipart") for (const part of body.entries) {
        if (part.kind === "text") part.value = omit(part.value);
        else if (part.filename) part.filename = omit(part.filename);
      }
    }
    const warn = (code: string, message: string, lossy: boolean) => {
      const issue: DocumentDiagnostic = { code, message, path: api.request.path, ownerId: api.contractId, lossy, severity: "warning" };
      projection.diagnostics.push(issue);
      api.diagnostics.push(issue);
    };
    if (!api.responses.length) warn("EXPORT_RESPONSES_MISSING", "此接口没有已保存的响应定义。 No response is defined for this API.", true);
    if (hidden) warn("EXPORT_RUNTIME_VALUES_OMITTED",
      "已省略运行时输入值和本机文件名，保留已声明的设计示例。 Runtime values and local filenames are omitted. Published examples remain available.", false);
  }
}

async function prepareExport(ctx: OperationContext, input: z.infer<typeof exportSpec>, generate = false) {
  const scope = target(ctx, input), snapshot = ctx.project.snapshot;
  const projection = buildDocumentProjection(snapshot, scope);
  if (!projection.apis.length || projection.diagnostics.some(d => d.severity === "error" && d.path.startsWith("scope.")))
    throw new Error("export-scope");
  let text: string, fileName: string, details: Record<string, unknown> = {}, diagnostics = projection.diagnostics;
  const { format } = input;
  if (format === "markdown" || format === "html" || format === "design") publicDocumentation(projection);
  if (format === "openapi-3.0" || format === "openapi-3.1") {
    const result = exportOpenapi(snapshot, scope, { version: format === "openapi-3.1" ? "3.1" : "3.0", allowLossy: input.allowLossy });
    diagnostics = result.diagnostics;
    if (result.blocked) return { format, status: "blocked", requiresLossConfirmation: diagnostics.some(d => d.lossy),
      ...diagnosticSummary(diagnostics) };
    text = JSON.stringify(result.document, null, 2) + "\n";
    fileName = format + ".json";
    if (generate) {
      const sourceDigest = digest(text);
      const generated = generateBusinessClient(result.document, sourceDigest);
      text = generated.text;
      fileName = "client.ts";
      details = { sourceFormat: format, sourceDigest, operationCount: generated.operationCount, limitations: generated.limitations };
    }
  } else if (format === "html") {
    text = renderDocumentHtml(projection);
    fileName = "documentation.html";
  } else {
    text = renderDocumentMarkdown(projection);
    fileName = "documentation.md";
    if (format === "design") {
      fileName = "design.md";
      text = "# 接口设计\n\n- 公开定位 " + input.apiPath + "\n- 定义版本 " + ctx.project.revision + "\n\n" +
        text.replaceAll("### Test cases", "### 用例 / Test cases");
    }
  }
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length > 4 * 1024 * 1024) throw new Error("transfer-budget");
  const revision = ctx.project.revision, checksum = digest(bytes);
  ctx.signal.throwIfAborted();
  const store = projectStore(ctx, "artifact");
  const receipt = store.put({ revision, fileName, content: text, digest: checksum });
  if (ctx.writeArtifact) {
    try { await ctx.writeArtifact(fileName, bytes); }
    catch (error) { store.consume(receipt.id); throw error; }
  }
  return { status: "ready", artifactId: receipt.id, fileName, expiresAt: receipt.expiresAt, revision,
    format: generate ? "typescript" : format, count: projection.apis.length, digest: checksum, byteLength: bytes.length,
    ...diagnosticSummary(diagnostics), ...details };
}
export const exportOperations: Operation[] = [
  { name: "export-project", description: "按项目、模块、接口或标签导出脱敏设计。单接口设计需要公开定位与版本。",
    access: "read", input: exportSpec, execute: (ctx, input) => prepareExport(ctx, input) },
  { name: "artifact-read", description: "按字节偏移读取本项目的有效导出制品，内容使用 Base64，不能指定宿主路径。",
    access: "read", input: ref.extend({ offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(16384).default(8192) }),
    async execute(ctx, { artifactId, offset, limit }) {
      const record = projectStore(ctx, "artifact").get(artifactId);
      const item = savedArtifact.parse(record.value);
      if (item.revision !== ctx.project.revision || item.digest !== digest(item.content)) throw new Error("transfer-unavailable");
      const bytes = Buffer.from(item.content, "utf8");
      if (offset >= bytes.length) throw new Error("transfer-offset");
      const part = bytes.subarray(offset, offset + limit);
      return { artifactId, expiresAt: record.expiresAt, fileName: item.fileName, byteLength: bytes.length, digest: item.digest,
        offset, contentBase64: part.toString("base64"), ...(offset + part.length < bytes.length && { nextOffset: offset + part.length }) };
    } },
  { name: "artifact-revoke", description: "撤销当前主体在本项目的导出制品。传入 artifactId 或 1 至 32 个不同的 artifactIds，任一不可用则整批不撤销。",
    access: "write", input: ref.partial().extend({ artifactIds: z.array(z.uuid()).min(1).max(32).optional() }),
    async execute(ctx, { artifactId, artifactIds }) {
      if ((artifactId === undefined) === (artifactIds === undefined)) throw new Error("export-scope");
      const selected: string[] = artifactIds ?? [artifactId];
      ctx.signal.throwIfAborted();
      projectStore(ctx, "artifact").revokeArtifacts(selected);
      return artifactId ? { status: "revoked", artifactId } : { status: "revoked", count: selected.length };
    } },
  { name: "generate-client", description: "从选定的公开 OpenAPI 3.1 文档生成 TypeScript 业务 HTTP 客户端。",
    access: "read", cliOnly: true, input: options,
    execute: (ctx, input) => prepareExport(ctx, { ...input, format: "openapi-3.1" }, true) },
];

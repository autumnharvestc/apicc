import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { contractAiView, prepareAiContext, projectAiAsset, redactAiText, renderContractMarkdown } from "@apicc/core";
import { createHash } from "node:crypto";
import { apis, caseId, catalog } from "../automation/catalog.js";
import { listProjects, projectReference, resolveProject, scopeErrors, selectedProject } from "../automation/scope.js";
import type { McpSource } from "./source.js";
import { boundedJson, createPager } from "./pagination.js";

const selectSchema = { projectId: z.string().min(1).optional(), projectRef: z.string().min(1).optional() };
const pageSchema = { limit: z.number().int().min(1).max(200).optional().describe("页大小，默认 50，范围 1–200"), cursor: z.string().max(128).optional().describe("此固定来源签发的 opaque cursor") };
const omitted = ["scripts", "dataset-rows", "request-response-bodies", "secret-values"];
const text = (value: string) => ({ content: [{ type: "text" as const, text: value }] });
function failure(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (scopeErrors.has(message)) return scopeErrors.get(message)!;
  if (message === "context-budget") return "MCP context-budget：报告上下文超过输入预算；请缩小选择或分页读取。";
  if (message.includes("report-expired") || (error as { status?: number })?.status === 410) return "MCP report-expired：报告已到期或已清理；不会自动重跑。";
  if (message.includes("report-not-archived")) return "MCP report-not-archived：报告尚未归档；请稍后重新读取。";
  if (message.includes("report-unowned") || message.includes("scope-mismatch") || message.includes("binding-mismatch") || message.includes("source-mismatch")) return "MCP report-unowned：报告归属或执行来源不匹配；不可读取。";
  if (message.includes("预算") || message.includes("output-budget")) return "MCP 输出超过预算；请分页（limit/cursor）或缩小选择。";
  if (message.includes("cursor")) return "MCP cursor 已失效；请从当前固定来源的首页重新读取。";
  if (message.includes("report-unreadable") || message.includes("invalid-response") || message.includes("invalid-core-output") || error instanceof z.ZodError) return "MCP report-unreadable：报告为空、未采集、已损坏或格式不受支持；不会自动重跑。";
  return "MCP 读取失败：来源/权限或选择已失效或数据不可读；请重新登录或选择当前授权的资产/报告。";
}
interface ReadPayload { data: Record<string, unknown>; revision: string; limitations?: string[]; evidenceComplete?: boolean }

export function registerSourceTools(server: McpServer, getSource: () => Promise<McpSource>, maxBytes: number, legacy = true) {
  const pager = createPager();
  const envelope = (source: McpSource | undefined, payload: ReadPayload, name: string, error = false) => {
    const data = payload.data; const diagnostics = data.diagnostics as Array<{ code: string; count: number }> | undefined;
    const sourceComplete = !diagnostics?.some(item => item.count > 0); const pageComplete = !data.nextCursor;
    const completeness = { complete: !error && pageComplete && sourceComplete && payload.evidenceComplete !== false, pageComplete: !error && pageComplete, sourceComplete: !error && sourceComplete, ...(data.nextCursor ? { nextCursor: data.nextCursor } : {}), ...(payload.evidenceComplete === undefined ? {} : { evidenceComplete: payload.evidenceComplete }) };
    const count = Array.isArray(data.items) ? data.items.length : undefined;
    const noun = name.includes("asset") ? "资产" : name.includes("report") ? "报告" : "运行";
    let detail = "";
    if (name === "get-run") {
      const states: Record<string, string> = { queued: "排队中", preparing: "准备中", running: "运行中", ended: "已结束" };
      const archives: Record<string, string> = { archived: "已归档", expired: "已到期", none: "未归档", pending: "归档中" };
      detail = `运行状态：${states[String(data.state)] ?? redactAiText(String(data.state ?? "未采集"))}；报告状态：${archives[String(data.reportState)] ?? redactAiText(String(data.reportState ?? "未采集"))}。`;
    }
    if (name === "get-report" && Array.isArray(data.evidence)) {
      const evidence = data.evidence as Array<{ kind: string; state: string; value: unknown }>;
      const logical = evidence.find(item => item.kind === "logical-summary")?.value as Record<string, unknown> | undefined;
      const observed = (field: string) => typeof logical?.[field] === "number" ? logical[field] : "未采集";
      detail = `安全证据 ${evidence.length} 条。${logical ? `逻辑结果：总计 ${observed("total")}，通过 ${observed("passed")}，失败 ${observed("failed")}。` : ""}${evidence.some(item => item.kind === "request-summary" && item.state !== "collected") ? "请求事实未采集，不补零。" : ""}`;
    }
    if (name === "get-report" && data.failure) {
      const failure = data.failure as { reasonCode: string; executionFact: string };
      detail = `${failure.executionFact === "not-started" ? "执行未开始" : "执行结果不确定"}：${failure.reasonCode}。没有可用原生报告或完整请求事实；不会重新提交。`;
    }
    const summary = error ? String(data.error) : `${noun}读取${count === undefined ? "完成" : `：本页 ${count} 项`}；${pageComplete ? "本选择无下一页" : "仍有下一页"}。${detail}${sourceComplete ? "" : "来源有不可读或不可归属记录，详见来源级计数。"}默认省略脚本、正文、数据行及秘密；安全证据不等同完整请求事实。`;
    const result = { ...text(summary), structuredContent: { source: source?.identity ?? null, revision: payload.revision, data, completeness, limitations: payload.limitations ?? omitted }, ...(error ? { isError: true } : {}) };
    boundedJson(result, maxBytes); return result;
  };
  const tool = (name: string, description: string, inputSchema: z.ZodRawShape, handler: (args: any, source: McpSource, signal: AbortSignal) => Promise<unknown>, structured = true) => {
    server.registerTool(name, { description, inputSchema, annotations: { readOnlyHint: true } }, async (args, extra) => {
      let source: McpSource | undefined;
      let revision = "unknown";
      try {
        source = await getSource(); const output = await handler(args, source, extra.signal);
        if (structured) { revision = (output as ReadPayload).revision; return envelope(source, output as ReadPayload, name); }
        const result = text(boundedJson(output, maxBytes)); boundedJson(result, maxBytes); return result;
      } catch (error) {
        const message = failure(error);
        if (!structured) return { ...text(message), isError: true };
        return envelope(source, { data: { error: message }, revision, limitations: ["selection-unavailable"] }, name, true);
      }
    });
  };
  tool("list-assets", "不传项目时列授权项目。按 projectRef 查资产，用 targetRef 准备执行。", {
    ...selectSchema,...pageSchema,kind:z.string().optional(),name:z.string().optional(),method:z.string().optional(),
    path:z.string().optional(),tag:z.string().optional(),directory:z.string().optional(),status:z.string().optional(),
    executable:z.boolean().optional(),
  }, async (args, source, signal) => {
    const {projectId, projectRef, cursor, limit, ...filter} = args;
    if (!projectId && !projectRef) {
      if(Object.keys(filter).some(key=>key!=="name")) throw new Error("project-required");
      const projects = (await listProjects(source,signal)).map(p=>({...p,name:redactAiText(p.name)}))
        .filter(p=>!args.name || p.name.toLowerCase().includes(args.name.toLowerCase()));
      const revision = createHash("sha256").update(boundedJson(projects, 16 * 1024 * 1024)).digest("hex");
      return { data: pager.page(projects, args, source.identity.bindingId+":"+revision+":projects"), revision };
    }
    const project=await selectedProject(source,args,signal);
    return { data: pager.page(catalog(source,project,filter), args,
      JSON.stringify([source.identity.bindingId,projectReference(source,project),project.revision,filter,limit])), revision:project.revision };
  });
  tool("get-asset", "读取同源资产的安全投影；API 契约默认省略正文，数据集仅列列名与行数。", { ...selectSchema, assetId: z.string().max(256).optional(), assetRef:z.string().max(128).optional() }, async (args, source, signal) => {
    const project = await selectedProject(source,args,signal);
    if(args.assetRef!==undefined) {
      const row=Array.from(catalog(source,project)).find(item=>item.assetRef===args.assetRef);
      if(!row || (args.assetId!==undefined && args.assetId!==row.assetId)) throw new Error("target-unavailable");
      args={...args,assetId:row.assetId};
    }
    if(!args.assetId) throw new Error("asset-unavailable");
    for (const { api, locator } of apis(project)) {
      if (args.assetId === `api:${api.contract.id}`) return { data: { ...projectAiAsset(project.snapshot, { kind: "api", locator }), cases: api.cases.map(saved => ({ id: saved.id, name: redactAiText(saved.name), scope: redactAiText(saved.scope) })) }, revision: project.revision };
      for (const saved of api.cases) if (args.assetId === caseId(api.contract.id, saved.id, saved.scope)) return { data: projectAiAsset(project.snapshot, { kind: "case", locator: { ...locator, caseId: saved.id, scope: saved.scope } }), revision: project.revision };
    }
    for (const kind of ["models", "components", "workflows", "datasets", "suites", "environments"] as const) {
      const asset = project.snapshot.project[kind]?.find(item => args.assetId === `${kind}:${item.id}`);
      if (asset) return { data: projectAiAsset(project.snapshot, { kind, id: asset.id }), revision: project.revision };
    }
    throw new Error("asset-unavailable");
  });
  tool("list-runs", "分页列出已授权项目的既有运行和归档状态；不会启动执行。", { ...selectSchema, ...pageSchema }, async (args, source, signal) => {
    const project = await selectedProject(source,args,signal);
    return {data:await source.listRuns(project.projectId,args,signal),revision:project.revision};
  });
  tool("get-run", "读取 opaque 运行 ID 对应的当前状态；不会重跑不可读报告。", { ...selectSchema, runId: z.string().max(256) }, async (args, source, signal) => { const ref=await resolveProject(source,args,signal,true);
    const run = await source.getRun(args.runId,signal,ref.projectId);
    if(run.projectId!==ref.projectId) throw new Error("project-scope-mismatch"); return { data: run, revision: (await source.readProject(run.projectId, signal)).revision }; });
  tool("get-report", "读取已验证归属的既有报告安全证据；仅可显式选择已有安全有界正文位置。", { ...selectSchema, runId: z.string().max(256), bodySelection: z.array(z.string().max(256)).max(20).optional() }, async (args, source, signal) => {
    const ref = await resolveProject(source,args,signal,true);
    const selected = await source.getReport(args.runId, { bodySelection: args.bodySelection }, signal,ref.projectId);
    if(selected.project.projectId!==ref.projectId) throw new Error("project-scope-mismatch");
    const project = selected.project;
    if (selected.failure) return { data: { reportId: selected.reportId, reportRevision: selected.revision, failure: selected.failure }, revision: project.revision,
      evidenceComplete: false, limitations: ["no-native-report", "request-facts-not-collected", "execution-will-not-be-resubmitted"] };
    const preview = prepareAiContext({ purpose: "report-analysis", reportId: selected.reportId, report: selected.report, snapshot: project.snapshot, context: project.snapshot.context, source: project.binding, bodySelection: args.bodySelection ?? [] });
    return { data: { reportId: selected.reportId, reportRevision: selected.revision, source: preview.source, evidence: preview.evidence, omitted: preview.omitted, evidenceSelection: preview.evidenceSelection }, revision: project.revision, evidenceComplete: preview.omitted.length === 0, limitations: [...omitted, "evidence-is-not-complete-request-facts"] };
  });
  if (legacy) {
    tool("list-apis", "兼容接口摘要数组；显式 limit/cursor 返回分页 envelope，超预算须分页。", {...selectSchema,...pageSchema}, async (args, source, signal) => {
      const captured = [await selectedProject(source,args,signal,true)];
      function* rows() {
        for (const project of captured) for (const { api, apiPath } of apis(project)) {
          yield { id: api.contract.id, name: redactAiText(api.contract.metadata.name), protocol: api.contract.request.protocol, url: redactAiText(`${api.contract.request.baseUrl}${api.contract.request.path}`), apiPath };
        }
      }
      if (args.limit !== undefined || args.cursor !== undefined) return pager.page(rows(), args, `${source.identity.bindingId}:${captured.map(project => projectReference(source,project)+":"+project.revision).join(":")}:apis`);
      const complete: Array<Record<string, string>> = []; let bytes = 2;
      for (const row of rows()) {
        bytes += Buffer.byteLength(boundedJson(row, maxBytes)) + (complete.length ? 1 : 0);
        if (bytes > maxBytes) throw new Error("MCP 输出超过预算；请分页（limit/cursor）");
        complete.push(row);
      }
      return complete;
    }, false);
    server.registerTool("get-api-design", { description: "按 list-apis 完整 UUID 定位符读取安全 Markdown 设计；默认省略正文。", inputSchema: { ...selectSchema, apiPath: z.string().min(1) }, annotations: { readOnlyHint: true } }, async ({ apiPath,...selection }, extra) => {
      try {
        const source = await getSource();
        for (const ref of await listProjects(source,extra.signal)) {
          if ((selection.projectId && selection.projectId !== ref.projectId) || (selection.projectRef && selection.projectRef !== ref.projectRef) || !apiPath.startsWith("groups/"+ref.groupId+"/projects/"+ref.projectId+"/")) continue;
          const project = await selectedProject(source,ref,extra.signal);
          for (const row of apis(project)) if (row.apiPath === apiPath) {
            boundedJson(contractAiView(row.api, project.snapshot.context, { includeBodies: false }), maxBytes);
            const output = renderContractMarkdown(row.api, project.snapshot.context, { includeBodies: false });
            if (Buffer.byteLength(output) > maxBytes) throw new Error("output-budget");
            const result = text(output); boundedJson(result, maxBytes); return result;
          }
        }
        throw new Error("api-unavailable");
      } catch { return { ...text("未找到接口或来源无权/不可读/超过输出预算；请检查完整 UUID 路径与固定来源。"), isError: true }; }
    });
  }
}

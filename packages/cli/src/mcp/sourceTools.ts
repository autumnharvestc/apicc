import {runFilters} from "../automation/runQuery.js";
import {outputSchema,textDetail} from "../automation/toolResult.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { contractAiView, prepareAiContext, redactAiText, renderContractMarkdown } from "@apitern/core";
import { createHash } from "node:crypto";
import { readAsset, agentList } from "../automation/assets.js";
import { accessFailure } from "../automation/accessFailure.js";
import { apis, assetPage, catalog, catalogKind } from "../automation/catalog.js";
import { listProjects, projectReference, resolveProject, scopeErrors, selectedProject } from "../automation/scope.js";
import type { McpSource } from "./source.js";
import { projectReportPage } from "./reportSections.js";
import { boundedJson, createPager } from "./pagination.js";

const selectSchema = { projectId: z.string().min(1).optional(), projectRef: z.string().min(1).optional() };
const pageSchema = { limit: z.number().int().min(1).max(200).optional().describe("页大小，默认 50，范围 1–200"), cursor: z.string().max(128).optional().describe("此固定来源签发的 opaque cursor") };
const omitted = ["scripts", "dataset-rows", "request-response-bodies", "secret-values"];
const text = (value: string) => ({ content: [{ type: "text" as const, text: value }] });
function failure(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (scopeErrors.has(message)) return scopeErrors.get(message)!;
  if (message === "context-budget") return "MCP context-budget：报告上下文超过输入预算；请缩小选择或分页读取。";
  if ((error as { status?: number })?.status === 403) return "MCP forbidden：当前权限不足，无法读取所选资料。";
  if (message.includes("report-expired") || (error as { status?: number })?.status === 410) return "MCP report-expired：报告已到期或已清理；不会自动重跑。";
  if (message.includes("report-not-retained")) return "MCP report-not-retained：本次未保留报告，请查询原运行状态。";
  if (message.includes("execution-outcome-uncertain")) return "原运行结果不确定，请按原提交意图查询，勿重新提交。";
  if (message.includes("report-not-archived")) return "MCP report-not-archived：报告尚未归档；请稍后重新读取。";
  if (message.includes("report-unowned") || message.includes("scope-mismatch") || message.includes("binding-mismatch") || message.includes("source-mismatch")) return "MCP report-unowned：报告归属或执行来源不匹配；不可读取。";
  if (message.includes("预算") || message.includes("output-budget")) return "MCP 输出超过预算；请分页（limit/cursor）或缩小选择。";
  if (message.includes("cursor")) return "MCP cursor 已失效；请从当前固定来源的首页重新读取。";
  if (message.includes("report-unreadable") || message.includes("invalid-response") || message.includes("invalid-core-output") || error instanceof z.ZodError) return "MCP report-unreadable：报告为空、未采集、已损坏或格式不受支持；不会自动重跑。";
  return "MCP 读取失败：来源/权限或选择已失效或数据不可读；请重新登录或选择当前授权的资产/报告。";
}
interface ReadPayload { data: Record<string, unknown>; revision: string; limitations?: string[]; evidenceComplete?: boolean; overBudget?: boolean; firstFailure?: () => ReadPayload | undefined }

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
      const states: Record<string, string> = { queued: "排队中", preparing: "准备中", running: "运行中", ended: "已结束", unknown:"状态待核实" };
      const archives: Record<string, string> = { archived: "已归档", expired: "已到期", none: "未归档", pending: "归档中", "not-retained":"未留存", unknown:"待核实" };
      detail = `运行状态：${states[String(data.state)] ?? redactAiText(String(data.state ?? "未采集"))}；报告状态：${archives[String(data.reportState)] ?? redactAiText(String(data.reportState ?? "未采集"))}。${data.retentionUntil ? `保留至 ${String(data.retentionUntil)}。` : ""}`;
    }
    if (name === "get-report" && Array.isArray(data.evidence)) {
      const evidence = data.evidence as Array<{ kind: string; state: string; value: unknown }>;
      const logical = evidence.find(item => item.kind === "logical-summary")?.value as Record<string, unknown> | undefined;
      const observed = (field: string) => typeof logical?.[field] === "number" ? logical[field] : "未采集";
      detail = `安全证据 ${evidence.length} 条。${logical ? `逻辑结果：总计 ${observed("total")}，通过 ${observed("passed")}，失败 ${observed("failed")}。` : ""}${evidence.some(item => item.kind === "request-summary" && item.state !== "collected") ? "请求事实未采集，不补零。" : ""}`;
    }
    if (name === "get-report" && data.failure) {
      const failure = data.failure as { reasonCode: string; executionFact: string };
      detail = `${failure.executionFact === "not-started" ? "执行未开始" : failure.executionFact === "started" ? (failure.reasonCode === "agent-run-cancelled" ? "执行已取消" : "执行已开始") : "执行结果不确定"}：${failure.reasonCode}。没有可用原生报告或完整请求事实；不会重新提交。`;
    }
    const summary = error ? String(data.error) : `${noun}读取${count === undefined ? "完成" : `：本页 ${count} 项`}；${pageComplete ? "本选择无下一页" : "仍有下一页"}。${detail}${sourceComplete ? "" : "来源有不可读或不可归属记录，详见来源级计数。"}默认省略脚本、正文、数据行及秘密；安全证据不等同完整请求事实。`;
    const result = { ...text(error && !payload.overBudget ? summary : [summary,textDetail(data)].filter(Boolean).join("\n")), structuredContent: { schemaVersion:1, source: source?.identity ?? null, revision: payload.revision, data, completeness, limitations: payload.limitations ?? omitted }, ...(error ? { isError: true } : {}) };
    boundedJson(result, maxBytes); return result;
  };
  const tool = (name: string, description: string, inputSchema: z.ZodRawShape, handler: (args: any, source: McpSource, signal: AbortSignal) => Promise<unknown>, structured = true) => {
    server.registerTool(name, { description, inputSchema: z.object(inputSchema).strict(), ...(structured ? {outputSchema} : {}), annotations: { readOnlyHint: true } }, async (args, extra) => {
      let source: McpSource | undefined;
      let revision = "unknown";
      try {
        source = await getSource(); const output = await handler(args, source, extra.signal);
        if (structured) {
          const payload = output as ReadPayload;
          revision = payload.revision;
          try { return envelope(source, payload, name, payload.overBudget); }
          catch (problem) {
            if (!(problem instanceof Error) || !problem.message.startsWith("MCP 输出超过预算")) throw problem;
            const fallback = payload.firstFailure?.();
            if (!fallback) throw problem;
            return envelope(source, fallback, name, true);
          }
        }
        const result = text(boundedJson(output, maxBytes)); boundedJson(result, maxBytes); return result;
      } catch (error) {
        const issue = accessFailure(error);
        const message = issue ? `MCP ${issue.code}：${issue.message}` : failure(error);
        if (!structured) return { ...text(message), isError: true };
        const code=issue?.code ?? (error instanceof Error && scopeErrors.has(error.message) ? error.message : undefined);
        return envelope(source, { data: { error: message, ...(code && {code}) }, revision, limitations: ["selection-unavailable"] }, name, true);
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
    if (filter.kind) filter.kind = catalogKind(filter.kind);
    const items = filter.kind==="agents" ? await agentList(source,project,signal,filter) : catalog(source,project,filter);
    const owner = projectReference(source,project);
    const page = pager.page<unknown>(items, args, JSON.stringify([source.identity.bindingId,owner,project.revision,filter,limit]));
    return { data: assetPage(page,owner,filter), revision:project.revision };
  });
  tool("get-asset", "读取同源资产的安全投影；API 契约默认省略正文，数据集仅列列名与行数。", { ...selectSchema, assetId: z.string().max(256).optional(), assetRef:z.string().max(128).optional() }, async (args, source, signal) => {
    const project = await selectedProject(source,args,signal);
    return readAsset(source,project,args);
  });
  tool("list-runs", "分页列出已授权项目的既有运行和归档状态；不会启动执行。", { ...selectSchema, ...pageSchema,...runFilters.shape }, async (args, source, signal) => {
    const project = await selectedProject(source,args,signal);
    return {data:await source.listRuns(project.projectId,{...args,filters:runFilters.parse(args)},signal,project.groupId),revision:project.revision};
  });
  tool("get-run", "按运行引用或 intent:原意图读取状态；不会重跑不可读报告。", { ...selectSchema, runId: z.string().min(1).max(519) }, async (args, source, signal) => { const ref=await resolveProject(source,args,signal,true);
    const run = await source.getRun(args.runId,signal,ref.projectId,ref.groupId);
    if(run.projectId!==ref.projectId) throw new Error("project-scope-mismatch"); return { data: run, revision: (await source.readProject(run.projectId, signal,ref.groupId)).revision }; });
  tool("get-report", "按运行引用或 intent:原意图读取已验证归属的既有报告安全证据；仅可显式选择已有安全有界正文位置。", { ...selectSchema, ...pageSchema, section:z.enum(["summary","rows","nodes","failures","evidence"]).optional(), runId: z.string().min(1).max(519), bodySelection: z.array(z.string().max(256)).max(20).optional() }, async (args, source, signal) => {
    const ref = await resolveProject(source,args,signal,true);
    const selected = await source.getReport(args.runId, { bodySelection: args.bodySelection }, signal,ref.projectId,ref.groupId);
    if(projectReference(source,selected.project)!==ref.projectRef) throw new Error("project-scope-mismatch");
    const project = selected.project;
    // Use the same verified snapshot. Never refetch, redispatch, or echo a raw error to work around size limits.
    const firstFailure = (reason = "MCP 输出超过预算"): ReadPayload | undefined => {
      if (!selected.report && !selected.retained) return;
      const page = projectReportPage(selected, { section: "failures", limit: 1 }, pager);
      if (!page.items.length) return;
      const error = reason + "。本次读取已有报告，未重新执行。仅显示报告首个失败。请缩小选择或按 section=failures、limit=1 分页读取。";
      return { data: { ...page, error, code: "report-budget" }, revision: project.revision,
        overBudget: true, evidenceComplete: false, limitations: [...page.omitted, "selection-over-budget"] };
    };
    if (args.section || args.cursor || args.limit || selected.retained) {
      if (args.bodySelection?.length) throw new Error("selection-unavailable");
      const data=projectReportPage(selected,{...args,section:args.section??"summary"},pager);
      return {data,firstFailure,revision:project.revision,evidenceComplete:data.state==="collected",limitations:data.omitted};
    }
    if (selected.failure) return { data: { reportId: selected.reportId, reportRevision: selected.revision, failure: selected.failure }, revision: project.revision,
      evidenceComplete: false, limitations: ["no-native-report", "request-facts-not-collected", "execution-will-not-be-resubmitted"] };
    let preview;
    try { preview = prepareAiContext({ purpose: "report-analysis", reportId: selected.reportId, report: selected.report, snapshot: project.snapshot, context: project.snapshot.context, source: project.binding, bodySelection: args.bodySelection ?? [] }); }
    catch (problem) {
      if (!(problem instanceof Error) || problem.message !== "context-budget") throw problem;
      const fallback = firstFailure(failure(problem));
      if (!fallback) throw problem;
      return fallback;
    }
    return { firstFailure, data: { reportId: selected.reportId, reportRevision: selected.revision, source: preview.source, evidence: preview.evidence, omitted: preview.omitted, evidenceSelection: preview.evidenceSelection }, revision: project.revision, evidenceComplete: preview.omitted.length === 0, limitations: [...omitted, "evidence-is-not-complete-request-facts"] };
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
    server.registerTool("get-api-design", { description: "按 list-apis 完整 UUID 定位符读取安全 Markdown 设计；默认省略正文。", inputSchema: z.object({ ...selectSchema, apiPath: z.string().min(1) }).strict(), annotations: { readOnlyHint: true } }, async ({ apiPath,...selection }, extra) => {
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

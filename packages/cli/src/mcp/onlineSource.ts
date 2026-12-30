import {describeRuns,filterRuns,runTargetKey,verdict} from "../automation/runQuery.js";
import { ProjectExecutionAgentsSchema } from "@apitern/execution/contract";
import {teamClients} from "../automation/teamClients.js";
import type { McpSource, McpProjectRead, McpRun } from "./source.js";
import { openMcpProfile, type McpProfileDeps } from "./profiles.js";
import { protocolHome } from "../protocolHome.js";
import { createMemberExecutionClient, createMemberExecutionRequest, FullOnlineJobSchema, isFullOnlineJob, type OnlineJob } from "@apitern/execution/client";
import { aiPersonalProjectKey, createProjectSnapshot, assertAiReportOwnership, type AiReadableReport } from "@apitern/core";
import { createHash, randomUUID } from "node:crypto";
import { captureAiPolicy } from "@apitern/execution/client";
import { z } from "zod";
import { boundedJson, pageLimit, createPager } from "./pagination.js";
import { ownedReport } from "./reports.js";
import { registerExecutionCapability } from "./executionCapabilities.js";
import { bindPrivateRoot, localRun, localRunList, privateRootFor } from "./retainedRuns.js";
import { assertMcpIntentId, createMcpIntentJournal } from "./intents.js";

// Older services ignore the query and return the original strict member view.
const agentStatus=ProjectExecutionAgentsSchema.extend({
  agents:z.array(ProjectExecutionAgentsSchema.shape.agents.element.extend({
    projectLoad:z.object({active:z.number().int().nonnegative(),queued:z.number().int().nonnegative()}).strict().optional(),
  })),
});
export type ProjectAgentStatus=z.infer<typeof agentStatus>;
const cancellation = new WeakMap<McpSource, (id: string, signal: AbortSignal, projectId?: string) => Promise<void>>();
export async function cancelRecoveredAgent(source: McpSource, id: string, signal: AbortSignal, projectId?: string) {
  const action = cancellation.get(source);
  if (!action) throw new Error("mcp-run-unavailable");
  await action(id, signal, projectId);
}

export async function createOnlineSource(profileId: string, deps: McpProfileDeps & { privateRoot?: string }): Promise<McpSource> {
  const opened = await openMcpProfile(profileId, deps);
  const member = createMemberExecutionClient({ session: opened.session, fetch: opened.fetch,protocolHomeDir:protocolHome(deps,opened.profile.subjectId) });
  let closed = false;
  const authenticate = async (signal: AbortSignal) => {
    if (closed) throw new Error("MCP source closed；请重新连接");
    await opened.authenticate(signal);
  };
  const bindingId = randomUUID();
  const serverIdentity = createHash("sha256").update(opened.profile.server).digest("hex");
  const aliases = new Map<string, string>();
  const ownedPager = createPager();
  const cursors = new Map<string, { key: string; before?: string; ownedCursor?: string; phase: "owned" | "remote" }>();
  const contextFor = (projectId: string) => {
    const scope = opened.profile.scopes.find(scope => scope.projectId === projectId);
    if (!scope) throw new Error("MCP project scope 不在 profile allowlist");
    return { serverId: `${opened.profile.server}/api/v1`, ownerId: opened.profile.memberId, scope };
  };
  const selectedId = (id?: string) => {
    if (id !== undefined) return id;
    if (opened.profile.scopes.length !== 1) throw new Error("MCP report unavailable；请明确选择项目");
    return opened.profile.scopes[0]!.projectId;
  };
  // Stable across logins. Integrity of a reference is not a permission check: every use still
  // resolves the project, reauthenticates, and verifies the job/execution pair with the member API.
  const stableId = (projectId: string, jobId: string, executionId: string, agentId: string) => {
    const { workspaceId, groupId } = contextFor(projectId).scope;
    const key = [serverIdentity, opened.subjectId, workspaceId, groupId, projectId, jobId, executionId, agentId];
    return "report:" + [jobId, executionId, agentId, createHash("sha256").update(JSON.stringify(key)).digest("base64url")].join(".");
  };
  const runView = (job: OnlineJob, projectId: string): McpRun => {
    const runId = stableId(projectId, job.jobId, job.executionId, job.agentId);
    return { runId, projectId, state: job.state, ...(isFullOnlineJob(job)
      ? { snapshotId:job.task.snapshotId,manifestHash:job.task.manifestHash,kind:job.task.target.kind,targetKey:runTargetKey(job.task.target),actor:job.task.submittedByUserId,
            verdict:job.state==="ended"&&job.cancelState==="confirmed"?"cancelled":verdict(job.summary),reportState: job.reportState, reportId: runId, location: { kind: "agent" as const, agentId: job.agentId } }
      : { view: job.view }) };
  };
  const localCandidate = async (id: string, signal: AbortSignal, projectId?: string) => {
    if (id.startsWith("report:") || /^[1-9]\d*$/.test(id)) return;
    const project = await source.readProject(selectedId(projectId), signal);
    const local=localRun(source, project, id, signal);
    return local && {...local,run:describeRuns(source,project,[local.run])[0]!};
  };
  const resolve = async (runId: string, signal: AbortSignal, projectId?: string) => {
    await authenticate(signal);
    const id = selectedId(projectId);
    const context = contextFor(id);
    let ref = aliases.get(runId) ?? runId;
    const root = privateRootFor(source);
    if (root && /^[1-9]\d{0,18}$/.test(ref)) {
      const receipt = await createMcpIntentJournal(root).findAccepted({ serverIdentity, memberId: opened.subjectId, ...context.scope }, ref);
      if (receipt?.location.kind === "agent") ref = stableId(id, ref, receipt.knownExecutionId!, receipt.location.agentId);
    }
    if (ref.startsWith("intent:")) {
      const intent = ref.slice(7);
      assertMcpIntentId(intent);
      const original = await member.findIntent(context, intent, signal);
      if (!original) throw new Error("execution-outcome-uncertain");
      ref = stableId(id, original.jobId, original.executionId, original.agentId);
    }
    const match = /^report:([1-9]\d{0,18})\.([1-9]\d{0,18})\.([1-9]\d{0,18})\.[A-Za-z0-9_-]{43}$/.exec(ref);
    if (!match || stableId(id, match[1]!, match[2]!, match[3]!) !== ref) throw new Error("MCP report unavailable；当前项目无可核验的回执");
    const reference = { projectId: id, jobId: match[1]!, executionId: match[2]!, agentId: match[3]! };
    const job = await member.status(context, { kind: "agent", agentId: reference.agentId }, reference.jobId, signal) as OnlineJob;
    if (job.jobId !== reference.jobId || job.executionId !== reference.executionId || job.agentId !== reference.agentId
      || isFullOnlineJob(job) && (job.task.jobId !== reference.jobId || job.task.executionId !== reference.executionId)) throw new Error("MCP report-execution-binding-mismatch；来源已改变");
    return { reference, context, job, ref };
  };
  const source: McpSource = {
    aiPolicy(projectId) {
      const context=contextFor(projectId);
      return captureAiPolicy(opened.session.captureExecution(context),context.scope,opened.fetch);
    },
    identity: Object.freeze({ kind: "online", bindingId, serverIdentity, memberIdentity: opened.subjectId }),
    async agents(projectId,signal,options) {
      await authenticate(signal);
      const context=contextFor(projectId);
      const request=createMemberExecutionRequest(opened.session.captureExecution(context),opened.fetch,signal);
      const suffix=options?.includeProjectLoad?"?includeProjectLoad=true":"";
      return request("GET",`workspaces/${context.scope.workspaceId}/projects/${projectId}/execution-agents`+suffix,undefined,agentStatus);
    },
    async projects(signal) {
      if (closed) throw new Error("MCP source closed；请重新连接");
      return opened.projects(signal);
    },
    async readProject(projectId, signal) {
      await authenticate(signal);
      const context = contextFor(projectId); const scope = context.scope;
      const view = await member.assets(context, signal);
      if (!view.project) {
        const {version,format,contractProjectId,files}=view.assets;
        const initial=version==="0" && format===null && contractProjectId===null && files.length===0;
        throw new Error(initial?"project-uninitialized":"project-definition-unreadable");
      }
      const snapshot = createProjectSnapshot(view.project);
      return { snapshot, manifestHash:view.assets.manifestHash, revision: `${view.assets.version}:${snapshot.definitionRevision}`, preferenceKey: aiPersonalProjectKey({ kind: "online", serverUrl: opened.profile.server, memberId: opened.subjectId, ...scope }), ...scope,
        binding: { kind: "online", bindingId, serverIdentity, memberIdentity: opened.subjectId, workspaceId: scope.workspaceId, groupId: scope.groupId, serverProjectId: scope.projectId, projectVersion: view.assets.version, projectId: snapshot.project.id, definitionRevision: snapshot.definitionRevision, editRevision: 0 } };
    },
    async listRuns(projectId, page, signal) {
      const limit = pageLimit(page); const project = await source.readProject(projectId, signal); const context = contextFor(projectId);
      const owned = await filterRuns(source,project,localRunList(source, project),page.filters,signal);
      const key = createHash("sha256").update(JSON.stringify([project.preferenceKey, project.revision, owned, limit,page.filters])).digest("hex");
      const cursor = page.cursor ? cursors.get(page.cursor) : undefined;
      if (page.cursor && (!cursor || cursor.key !== key)) throw new Error("MCP cursor 已失效；请重新从首页读取");
      const result: { items: McpRun[]; nextCursor?: string } = { items: [] };
      const next = (record: Omit<NonNullable<typeof cursor>, "key">) => {
        if (cursors.size >= 1000) cursors.delete(cursors.keys().next().value!);
        result.nextCursor = `cursor:${randomUUID()}`; cursors.set(result.nextCursor, { key, ...record });
      };
      if (!cursor || cursor.phase === "owned") {
        const local = ownedPager.page(owned, { limit, cursor: cursor?.ownedCursor }, key);
        result.items.push(...local.items);
        if (local.nextCursor) { next({ phase: "owned", ownedCursor: local.nextCursor }); return result; }
        if (result.items.length === limit) { next({ phase: "remote" }); return result; }
      }
      const remaining = limit - result.items.length;
      const request = createMemberExecutionRequest(opened.session.captureExecution(context), opened.fetch, signal);
      const listItem=FullOnlineJobSchema.extend({submittedAt:z.string().datetime().optional()});
      const jobs = await request("GET", `workspaces/${context.scope.workspaceId}/projects/${projectId}/jobs?includeSubmittedAt=true&limit=${remaining}${cursor?.before ? `&beforeJobId=${cursor.before}` : ""}`, undefined, z.array(listItem).max(remaining));
      if (jobs.some(job => job.task.scope.workspaceId !== context.scope.workspaceId || job.task.scope.groupId !== context.scope.groupId || job.task.scope.projectId !== context.scope.projectId)) throw new Error("MCP online-job-scope-mismatch");
      result.items.push(...await filterRuns(source,project,jobs.map(({submittedAt,...job}) =>
        ({...runView(job, projectId),...(submittedAt && {submittedAt})})),page.filters,signal));
      if (jobs.length === remaining) next({ phase: "remote", before: jobs.at(-1)!.jobId });
      return result;
    },
    async getRun(runId, signal, projectId) {
      const local = await localCandidate(runId, signal, projectId);
      if (local) return local.run;
      const { job, reference } = await resolve(runId, signal, projectId);
      const row=runView(job, reference.projectId);
      if (!isFullOnlineJob(job)) return row;
      const project=await source.readProject(reference.projectId,signal);
      if(job.task.contractProjectId!==project.snapshot.project.id)throw Error("project-scope-mismatch");
      return describeRuns(source,project,[row])[0]!;
    },
    async getReport(runId, _selection, signal, projectId) {
      const local = await localCandidate(runId, signal, projectId);
      if (local) return local.report();
      const { reference, context, job, ref } = await resolve(runId, signal, projectId);
      if (isFullOnlineJob(job) && job.reportState !== "archived") throw new Error(job.reportState === "expired" ? "MCP report-expired：报告已到期/清理" : "MCP report-not-archived：报告尚未归档");
      const result = await member.report(context, { kind: "agent", agentId: reference.agentId }, reference.jobId, signal);
      if (!isFullOnlineJob(job)) throw new Error("MCP report-binding-unavailable；请刷新后重新读取报告，不会重跑");
      const output = result.output;
      const project = await source.readProject(reference.projectId, signal);
      if (job.task.contractProjectId !== project.snapshot.project.id) throw new Error("MCP report-project-scope-mismatch");
      // Acknowledged stops can be archived before a runner has assembled its
      // native report. Return only the bound execution fact, never made-up rows.
      if (job.state === "ended" && job.cancelState === "confirmed" && "verdict" in result && result.verdict === "cancelled"
          && (!output || (output.kind === "workflow" && !output.result.report))) {
        const failure = { reasonCode: "agent-run-cancelled", executionFact: result.executionFact ?? "uncertain" as const };
        return { reportId: ref, revision: createHash("sha256").update(JSON.stringify([ref, failure])).digest("hex"), failure, project };
      }
      if (!output || output.kind === "stress-failure") throw new Error("MCP report-unreadable：没有可读的归档报告；不会重跑");
      let report: AiReadableReport | undefined;
      if (output.kind === "debug") {
        assertAiReportOwnership(output.result, project.snapshot.project.id); report = output.result;
      } else {
        const value = output.kind === "workflow" ? output.result.report : output.result;
        if (!value) throw new Error("MCP report-unreadable：工作流报告未采集（not-collected）；不会重跑");
        if (value.projectId !== job.task.contractProjectId) throw new Error("MCP report-project-scope-mismatch");
        report = ownedReport(value, project.snapshot.project.id);
      }
      if (!report) throw new Error("MCP report-unowned：报告定义或执行归属不明，不可读取");
      return { reportId: ref, revision: createHash("sha256").update(boundedJson(report, 64 * 1024 * 1024)).digest("hex"), report, project };
    },
    async close() { closed = true; cursors.clear(); ownedPager.clear(); cancellation.delete(source); aliases.clear(); await member.close(); },
  };
  bindPrivateRoot(source, deps.privateRoot);
  cancellation.set(source, async (id, signal, projectId) => {
    if (await localCandidate(id, signal, projectId)) throw new Error("mcp-run-unavailable");
    const { context, reference, job } = await resolve(id, signal, projectId);
    if (job.state !== "ended") await member.cancel(context, { kind: "agent", agentId: reference.agentId }, reference.jobId, signal);
  });
  registerExecutionCapability(source, { kind: "online", generation: opened.profile.generation, authenticate, isInvalid: () => closed || opened.isInvalid(), contextFor, member,
    get copySourceProjectId() { return opened.copySourceProjectId; },
    team(id){return teamClients(opened,contextFor(id));},
    projectRequest(id, signal) { return createMemberExecutionRequest(opened.session.captureExecution(contextFor(id)),opened.fetch,signal); },
    rememberAgentJob(projectId, job) {
      if (!aliases.has(job.jobId) && aliases.size >= 1000) aliases.delete(aliases.keys().next().value!);
      const runRef = runView(job, projectId).runId;
      aliases.set(job.jobId, runRef);
      return runRef;
    } });
  return source;
}

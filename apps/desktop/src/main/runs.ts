import { readFileSync, readdirSync, realpathSync, openSync, readSync, closeSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { z } from "zod";
import { WorkflowReportInputWireSchema } from "@apitern/core/collaboration/shared";
import { parseStressReport as parseCoreStressReport, isStressReportV2, reportingUnits, workflowToRunResult, type RunResult, type WorkflowRunResult, type ReadableStressReport } from "@apitern/core";
import { StressReportFileSchema, type StressRunSummaryDTO, type RunSummaryDTO, type StressReportDTO, type ArchiveReadProof } from "../shared/types.js";
import { ProjectLocatorSchema, type ProjectLocator } from "../shared/locations.js";
import { atomicStressWrite } from "./stressPlans.js";
import { workspaceRunsDir } from "./executionContext.js";

export type { RunSummaryDTO, StressRunSummaryDTO, StressReportDTO } from "../shared/types.js";
export type RunSummary = RunSummaryDTO | StressRunSummaryDTO;

/** runs:get 对 stress 文件的返回（M2-D3 任务 1）：kind 判别 + 完整压测报告。 */

/**
 * RunResult 最小形状校验（宽审查修复 3）：手工放入 .apicc/runs 的形状不对 JSON 此前
 * 只按 RunResult 断言，缺字段一路 undefined 流向摘要/详情。这里只约束摘要与列表必需的
 * 顶层字段；cases 内部结构不校验（避免过度约束，详情视图按需渲染）。
 */
const RunResultShapeSchema = z.object({
  collectionName: z.string(),
  startedAt: z.string(),
  total: z.number(),
  passed: z.number(),
  failed: z.number(),
  skipped: z.number().optional(),
  cases: z.array(z.unknown()),
});

/** 解析 + 最小形状校验；任一失败返回 null（非法 JSON 与形状不对同策略：跳过/不可读）。 */
function parseRunResult(raw: string): RunResult | null {
  const json = parseJson(raw);
  if (json && typeof json === "object" && "workflowId" in json && "nodeResults" in json && Array.isArray(json.nodeResults) && "workflowName" in json && typeof json.workflowName === "string" && "startedAt" in json && typeof json.startedAt === "string") {
    const old = json as WorkflowRunResult;
    return old.report && RunResultShapeSchema.safeParse(old.report).success ? old.report : workflowToRunResult(old);
  }
  if (!RunResultShapeSchema.safeParse(json).success) return null;
  const report = json as RunResult;
  if (report.workflowDetail && (report.workflowDetail.workflowId !== report.workflowId ||
    report.workflowDetail.invocationId !== report.executionIdentity?.invocationId ||
    !WorkflowReportInputWireSchema.safeParse(report.workflowDetail).success)) delete report.workflowDetail;
  return report;
}

/** 压测报告校验（M2-D3 任务 1）：core StressReportSchema（strict）判别 kind: "stress"。 */
function parseStressReport(raw: string): ReadableStressReport | null {
  const json = parseJson(raw);
  try { return parseCoreStressReport(json); } catch { return null; }
}

function parseJson(raw: string): unknown | null {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

const moduleInvocationId = z.string().uuid();
/** Module launch IDs help correlate a receipt. Reading a trusted report still requires its scope and digest. */
export function runSummaryIdentity(report: RunResult): Pick<RunSummaryDTO, "kind" | "invocationId"> {
  const kind = report.suite ? "suite" : report.workflowId ? "workflow" : report.kind ?? "collection";
  const id = report.executionIdentity?.invocationId;
  return kind === "collection" && id && moduleInvocationId.safeParse(id).success ? { kind, invocationId: id } : { kind };
}

/**
 * 按内容判别单文件摘要（规格 §2 D11，修复 2B 账本「listRuns 对非运行 JSON 产出
 * undefined 摘要」缺口）：先按 RunResult 最小形状（命中 → kind collection），再按
 * StressReportSchema（命中 → kind stress），均失败 → null（跳过）。
 */
function summarize(runsDir: string, file: string): RunSummary | null {
  try {
    const raw = readFileSync(join(runsDir, file), "utf8");
    const evidence = readArchiveScope(runsDir, file, raw);
    const provenance = evidence ? { archiveProject: evidence.scope, archiveDigest: evidence.sha256 } : {};
    const r = parseRunResult(raw);
    if (r) {
      // Published reports use the parsed source. Keep the exact file digest for the subsequent proof-bound read.
      if (evidence && (r.projectId ?? r.suite?.projectId) === evidence.scope.projectId) {
        Object.assign(provenance, { claimDigest: contentHash(JSON.stringify(r)) });
      }
      return { ...runSummaryIdentity(r), projectId: r.projectId ?? r.suite?.projectId, ...provenance, file, collectionName: r.collectionName, startedAt: r.startedAt, total: r.total, passed: r.passed, failed: r.failed, skipped: r.skipped ?? 0, reportingUnits: r.reportingUnits ?? reportingUnits(r).summary,
        reportingMode: r.reportingMode, logicalVerdict: r.moduleStopped === true ? "aborted" : r.suite?.verdict ?? r.workflow?.verdict };
    }
    const s = parseStressReport(raw);
    if (s) {
      // 压测报告 startedAt 为 epoch ms，摘要统一为 ISO 字符串（与集合行同口径排序）。
      return { ...summarizeStressReport(s, file), ...provenance, ...(isStressReportV2(s) && s.load.trial ? undefined : evidence?.plan) };
    }
    return null;
  } catch {
    return null;
  }
}

function summarizeStressReport(s: ReadableStressReport, file: string): StressRunSummaryDTO {
  return { kind: "stress", projectId: s.projectId, file, startedAt: new Date(s.startedAt).toISOString(), totalRequests: s.totalRequests, ok: s.ok, failed: s.failed,
    rps: isStressReportV2(s) ? s.rps.availability === "available" ? s.rps.value : null : s.rps,
    ...(isStressReportV2(s) ? { formatVersion: 2 as const, runId: s.runId, ...(s.targetLabel ? { targetLabel: s.targetLabel } : {}), ...(s.load.trial ? { trial: true as const } : {}), verdict: s.verdict.status, target: s.target, completeness: s.completeness, rpsMetric: s.rps } : {}) };
}

/** A detached workspace is a read failure even when its archive directory never existed. */
function archiveRoot(root: string): string {
  try {
    return realpathSync(root);
  } catch {
    throw new Error("archive-list-unavailable");
  }
}

function archiveFiles(dir: string) {
  try {
    return readdirSync(dir).filter(file => file.endsWith(".json"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") return [];
    throw new Error("archive-list-unavailable");
  }
}

export function listWorkspaceRuns(root: string): RunSummary[] {
  return listRuns(workspaceRunsDir(archiveRoot(root)));
}

/** Project workbench history is derived only from the same proof used by compare/export. */
export function listScopedStressRuns(root: string, scope: ProjectLocator): StressRunSummaryDTO[] {
  const parsedScope = ProjectLocatorSchema.parse(scope);
  const actualRoot = archiveRoot(root);
  return archiveFiles(workspaceRunsDir(actualRoot)).flatMap(file => {
    try {
      const { report, plan } = readScopedStressArchive(actualRoot, parsedScope, file);
      return [{ ...summarizeStressReport(report, file), ...plan }];
    } catch { return []; }
  }).sort((a,b) => a.startedAt < b.startedAt ? 1 : -1);
}

export function listRuns(runsDir: string): RunSummary[] {
  return archiveFiles(runsDir)
    .map((file) => summarize(runsDir, file))
    .filter((x): x is RunSummary => x !== null)
    .sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
}

export function readRun(runsDir: string, file: string, proof?: ArchiveReadProof): RunResult | StressReportDTO | null {
  if (!file.endsWith(".json") || file.includes("/") || file.includes("\\")) return null;
  try {
    const raw = readFileSync(join(runsDir, file), "utf8");
    if (proof) {
      const evidence = readArchiveScope(runsDir, file, raw);
      if (!evidence || evidence.scope.workspaceId !== proof.scope.workspaceId || evidence.scope.groupId !== proof.scope.groupId
          || evidence.scope.projectId !== proof.scope.projectId || proof.digest && evidence.sha256 !== proof.digest) return null;
    }
    const r = parseRunResult(raw);
    if (r) return r;
    const s = parseStressReport(raw);
    return s ? { kind: "stress", report: s } : null;
  } catch {
    return null;
  }
}

const planIdentitySchema = z.object({planId:z.string().min(1), planName:z.string().min(1), planRevision:z.string().min(1)}).strict();
const scopeEvidenceSchema = z.object({ plan:planIdentitySchema.optional(), formatVersion: z.literal(1), root: z.string().min(1), scope: ProjectLocatorSchema, sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const contentHash = (content: string) => createHash("sha256").update(content).digest("hex");
function readArchiveScope(runsDir: string, file: string, content: string) {
  try {
    const evidence = scopeEvidenceSchema.parse(JSON.parse(readStressFile(join(runsDir, file + '.scope'), 8192)));
    if (realpathSync(resolve(runsDir, '../..')) === evidence.root && contentHash(content) === evidence.sha256) return evidence;
  } catch { /* Archives predating scope receipts remain readable. */ }
}
export function writeRunScope(root: string, file: string, scope: ProjectLocator): boolean {
  return !!writeRunScopeDigest(root, file, scope);
}
export function writeRunScopeDigest(root: string, file: string, scope: ProjectLocator): string | undefined {
  try {
    const actualRoot = realpathSync(root), name = StressReportFileSchema.parse(file);
    const path = join(actualRoot, '.apicc', 'runs', name);
    const content = readFileSync(path, 'utf8'), report = parseRunResult(content);
    if (!report || (report.projectId ?? report.suite?.projectId) !== scope.projectId) return;
    const sha256 = contentHash(content);
    atomicStressWrite(path + '.scope', JSON.stringify(scopeEvidenceSchema.parse({ formatVersion: 1, root: actualRoot, scope, sha256 })));
    return sha256;
  } catch { return undefined; }
}
export function readScopedRun(root: string, scope: ProjectLocator, file: string, maxBytes: number, expectedDigest?: string): RunResult {
  const runs = join(realpathSync(root), '.apicc', 'runs');
  const content = readStressFile(join(runs, StressReportFileSchema.parse(file)), maxBytes);
  const receipt = readArchiveScope(runs, file, content);
  const verified = receipt?.scope;
  if (expectedDigest && receipt?.sha256 !== expectedDigest) throw new Error("ai-report-changed");
  const report = parseRunResult(content);
  if (!report || !verified || verified.workspaceId !== scope.workspaceId || verified.groupId !== scope.groupId || verified.projectId !== scope.projectId
      || (report.projectId ?? report.suite?.projectId) !== scope.projectId) throw new Error('ai-report-unattributable');
  return report;
}
/** Bind the actual final safe bytes, not an earlier in-memory representation. */
export function writeStressRunScope(root: string, file: string, scope: ProjectLocator, plan?: z.infer<typeof planIdentitySchema>): void {
  StressReportFileSchema.parse(file); const actualRoot = realpathSync(root);
  const reportPath = join(actualRoot, ".apicc", "runs", file), content = readFileSync(reportPath, "utf8");
  const report = parseCoreStressReport(JSON.parse(content)); const parsedScope = ProjectLocatorSchema.parse(scope);
  if (report.projectId && report.projectId !== parsedScope.projectId) throw new Error("Stress report project mismatch");
  const evidence = scopeEvidenceSchema.parse({ formatVersion: 1, root: actualRoot, scope: parsedScope, plan, sha256: contentHash(content) });
  atomicStressWrite(`${reportPath}.scope`, JSON.stringify(evidence));
}
/** Trusted optional per-file budget. Read at most maxBytes+1, including a growing file. */
function readStressFile(path: string, maxBytes?: number): string {
  if (maxBytes === undefined) return readFileSync(path, "utf8");
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error("Invalid report read limit");
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.allocUnsafe(maxBytes + 1); let size = 0;
    while (size < buffer.length) {
      const read = readSync(fd, buffer, size, buffer.length - size, null); if (read === 0) return buffer.toString("utf8", 0, size);
      size += read; if (size > maxBytes) throw new Error("Report read capacity exceeded");
    }
    throw new Error("Report read capacity exceeded");
  } finally { closeSync(fd); }
}
export function readScopedStressRun(root: string, scope: ProjectLocator, file: string, trusted: { maxBytes: number } | undefined = undefined): ReadableStressReport {
  return readScopedStressArchive(root, scope, file, trusted).report;
}
function readScopedStressArchive(root: string, scope: ProjectLocator, file: string, trusted?: { maxBytes: number }) {
  StressReportFileSchema.parse(file); const parsedScope = ProjectLocatorSchema.parse(scope), actualRoot = realpathSync(root);
  const reportPath = join(actualRoot, ".apicc", "runs", file);
  try {
    const content = readStressFile(reportPath, trusted?.maxBytes), evidence = scopeEvidenceSchema.parse(JSON.parse(readStressFile(`${reportPath}.scope`, trusted?.maxBytes)));
    if (evidence.root !== actualRoot || evidence.scope.workspaceId !== parsedScope.workspaceId || evidence.scope.groupId !== parsedScope.groupId || evidence.scope.projectId !== parsedScope.projectId || evidence.sha256 !== contentHash(content)) throw new Error("scope mismatch");
    const report = parseCoreStressReport(JSON.parse(content));
    if (report.projectId && report.projectId !== parsedScope.projectId) throw new Error("project mismatch");
    // Only use the receipt covering these exact bytes, never a plan ID copied into imported content.
    if (isStressReportV2(report)) {
      delete report.recordedPlan;
      if (evidence.plan && !report.load.trial) report.recordedPlan = { id: evidence.plan.planId, revision: evidence.plan.planRevision };
    }
    return { report, plan: isStressReportV2(report) && report.load.trial ? undefined : evidence.plan };
  } catch { throw new Error("压测报告归属未证明或内容已改变；请选择当前项目已保存的报告"); }
}

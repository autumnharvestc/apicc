import { createHash } from "node:crypto";
import { existsSync, lstatSync, realpathSync, opendirSync, openSync, fstatSync, readSync, closeSync, mkdirSync } from "node:fs";
import { setImmediate as yieldToEventLoop } from "node:timers/promises";
import { basename, join } from "node:path";
import { redactAiText, StressReportSchema, ReadableStressReportSchema, type RunResult, type ReadableStressReport } from "@apitern/core";
import { z } from "zod";
import type { McpReportDiagnostic, McpRun } from "./source.js";

const canonical = (path: string) => process.platform === "win32" ? path.toLowerCase() : path;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const partition = (root: string, projectId: string) => `p-${digest(JSON.stringify([canonical(realpathSync(root)), projectId]))}`;

function reportDirectory(root: string, projectId?: string, create = false) {
  let directory = realpathSync(root);
  const parts = [".apicc", "runs"];
  if (projectId !== undefined) parts.push(partition(root, projectId));
  for (const part of parts) {
    directory = join(directory, part);
    if (create) mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (!existsSync(directory)) return undefined;
    const stat = lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink() || canonical(realpathSync(directory)) !== canonical(directory)) throw new Error("AI 报告目录越过受控边界");
  }
  return directory;
}
export function localReportDirectory(root: string, projectId: string): string {
  return reportDirectory(root, projectId, true)!;
}
const reportKey = (key: string, layout: string, name: string) => `report:${digest(JSON.stringify([key, layout, name]))}`;
export function localReportId(root: string, projectId: string, fileName: string, layout: "project" | "legacy" = "project"): string {
  return reportKey(partition(root, projectId), layout, basename(fileName));
}

const nonempty = z.string().min(1).max(256);
const identity = z.object({ projectId: nonempty, definitionRevision: nonempty }).passthrough();
const count = z.number().int().nonnegative();
const runReport = z.object({ projectId: nonempty, definitionRevision: nonempty, executionIdentity: identity,
  collectionId: nonempty, collectionName: z.string(), startedAt: z.string().datetime(), finishedAt: z.string().datetime(), total: count, passed: count, failed: count,
  cases: z.array(z.object({ apiId: nonempty, apiName: z.string(), caseId: nonempty, caseName: z.string(), passed: z.boolean(), durationMs: z.number().nonnegative(),
    assertions: z.array(z.object({ pass: z.boolean(), message: z.string() }).passthrough()), evidence: StressReportSchema.shape.failureEvidence.unwrap().element.optional(),
  }).passthrough()),
}).passthrough();

/** Shared ownership/schema validation for local archives and member-client native reports. */
export function ownedReport(value: unknown, projectId: string): RunResult | ReadableStressReport | undefined {
  const run = runReport.safeParse(value);
  const report = run.success ? run.data as RunResult : ReadableStressReportSchema.safeParse(value).data;
  if (!report || report.projectId !== projectId || !report.definitionRevision) return undefined;
  if ("cases" in report && (report.executionIdentity?.projectId !== report.projectId || report.executionIdentity?.definitionRevision !== report.definitionRevision)) return undefined;
  return report;
}

/** The index stores metadata only. Never retain a raw archive body between pages. */
type Report = RunResult | ReadableStressReport;
type ArchiveFile = { path: string; reportId: string; scope: "project" | "source" };
type Issue = McpReportDiagnostic["code"];
type Header = { owner?: string; issue: Issue } | { owner: string; revision: string; view: McpRun };
type Parsed = { owner?: string; issue: Issue } | { owner: string; revision: string; report: Report };
const maxFileBytes = 16 * 1024 * 1024;
const batchBytes = 32 * 1024 * 1024;
export const archivePageSize = 100;

function* archiveFiles(root: string, projectId: string): Generator<ArchiveFile> {
  const key = partition(root, projectId);
  for (const layout of ["project", "legacy"] as const) {
    const directory = reportDirectory(root, layout === "project" ? projectId : undefined);
    if (!directory) continue;
    const names: string[] = [];
    const handle = opendirSync(directory);
    let other = 0;
    try {
      for (let entry = handle.readSync(); entry; entry = handle.readSync()) {
        if (entry.name.endsWith(".json")) names.push(entry.name);
        else other++;
        // Bound the metadata index separately from a page of live report bodies.
        if (other > 1000 || names.length > 10000) throw new Error("AI 报告目录枚举超过数量预算");
      }
    } finally { handle.closeSync(); }
    for (const name of names.sort()) yield {
      path: join(directory, name), reportId: reportKey(key, layout, name),
      scope: layout === "project" ? "project" : "source",
    };
  }
}

function parseFile(path: string, size: number): Parsed {
  if (size > maxFileBytes) return { issue: "over-budget" };
  if (canonical(realpathSync(path)) !== canonical(path)) throw new Error("AI 报告文件越过受控边界");
  const fd = openSync(path, "r");
  let content: Buffer;
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size !== size || stat.nlink !== 1) return { issue: "unreadable" };
    // A concurrent writer must not turn the size check into an unbounded read.
    content = Buffer.alloc(size);
    let bytes = 0;
    while (bytes < size) {
      const read = readSync(fd, content, bytes, size - bytes, null);
      if (!read) return { issue: "unreadable" };
      bytes += read;
    }
    if (fstatSync(fd).size !== size) return { issue: "unreadable" };
  } finally { closeSync(fd); }
  let value: unknown;
  try { value = JSON.parse(content.toString("utf8")); } catch { return { issue: "unreadable" }; }
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const owner = typeof record.projectId === "string" ? record.projectId : "";
  const identity = record.executionIdentity as Record<string, unknown> | undefined;
  if (!owner || typeof record.definitionRevision !== "string" || !record.definitionRevision
    || Array.isArray(record.cases) && (identity?.projectId !== owner || identity.definitionRevision !== record.definitionRevision)) {
    return { owner: owner || undefined, issue: "unattributable" };
  }
  const report = ownedReport(value, owner);
  if (!report) return { owner, issue: "unreadable" };
  return { owner, report, revision: createHash("sha256").update(content).digest("hex") };
}

function fileMetadata(path: string) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("AI 报告文件越过受控边界");
  return { size: stat.size, stamp: `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}` };
}

/** Historical values come from the verified archive. Never infer a submitter from the reader. */
export function archivedRun(report:RunResult|ReadableStressReport,reportId:string,projectId:string):McpRun {
  const base={runId:reportId,reportId,projectId,state:"ended",reportState:"archived",location:{kind:"local" as const},
    startedAt:report.startedAt,finishedAt:report.finishedAt,definitionRevision:report.definitionRevision};
  if(!("cases" in report))return {...base,kind:"stress"};
  const kind=report.kind==="workflow"||report.workflow?"workflow":report.kind==="suite"||report.suite?"suite":"collection";
  const status=report.workflow?.verdict??report.suite?.verdict;
  const verdict=status==="passed"||status==="failed"||status==="aborted"?status:
    report.moduleStopped?"aborted":report.failed?"failed":report.passed?"passed":undefined;
  return {...base,kind,verdict,name:redactAiText(report.collectionName).slice(0,256),nameSource:"archive"};
}

function header(file: ArchiveFile, size: number): Header {
  const parsed = parseFile(file.path, size);
  if ("issue" in parsed) return parsed;
  const { owner, report, revision } = parsed;
  return { owner, revision, view: archivedRun(report,file.reportId,owner) };
}

/** Rebuild from old originals without mutating the workspace. Reuse only unchanged metadata. */
export function createLocalReportIndex(root: string) {
  let cache = new Map<string, { stamp: string; header: Header }>();
  return async (projectId: string, signal: AbortSignal) => {
    const items: McpRun[] = [];
    const diagnostics: McpReportDiagnostic[] = [];
    const next = new Map<string, { stamp: string; header: Header }>();
    const versions = createHash("sha256");
    let bytes = 0, count = 0;
    for (const file of archiveFiles(root, projectId)) {
      signal.throwIfAborted();
      const { size, stamp } = fileMetadata(file.path);
      let row = cache.get(file.reportId);
      if (row?.stamp !== stamp) {
        if (count >= archivePageSize || bytes + size > batchBytes) {
          await yieldToEventLoop(undefined, { signal });
          count = bytes = 0;
        }
        row = { stamp, header: header(file, size) };
        count++; bytes += Math.min(size, maxFileBytes);
      }
      next.set(file.reportId, row);
      const entry = row.header;
      const foreign = entry.owner && entry.owner !== projectId;
      if (foreign && file.scope === "source") continue;
      if ("issue" in entry || foreign) {
        const code = "issue" in entry && !foreign ? entry.issue : "unattributable";
        const scope = entry.owner ? "project" : file.scope;
        const existing = diagnostics.find(item => item.code === code && item.scope === scope);
        if (existing) existing.count++;
        else diagnostics.push({ code, count: 1, scope });
        continue;
      }
      items.push({ ...entry.view });
      versions.update(file.reportId).update(entry.revision);
    }
    cache = next;
    return { items, diagnostics, revision: versions.digest("hex") };
  };
}

/** Exact lookup opens only the matching opaque ID under the selected partition. */
export function readLocalReport(root: string, projectId: string, reportId: string) {
  for (const file of archiveFiles(root, projectId)) {
    if (file.reportId !== reportId) continue;
    const parsed = parseFile(file.path, fileMetadata(file.path).size);
    if (parsed.owner && parsed.owner !== projectId) return undefined;
    if ("issue" in parsed) {
      if (parsed.issue === "over-budget") throw new Error("MCP report-over-budget；单份报告超过只读预算");
      throw new Error(parsed.issue === "unattributable" ? "MCP report-unowned" : "MCP report-unreadable");
    }
    return { reportId, revision: parsed.revision, report: parsed.report };
  }
  return undefined;
}

/** Legacy array API for trusted callers. Multi-page readers use the metadata index. */
export function readLocalAiReports(root: string, projectId: string) {
  const items: Array<{ reportId: string; report: Report; revision: string }> = [];
  let bytes = 0;
  for (const file of archiveFiles(root, projectId)) {
    const { size } = fileMetadata(file.path);
    const parsed = parseFile(file.path, size);
    if ("issue" in parsed || parsed.owner !== projectId) continue;
    bytes += size;
    if (items.length >= archivePageSize || bytes > batchBytes) throw new Error("AI 报告超过只读预算；请使用分页读取");
    items.push({ reportId: file.reportId, revision: parsed.revision, report: parsed.report });
  }
  return items;
}

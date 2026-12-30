import { assertAiReportOwnership, reportingUnits, safeAiValue, type AiReadableReport, type CaseOutcome,
  type DebugOutcome, type DebugResult, type EvidencePreview, type SafeExecutionEvidence } from "@apitern/core";
import { pageLimit, type createPager } from "./pagination.js";
import { z } from "zod";
import type { McpPage, McpReport } from "./source.js";

export type ReportSection = "summary" | "failures" | "rows" | "nodes" | "evidence";
type State = "collected" | "not-collected" | "omitted";
type Item = Record<string, unknown>;
type Section = { state: State; items: Iterable<Item> };
const sections = ["summary", "failures", "rows", "nodes", "evidence"] as const;
// A private receipt keeps only measured values, stable UUIDs and enumerated states.
// In particular, even bounded assertion messages can repeat a response body.
const scriptStage = z.enum(["module-pre", "module-post", "folder-pre", "folder-post"]);
const failureKind = z.enum(["transport", "http", "script", "assertion", "extraction", "config", "aborted"]);
const safeString = z.union([z.string().uuid(), scriptStage, z.enum(["debug", "suite", "workflow", "collection", "stress",
  "passed", "failed", "aborted", "skipped", "omitted", "collected", "not-collected", "responded", "entered",
  "prepared", "headers-received", "node-start", "node-end", "node-failure", "recovered", "transport", "assertion",
  "config", "status", "not-retained", "sensitive-selector", "source-omitted", "script", "http", "extraction", "incomplete", "no-data"])]);
const keyName = z.string().regex(/^[A-Za-z]{1,36}$/);
const safeScalar = z.union([z.boolean(), z.number(), safeString]);
// Console text can contain arbitrary business values. Keep only typed provenance
// from the execution console, in its original order, in both live and saved views.
const scriptEvent = z.object({
  source: z.enum(["pre", "post", "script"]), scope: z.enum(["module", "folder"]).optional(),
  level: z.enum(["log", "debug", "info", "warn", "error"]),
  code: z.enum(["script-start", "script-failed", "too-large", "unavailable"]).optional(),
  at: z.string().max(32).datetime().optional(), rowIndex: z.number().int().nonnegative().optional(),
  truncated: z.boolean().optional(),
});
const scriptEvents = z.array(scriptEvent.strict()).max(100);
const retainedItem = z.record(keyName, z.union([safeScalar, z.record(keyName, safeScalar), scriptEvents]))
  .refine(row => Object.entries(row).every(([key,value]) => Array.isArray(value) === (key === "scriptEvents")));
export const retainedReportSchema = z.record(z.enum(sections), z.object({
  state: z.enum(["collected", "not-collected", "omitted"]), items: z.array(retainedItem).max(1000),
}).strict());
export type RetainedReport = z.infer<typeof retainedReportSchema>;
const omitted = ["scripts", "request-response-bodies", "secret-values", "dataset-rows", "headers"];

/** Allow-list individual scalars. Never spread untrusted optional report extensions into tool output. */
function fields(value: object, keys: string): Item {
  const result: Item = {};
  for (const key of keys.split(" ")) {
    const field = (value as Item)[key];
    if (typeof field === "string") {
      result[key] = String(safeAiValue(field)).slice(0, 512);
      if (field.length > 512) result.truncated = true;
    } else if (typeof field === "number" && Number.isFinite(field) || typeof field === "boolean") result[key] = field;
  }
  return result;
}

function assertionFailure(evidence: SafeExecutionEvidence) {
  const failed = evidence.assertions?.find(item => !item.pass);
  if (!failed) return {};
  // Only the already bounded, non-sensitive evidence projection can provide expected and actual.
  const hidden = failed.selector.omitted || failed.selector.truncated
    || /cookie|password|secret|credential|token|authorization|api[-_]?key|密码|密钥|凭据|令牌/i.test(failed.selector.text);
  const preview = (item?: EvidencePreview) => !item || item.omitted || hidden ? undefined : String(safeAiValue(item.text)).slice(0, 256);
  let statusOnly=false;
  if(!hidden)try{statusOnly=JSON.parse(failed.selector.text)?.target==="status";}catch{/* A partial selector cannot establish a status comparison. */}
  const missing=failed.expected?.omitted||failed.actual?.omitted;
  const comparison = (raw?: EvidencePreview) => {
    const value = preview(raw);
    return statusOnly && value && !raw?.truncated && /^[1-5]\d{2}$/.test(value) ? Number(value) : value;
  };
  return { expected: comparison(failed.expected), actual: comparison(failed.actual),
    ...(statusOnly&&{assertionTarget:"status"}),
    ...(hidden?{omissionReason:"sensitive-selector"}:missing?{omissionReason:"source-omitted"}:{}),
    assertionState: hidden || missing ? "omitted" : "collected",
    assertionTruncated: !!(failed.expected?.truncated || failed.actual?.truncated) };
}

function evidenceRow(evidence: SafeExecutionEvidence, projectId: string, revision: string | undefined): Item {
  if (evidence.identity.projectId !== projectId || evidence.identity.definitionRevision !== revision) throw new Error("MCP report-unowned");
  const item = { state: evidence.state, truncated: evidence.truncated };
  if (evidence.state !== "collected") return item;
  return { ...item, ...fields(evidence.identity, "entryId rowIndex nodeId nodeVisitId attempt suiteRow workflowId"),
    ...fields(evidence.timings ?? {}, "requestMs scriptMs iterationMs"),
    ...fields(evidence.response ?? {}, "status"), ...assertionFailure(evidence) };
}

function* outcomes(rows: Array<CaseOutcome | DebugOutcome>, section: ReportSection, owner: string, revision?: string): Generator<Item> {
  for (const [index, row] of rows.entries()) {
    if (section === "failures" && (row.passed || row.skipped)) continue;
    if (section === "evidence") {
      if (row.evidence) yield { index, ...evidenceRow(row.evidence, owner, revision) };
      continue;
    }
    const failed = row.assertions.find(item => !item.pass);
    const item = fields(row, "apiId apiName caseId caseName entryId nodeId nodeVisitId attempt row scope suiteRow workflowId passed skipped durationMs failureKind");
    // Operators can include response and expected values verbatim in both message and error.
    if (failed) item.assertion = { code: z.enum(["ASSERTION_MISSING", "ASSERTION_LIMIT", "ASSERTION_CONFIG", "ASSERTION_FAILED"])
      .safeParse("code" in failed ? failed.code : undefined).data ?? "ASSERTION_FAILED" };
    if (row.evidence) item.evidence = evidenceRow(row.evidence, owner, revision);
    yield { index, ...item };
  }
}

function* entries(items: readonly object[], keys: string): Generator<Item> {
  for (const [index, item] of items.entries()) yield { index, ...fields(item, keys) };
}

// Legacy private history has no source locator or stage. Use only the recorded facts.
type DebugFacts = Pick<DebugResult, "failureKind" | "error" | "scriptStage"> & {
  run: Pick<DebugResult["run"], "total" | "failed" | "passed" | "skipped">;
  outcomes: ReadonlyArray<Pick<DebugOutcome, "passed" | "skipped" | "failureKind">>;
};

/** A cancelled exchange contributes to run.failed. Preserve the explicit outcome as well. */
export function debugVerdict(report: DebugFacts) {
  if (report.failureKind === "aborted" || report.outcomes.some(row => row.failureKind === "aborted")) return "aborted";
  if (report.failureKind || report.error || report.scriptStage || report.run.failed ||
      report.outcomes.some(row => !row.passed && !row.skipped)) return "failed";
  if (report.run.total > 0 && !report.run.skipped && report.run.total === report.run.passed &&
      report.outcomes.length === report.run.total && report.outcomes.every(row => row.passed && !row.skipped)) return "passed";
}

/** Container errors do not change the result of any completed request. Never retain exception strings. */
export function debugSummary(report: DebugFacts) {
  const verdict = debugVerdict(report);
  const stage = scriptStage.safeParse(report.scriptStage).data;
  const kind = failureKind.safeParse(report.failureKind).data;
  return { ...(verdict && { verdict }), ...(kind && { failureKind: kind }), ...(stage && { scriptStage: stage }) };
}

function* debugFailures(report: DebugResult, owner: string): Generator<Item> {
  if (report.scriptStage || report.error || (report.failureKind && !report.outcomes.some(row => !row.passed && !row.skipped)))
    yield { kind: "debug", ...debugSummary(report) };
  yield* outcomes(report.outcomes, "failures", owner, report.sourceProjectRevision);
}

function scriptMetadata(report: DebugResult) {
  const events: z.infer<typeof scriptEvent>[] = [];
  let omitted = report.consoleOmitted ?? 0;
  for (const entry of report.console ?? []) {
    if (entry.source !== "pre" && entry.source !== "post" && entry.source !== "script") continue;
    const event = scriptEvent.safeParse(entry);
    if (event.success && events.length < 100) events.push(event.data);
    else omitted++;
  }
  return {
    ...(events.length && { scriptEvents: events, scriptMessages: "not-retained" }),
    ...(omitted && { consoleOmitted: omitted }),
    ...(report.consoleStatus === "failed" && { consoleFailed: true }),
  };
}

function sectionOf(report: AiReadableReport, section: ReportSection, owner: string): Section {
  assertAiReportOwnership(report, owner);
  const available = (items: Iterable<Item>, partial = false): Section => ({ items, state: partial ? "omitted" : "collected" });
  const absent: Section = { state: "not-collected", items: [] };
  if ("outcomes" in report && "sourceProjectRevision" in report) {
    if (section === "failures") return available(debugFailures(report, owner));
    if (section === "summary") return available([{ kind: "debug", ...debugSummary(report),
      ...fields(report.run, "total passed failed skipped"), ...scriptMetadata(report),
      ...fields(report, "startedAt finishedAt exchangeTotal omittedExchangeCount failureCode") }]);
    if (section === "nodes") return absent;
    if (section === "evidence" && report.exchanges.length) return available(report.exchanges.map((item, index) => ({
      index, ...fields(item, "rowIndex order hopIndex transportState durationMs failureCode"), ...fields(item.response ?? {}, "status"),
    })), !!report.omittedExchangeCount);
    if (section === "evidence" && !report.outcomes.some(row => row.evidence?.state === "collected"))
      return report.outcomes.some(row => row.evidence?.state === "omitted") ? available([], true) : absent;
    return available(outcomes(report.outcomes, section, owner, report.sourceProjectRevision));
  }
  if ("cases" in report) {
    if (section === "summary") {
      const { summary } = reportingUnits(report);
      return available([{ ...fields(report, "kind startedAt finishedAt definitionRevision"), ...fields(summary, "total passed failed skipped entryDiagnostics"),
        requestState: report.requestFacts ? "collected" : "not-collected",
        ...fields(report.requestFacts ?? {}, "requestStarted requestCompleted httpExchanges") }]);
    }
    if (section === "nodes") {
      if (!report.trace) return absent;
      return available(entries(report.trace.events, "nodeId nodeVisitId entryId invocationId type state failureKind code attempt iteration suiteRow delayMs"), report.trace.truncated);
    }
    if (section === "evidence" && !report.cases.some(row => row.evidence?.state === "collected"))
      return report.evidenceOmitted || report.cases.some(row => row.evidence?.state === "omitted") ? available([], true) : absent;
    const rows = outcomes(report.cases, section, owner, report.definitionRevision);
    if (section !== "failures") return available(rows, report.evidenceOmitted);
    return available((function* () {
      yield* rows;
      const { invocations, diagnostics } = reportingUnits(report);
      for (const unit of invocations) if (unit.verdict === "failed" || unit.verdict === "aborted") {
        yield fields(unit, "entryId workflowId invocationId suiteRow verdict");
      }
      yield* entries(diagnostics, "entryId workflowId suiteRow status");
    })(), report.evidenceOmitted);
  }
  if (section === "summary") {
    const basic = { kind: "stress", ...fields(report, "startedAt finishedAt durationMs"), ...fields(report.verdict ?? {}, "status") };
    if ("iterations" in report) return available([{ ...basic, iterations: fields(report.iterations, "started completed passed failed aborted dropped"),
      requests: fields(report.requests, "started completed eligibleCompleted failed"), httpExchanges: fields(report.httpExchanges, "started completed") }]);
    return available([{ ...basic, ...fields(report, "totalRequests ok failed incomplete") }]);
  }
  if (section === "nodes" && "nodes" in report) return available(entries(report.nodes, "nodeId workflowId visits passed failed aborted skipped other"));
  if (section === "rows" || section === "nodes" || !report.failureEvidence?.length) return absent;
  if (!report.failureEvidence.some(item => item.state === "collected"))
    return report.failureEvidence.some(item => item.state === "omitted") ? available([], true) : absent;
  return available(report.failureEvidence.map((item, index) => ({ index, ...evidenceRow(item, owner, report.definitionRevision) })));
}

function retainScalars(item: Item) {
  const data: Record<string, z.infer<typeof safeScalar>> = {};
  for (const [key, field] of Object.entries(item)) {
    if (["error", "apiName", "caseName", "actual", "expected", "message"].includes(key)) continue;
    if (typeof field === "number" || typeof field === "boolean") data[key] = field;
    else if (typeof field === "string" && safeString.safeParse(field).success) data[key] = field;
  }
  if(item.assertionState==="collected"){
    // The private store may keep HTTP status numbers, never arbitrary assertion text or selector values.
    const status=(v:unknown)=>(typeof v==="number"||typeof v==="string")&&/^[1-5]\d{2}$/.test(String(v))?Number(v):undefined;
    const expected=status(item.expected),actual=status(item.actual);
    if(item.assertionTarget==="status"&&!item.assertionTruncated&&expected!==undefined&&actual!==undefined){
      data.expected=expected;data.actual=actual;
    }else{
      data.assertionState="omitted";data.omissionReason="not-retained";
    }
  }
  return data;
}

export function retainReport(report: AiReadableReport, owner: string): RetainedReport {
  const retained = {} as RetainedReport;
  for (const section of sections) {
    const input = sectionOf(report, section, owner);
    const output = retained[section] = { state: input.state, items: [] as RetainedReport[ReportSection]["items"] };
    for (const item of input.items) {
      if (output.items.length >= 1000) { output.state = "omitted"; break; }
      const row: RetainedReport[ReportSection]["items"][number] = retainScalars(item);
      if (section === "summary" && item.scriptEvents) row.scriptEvents = scriptEvents.parse(item.scriptEvents);
      for (const key of ["iterations", "requests", "httpExchanges", "evidence"]) {
        if (item[key] && typeof item[key] === "object") {
          const nested = retainScalars(item[key] as Item);
          if (Object.keys(nested).length) row[key] = nested;
          else output.state = "omitted";
        }
      }
      if (Object.keys(row).some(key => key !== "index")) output.items.push(row);
      else output.state = "omitted";
    }
  }
  return retained;
}

/** Section pages skip the full AI-context serialization, retaining a separate bounded response budget. */
export function projectReportPage(selected: McpReport, page: McpPage & { section: ReportSection }, pager: Pick<ReturnType<typeof createPager>, "page">) {
  const { project, reportId, revision: reportRevision } = selected;
  const key = JSON.stringify(["report", project.preferenceKey, project.revision, reportId, reportRevision, page.section, pageLimit(page)]);
  const content: Section = selected.report ? sectionOf(selected.report, page.section, project.snapshot.project.id)
    : selected.retained ? selected.retained[page.section]
    : { items: [{ ...selected.failure }], state: "not-collected" };
  const rows=pager.page(content.items, page, key);
  return { reportId, reportRevision, section: page.section, state: content.state, ...rows,
    ...(page.section==="failures"&&rows.items.length&&{rerun:{operation:"rerun-preview",runIds:[reportId],requiresConfirmation:true}}),
    omitted: selected.retained ? [...omitted, "private-text", "assertion-values"] : omitted };
}

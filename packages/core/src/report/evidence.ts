import { workflowMarkers } from "../workflow/privateFacts.js";
import { observeCredentialHeader, observeCredentialQuery } from "../credentials/headerMarkers.js";
import type { ConsoleRecord } from "./consoleModel.js";
import { projectConsole } from "./console.js";
import { projectStressConsole } from "../stress/console.js";
import { Buffer } from "node:buffer";
import { createCredentialOutputSanitizer, type CredentialOutputSanitizer } from "../credentials/output.js";
import { projectRequestHeader, projectResponseHeader } from "../debug/projection.js";
import type { CaseExecutionResult } from "../runner/caseExecutor.js";
import type { CaseOutcome, EvidenceIdentity, EvidencePreview, RunResult, SafeExecutionEvidence } from "./types.js";
import { reportingUnits } from "./units.js";
import { workflowToRunResult } from "../workflow/adapter.js";
import type { WorkflowRunResult } from "../workflow/runner.js";
import type { StressReport, StressSafetyTarget } from "../stress/model.js";
import { StressReportSchema, STRESS_FAILURE_KINDS } from "../stress/model.js";
import { StressReportV2Schema, type StressReportV2 } from "../stress/reportV2.js";
import { StressMetricBudgetsSchema, type StressMetricPlan } from "../stress/plan.js";

export type EvidenceOutputBoundary = CredentialOutputSanitizer & { businessUnavailable?: boolean; redactIdentity?: (id: string) => string };
/** Run-private marker messages share the existing report byte ceiling; never include their values in errors. */
export const PRIVATE_EVIDENCE_BYTES = 16 * 1024 * 1024;
export function privateEvidenceMarkers(input: unknown, maxBytes = PRIVATE_EVIDENCE_BYTES): string[] {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > PRIVATE_EVIDENCE_BYTES || !Array.isArray(input) || input.some((value) => typeof value !== "string") || Buffer.byteLength(JSON.stringify(input)) > maxBytes) throw new Error("Private evidence marker message invalid or exceeds capacity");
  return input;
}
export interface EvidenceBudget { bodyBytes: number; valueBytes: number; caseBytes: number; reportBytes: number; remaining: number }
export type EvidenceLimits = Partial<Omit<EvidenceBudget, "remaining">> & { workflowMetadataBytes?: number };
export function createEvidenceBudget(limits: Partial<Omit<EvidenceBudget, "remaining">> = {}): EvidenceBudget {
  const budget = { bodyBytes: 64 * 1024, valueBytes: 4 * 1024, caseBytes: 256 * 1024, reportBytes: 16 * 1024 * 1024, ...limits };
  for (const value of Object.values(budget)) if (!Number.isSafeInteger(value) || value < 1) throw new TypeError("Invalid evidence budget");
  return { ...budget, remaining: budget.reportBytes };
}
export interface ExecutionEvidenceInput { execution: CaseExecutionResult; identity: EvidenceIdentity; mode?: "none" | "failures" | "summary" | "all"; omitBusiness?: boolean }
function identityDto(input: EvidenceIdentity): EvidenceIdentity {
  const { projectId, definitionRevision, suiteRunId, entryId, suiteRow, rowIndex, nodeId, workflowId, environmentId, dataDigest, datasetId, stressRunId, vuId, iterationId, stageId } = input;
  const locator = input.locator && { collectionId: input.locator.collectionId, folderIds: [...input.locator.folderIds], apiId: input.locator.apiId, caseId: input.locator.caseId, scope: input.locator.scope };
  return { projectId, definitionRevision, suiteRunId, entryId, suiteRow, rowIndex, nodeId, workflowId, environmentId, dataDigest, datasetId, stressRunId, vuId, iterationId, stageId, locator, ...workflowIdentityDto(input) };
}
function workflowInvocationDto(input: Partial<import("../workflow/trace.js").WorkflowInvocationIdentity>) {
  return { invocationId: input.invocationId, parentInvocationId: input.parentInvocationId,
    invocationPath: input.invocationPath?.map(({ workflowId, nodeId, branchId, iteration, handler }) => ({ workflowId, nodeId, branchId, iteration, handler })) };
}
function workflowIdentityDto(input: Partial<import("../workflow/trace.js").WorkflowNodeIdentity>) {
  return { ...workflowInvocationDto(input), nodeVisitId: input.nodeVisitId, attempt: input.attempt };
}
function traceEventDto(event: import("../workflow/trace.js").WorkflowTraceEvent, text: (value: string) => string): import("../workflow/trace.js").WorkflowTraceEvent {
  const child = event.childInvocation;
  return { ...workflowIdentityDto(event), type: event.type, nodeId: event.nodeId, branchId: event.branchId, iteration: event.iteration,
    entryId: event.entryId, suiteRow: event.suiteRow, state: event.state, cause: event.cause, code: event.code, failureKind: event.failureKind, delayMs: event.delayMs,
    message: event.message === undefined ? undefined : text(event.message),
    childInvocation: child && { invocationId: child.invocationId, parentInvocationId: child.parentInvocationId, invocationPath: workflowInvocationDto(child).invocationPath! } };
}
function diagnosticText(value: string, boundary: EvidenceOutputBoundary, budget: EvidenceBudget): string {
  return boundedSafeText(boundary.redactText(value), budget);
}
function boundedSafeText(safe: string, budget: EvidenceBudget): string {
  const allowance = Math.max(0, Math.min(budget.valueBytes, budget.remaining - 128));
  const fullBytes = Buffer.byteLength(JSON.stringify(safe)) - 2;
  const suffix = fullBytes <= allowance ? "" : allowance >= 20 ? " [truncated/omitted]" : allowance >= 1 ? "~" : "";
  const contentAllowance = allowance - Buffer.byteLength(suffix);
  let text = ""; let used = 0;
  for (const char of safe) { const size = Buffer.byteLength(JSON.stringify(char)) - 2; if (used + size > contentAllowance) break; text += char; used += size; }
  budget.remaining = Math.max(0, budget.remaining - used - Buffer.byteLength(suffix) - 128);
  return text + suffix;
}
function redactTraceOutput(raw: RunResult["trace"], boundary: EvidenceOutputBoundary, budget: EvidenceBudget): RunResult["trace"] {
  if (!raw) return undefined;
  const safe = { events: [] as NonNullable<RunResult["trace"]>["events"], totalEvents: raw.totalEvents, truncated: raw.truncated };
  for (const event of raw.events) {
    if (safe.events.length >= 20000 || budget.remaining < 1024) { safe.truncated = true; break; }
    const dto = traceEventDto(event, boundary.redactText);
    budget.remaining = Math.max(0, budget.remaining - Buffer.byteLength(JSON.stringify(dto)) - 32);
    safe.events.push(dto);
  }
  return safe;
}
export function expandMarkers(values: readonly string[]): string[] {
  return values.flatMap((value) => { let encoded = value; try { encoded = encodeURIComponent(value); } catch { /* retain the complete original marker */ }
    return [value, encoded, Buffer.from(value).toString("base64"), JSON.stringify(value).slice(1, -1)]; });
}
const UNRELIABLE_COOKIE_TEXT = "[omitted: unavailable Set-Cookie boundaries]";
function unreliableResponseCookies(execution: CaseExecutionResult): boolean {
  return Object.keys(execution.response?.headers ?? {}).some((name) => name.toLowerCase() === "set-cookie")
    && !execution.response?.rawHeaders?.some(([name]) => name.toLowerCase() === "set-cookie");
}
function executionMarkers(execution: CaseExecutionResult): string[] {
  const values = new Set<string>();
  const add = (value: unknown): void => {
    if (typeof value === "string") { if (value) values.add(value); }
    else if (value && typeof value === "object") {
      values.add(JSON.stringify(value));
      if (Array.isArray(value)) for (const nested of value) add(nested);
      else for (const [key, nested] of Object.entries(value)) { add(key); add(nested); }
    }
    else if (value !== undefined && value !== null) values.add(String(value));
  };
  for (const extraction of execution.extractionOutcomes ?? []) if (extraction.sensitive) add(extraction.value);
  const auth = execution.request.auth;
  if (auth.kind === "bearer") { add(auth.token); add(`Bearer ${auth.token}`); }
  if (auth.kind === "basic") { add(auth.password); add(`Basic ${Buffer.from(`${auth.username}:${auth.password}`).toString("base64")}`); }
  if (auth.kind === "apikey") add(auth.value);
  for (const marker of execution.headerMarkers ?? []) add(marker);
  observeCredentialQuery(execution.request.query, add);
  for (const [key, value] of Object.entries(execution.request.headers)) observeCredentialHeader(key, value, add);
  for (const [key, value] of execution.response?.rawHeaders ?? Object.entries(execution.response?.headers ?? {})) {
    observeCredentialHeader(key, value, add);
  }
  return [...values];
}

/** Complete raw values are sanitized before any byte limit is applied. Host-only entry point. */
export function projectExecutionEvidence(input: ExecutionEvidenceInput, boundary: EvidenceOutputBoundary, budget: EvidenceBudget): SafeExecutionEvidence {
  const { execution: raw } = input;
  const cookiesUnavailable = unreliableResponseCookies(raw) || boundary.businessUnavailable === true;
  const local = createCredentialOutputSanitizer(expandMarkers(executionMarkers(raw))); const outer = boundary;
  boundary = { redactText: (value) => local.redactText(outer.redactText(value)), redactValue: <T>(value: T): T => local.redactValue(outer.redactValue(value)) };
  const identity = identityDto({ ...input.identity, ...(raw.outcome.locator ? { locator: raw.outcome.locator } : {}) });
  const result: SafeExecutionEvidence = { identity, state: "not-collected", scriptDiagnostics: "not-collected", truncated: false };
  if (input.mode === "none") return result;
  if ((input.mode ?? "failures") === "failures" && raw.outcome.passed) return result;
  if (budget.remaining < 512) return { ...result, state: "omitted", truncated: true };
  budget.remaining -= 512;
  let remaining = Math.max(0, budget.caseBytes - 512);
  // Charge framing/field names conservatively as well as every preview's UTF-8 bytes.
  const preview = (value: unknown, limit = budget.valueBytes, business = true): EvidencePreview => {
    const serialized = typeof value === "string" ? value : JSON.stringify(value) ?? "unavailable";
    const omittedBusiness = (cookiesUnavailable || input.omitBusiness) && business;
    const safe = omittedBusiness ? input.omitBusiness ? "[REDACTED]" : UNRELIABLE_COOKIE_TEXT : business ? boundary.redactText(serialized) : serialized;
    const allowance = Math.max(0, Math.min(limit, remaining - 128, budget.remaining - 128));
    let text = ""; let bytes = 0; let contentBytes = 0;
    for (const char of safe) { const size = Buffer.byteLength(JSON.stringify(char)) - 2; const contentSize = Buffer.byteLength(char); if (bytes + size > allowance || contentBytes + contentSize > limit) break; text += char; bytes += size; contentBytes += contentSize; }
    const charge = Math.min(Math.min(remaining, budget.remaining), bytes + 128);
    remaining -= charge; budget.remaining -= charge;
    const truncated = text.length !== safe.length;
    if (truncated) result.truncated = true;
    return { text, truncated, ...(omittedBusiness || allowance === 0 ? { omitted: true } : {}) };
  };
  result.state = "collected";
  result.timings = { requestMs: raw.requestTimeMs, scriptMs: raw.scriptTimeMs, iterationMs: raw.iterationTimeMs };
  const request = raw.request;
  const body = request.protocol === "soap" ? request.envelope : request.protocol === "websocket" ? request.message : request.body;
  const requestBody = typeof body === "string" ? body : body && "content" in body ? body.content
    : body === undefined ? "" : undefined;
  const summary = input.mode === "summary" && raw.outcome.passed;
  const omitted = () => ({ text: "", omitted: true, truncated: false });
  result.request = { protocol: request.protocol, ...("method" in request ? { method: request.method } : {}), url: preview(summary ? request.url.split(/[?#]/, 1)[0]!.replace(/(\/\/)[^/]*@/, "$1") : request.url + (request.query.length ? ` query=${JSON.stringify(request.query)}` : "")),
    headers: summary ? omitted() : preview(Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [boundary.redactText(name), projectRequestHeader(name, value, boundary)]))),
    body: summary ? omitted() : requestBody === undefined ? { text: "unavailable", truncated: false, omitted: true } : preview(requestBody, budget.bodyBytes) };
  if (raw.response) {
    const headers: { [name: string]: string | string[] } = Object.fromEntries(Object.entries(raw.response.headers).filter(([name]) => name.toLowerCase() !== "set-cookie")
      .map(([name, value]) => [boundary.redactText(name), projectResponseHeader(name, value, boundary)]));
    const cookies = raw.response.rawHeaders?.filter(([name]) => name.toLowerCase() === "set-cookie");
    if (cookies?.length) headers["set-cookie"] = cookies.map(([name, value]) => projectResponseHeader(name, value, boundary));
    result.response = { status: raw.response.status, headers: summary ? omitted() : preview(headers),
      body: summary ? omitted() : raw.response.textAvailable === false ? { text: "unavailable", truncated: false, omitted: true } : preview(raw.response.bodyText, budget.bodyBytes) };
    if (summary || raw.response.textAvailable === false || cookiesUnavailable || input.omitBusiness) result.bodyUnavailable = true;
  }
  else result.bodyUnavailable = true;
  // Public selector enums are protocol metadata; all dynamic selector strings (including
  // namespace prefixes) are business content even when the surrounding preview is typed.
  const selectorText = (value: string) => cookiesUnavailable ? UNRELIABLE_COOKIE_TEXT : boundary.redactText(value);
  const selectorPreview = (selector: NonNullable<CaseExecutionResult["assertionOutcomes"]>[number]["selector"]) => preview({ target: selector.target, match: selector.match,
    ...(selector.path === undefined ? {} : { path: selectorText(selector.path) }), ...(selector.headerName === undefined ? {} : { headerName: selectorText(selector.headerName) }),
    ...(selector.cookieName === undefined ? {} : { cookieName: selectorText(selector.cookieName) }),
    ...(selector.namespaces === undefined ? {} : { namespaces: Object.fromEntries(Object.entries(selector.namespaces).map(([prefix, uri]) => [selectorText(prefix), selectorText(uri)])) }) }, budget.valueBytes, false);
  // An ID is user-supplied. Decide on the complete string before clipping it,
  // and never join a redaction marker to a real assertion with the same name.
  const assertionId = (id: string) => local.redactText((outer.redactIdentity ?? outer.redactText)(id)) !== id
    ? omitted() : preview(id, budget.valueBytes, false);
  result.assertions = summary ? undefined : raw.assertionOutcomes?.flatMap((assertion) => remaining <= 1024 || budget.remaining <= 1024 ? (result.truncated = true, []) : [{ id: assertionId(assertion.id), op: preview(assertion.op, budget.valueBytes, false), selector: selectorPreview(assertion.selector), code: preview(assertion.code, budget.valueBytes, false), pass: assertion.pass,
    message: preview(assertion.message), ...(assertion.actual === undefined ? {} : { actual: preview(assertion.actual) }), ...(assertion.expected === undefined ? {} : { expected: preview(assertion.expected) }),
    ...(assertion.differencePath === undefined ? {} : { differencePath: preview(assertion.differencePath) }), ...(assertion.schemaPath === undefined ? {} : { schemaPath: preview(assertion.schemaPath) }) }]);
  result.extractions = raw.extractionOutcomes?.flatMap((extraction) => remaining <= 1024 || budget.remaining <= 1024 ? (result.truncated = true, []) : [{ id: preview(extraction.id, budget.valueBytes, false), name: preview(extraction.name), selector: selectorPreview(extraction.selector), status: extraction.status, code: preview(extraction.code, budget.valueBytes, false),
    published: extraction.published, sensitive: extraction.sensitive, message: summary ? omitted() : preview(extraction.message), ...(extraction.value === undefined || summary &&
      (!extraction.published || typeof extraction.value === "object" || String(extraction.value).length > 256) ? {} : { value: preview(extraction.sensitive ? "[REDACTED]" : extraction.value) }) }]);
  result.scriptDiagnostics = raw.outcome.assertions.length ? "existing-assertions-only" : "not-collected";
  return result;
}

/** Rich worker samples are already sanitized by the private union; a coordinator may narrow their previews further. */
function boundRetainedStressEvidence(input: SafeExecutionEvidence, budget: EvidenceBudget): SafeExecutionEvidence {
  let safe = structuredClone(input);
  let remaining = Math.max(0, Math.min(budget.caseBytes, budget.remaining) - 512);
  const preview = (value: EvidencePreview | undefined, limit = budget.valueBytes): void => {
    if (!value) return;
    const allowance = Math.max(0, Math.min(limit, remaining - 128));
    let text = "", bytes = 0;
    for (const char of value.text) {
      const size = Buffer.byteLength(JSON.stringify(char)) - 2;
      if (bytes + size > allowance) break;
      text += char; bytes += size;
    }
    if (text.length !== value.text.length) { value.truncated = true; safe.truncated = true; }
    value.text = text; remaining = Math.max(0, remaining - bytes - 128);
  };
  if (safe.request) { preview(safe.request.url); preview(safe.request.headers); preview(safe.request.body, budget.bodyBytes); }
  if (safe.response) { preview(safe.response.headers); preview(safe.response.body, budget.bodyBytes); }
  for (const assertion of safe.assertions ?? []) for (const [key, value] of Object.entries(assertion)) if (key !== "pass") preview(value as EvidencePreview);
  for (const extraction of safe.extractions ?? []) for (const [key, value] of Object.entries(extraction)) if (!["status", "published", "sensitive"].includes(key)) preview(value as EvidencePreview);
  const capacity = Math.min(budget.caseBytes, budget.remaining);
  if (Buffer.byteLength(JSON.stringify(safe)) > capacity) safe = { identity: safe.identity, state: "omitted", truncated: true, bodyUnavailable: true, scriptDiagnostics: "not-collected" };
  const bytes = Buffer.byteLength(JSON.stringify(safe));
  if (bytes > capacity) throw new Error("Execution evidence identity framing exceeds capacity");
  budget.remaining -= bytes;
  return safe;
}

/** Typed execution protocols are copied by origin; only business fields use the generic sanitizer. */
function redactCaseOutput(raw: CaseOutcome, boundary: EvidenceOutputBoundary): CaseOutcome {
  // A later output boundary can know additional private markers. Apply it on every
  // alias of a node (outcome, outcomes and report.cases), without mutating history.
  const evidence = raw.evidence && structuredClone(raw.evidence);
  if (evidence?.console) {
    Object.assign(evidence, projectConsole({
      console: evidence.console, consoleStatus: evidence.consoleStatus, consoleOmitted: evidence.consoleOmitted,
    }, boundary));
  }
  return { ...workflowIdentityDto(raw), apiId: raw.apiId, caseId: raw.caseId, scope: raw.scope, locator: raw.locator && structuredClone(raw.locator), row: raw.row, nodeId: raw.nodeId, entryId: raw.entryId, suiteRow: raw.suiteRow,
    ...(raw.enterpriseProtocol && {enterpriseProtocol:{
      id:boundary.redactText(raw.enterpriseProtocol.id),version:boundary.redactText(raw.enterpriseProtocol.version),
      digest:boundary.redactText(raw.enterpriseProtocol.digest),operation:boundary.redactText(raw.enterpriseProtocol.operation),
    }}),
    apiName: boundary.redactText(raw.apiName), caseName: boundary.redactText(raw.caseName), passed: raw.passed, skipped: raw.skipped, skipReason: raw.skipReason, durationMs: raw.durationMs, failureKind: raw.failureKind,
    error: raw.error === undefined ? undefined : boundary.redactText(raw.error),
    assertions: raw.assertions.map((item) => ({ pass: item.pass, kind: item.kind, code: item.code, message: boundary.redactText(item.message),
      differencePath: item.differencePath === undefined ? undefined : boundary.redactText(item.differencePath), schemaPath: item.schemaPath === undefined ? undefined : boundary.redactText(item.schemaPath) })),
    ...(evidence === undefined ? {} : { evidence }) };
}
function redactBudgetedCaseOutput(raw: CaseOutcome, boundary: EvidenceOutputBoundary, budget: EvidenceBudget): CaseOutcome {
  const rowBudget = { ...budget, remaining: Math.min(budget.caseBytes, budget.remaining) };
  const safe = redactCaseOutput(raw, { ...boundary, redactText: (value) => boundedSafeText(boundary.redactText(value), rowBudget) });
  return enforceCaseBudget(safe, budget);
}
/** Immutable identity/facts cannot be silently clipped to fit a smaller case ceiling. */
function enforceCaseBudget(safe: CaseOutcome, budget: EvidenceBudget): CaseOutcome {
  const omitEvidence = () => { if (safe.evidence) safe.evidence = { identity: safe.evidence.identity, state: "omitted", truncated: true, bodyUnavailable: true, scriptDiagnostics: "not-collected" }; };
  if (safe.evidence && Buffer.byteLength(JSON.stringify(safe.evidence)) > budget.caseBytes) omitEvidence();
  if (safe.evidence && Buffer.byteLength(JSON.stringify(safe.evidence)) > budget.caseBytes) throw new Error("Execution case evidence identity framing exceeds capacity");
  if (Buffer.byteLength(JSON.stringify(safe)) > budget.caseBytes) {
    const marker = boundedSafeText("[omitted diagnostics: case budget]", { ...budget, remaining: budget.valueBytes + 128 });
    safe.apiName = safe.caseName = marker;
    safe.error = safe.error === undefined ? undefined : marker; safe.assertions = [];
    omitEvidence();
  }
  if (Buffer.byteLength(JSON.stringify(safe)) > budget.caseBytes) throw new Error("Execution case identity framing exceeds capacity");
  return safe;
}
function redactRunOutput(raw: RunResult, boundary: EvidenceOutputBoundary, budget: EvidenceBudget, attachments = true): RunResult {
  return { ...(raw.moduleStopped === true ? {moduleStopped:true as const, ...(raw.moduleScope ? {moduleScope:{
      started:raw.moduleScope.started, total:raw.moduleScope.total,
      rowsStarted:raw.moduleScope.rowsStarted, rowsPlanned:raw.moduleScope.rowsPlanned, requestsStarted:raw.moduleScope.requestsStarted,
    }} : {})} : {}), collectionId: raw.collectionId, collectionName: boundary.redactText(raw.collectionName), envName: raw.envName === undefined ? undefined : boundary.redactText(raw.envName),
    workflowDetail: raw.workflowDetail && redactWorkflowOutput(raw.workflowDetail, boundary, budget, false),
    reportingMode: raw.reportingMode, workflowUnits: raw.workflowUnits?.map((unit) => ({ ...unit, error: unit.error === undefined ? undefined : boundary.redactText(unit.error) })),
    requestFacts: raw.requestFacts && { ...raw.requestFacts }, trace: attachments ? redactTraceOutput(raw.trace, boundary, budget) : undefined,
    kind: raw.kind, projectId: raw.projectId, definitionRevision: raw.definitionRevision, workflowId: raw.workflowId, startedAt: raw.startedAt, finishedAt: raw.finishedAt,
    total: raw.total, passed: raw.passed, failed: raw.failed, skipped: raw.skipped, evidenceOmitted: raw.evidenceOmitted, reportFailure: raw.reportFailure,
    executionIdentity: raw.executionIdentity && identityDto(raw.executionIdentity), reportingUnits: raw.reportingUnits && { ...raw.reportingUnits },
    containerEvidence: attachments && raw.containerEvidence?.length ? raw.containerEvidence.map(item => ({
      identity: identityDto(item.identity), state: item.state, scriptDiagnostics: item.scriptDiagnostics, truncated: item.truncated,
      ...projectConsole({ console: item.console ?? [], consoleStatus: item.consoleStatus, consoleOmitted: item.consoleOmitted }, boundary, budget.valueBytes),
    })) : undefined,
    cases: attachments ? raw.cases.map((item) => redactBudgetedCaseOutput(item, boundary, budget)) : [], warnings: raw.warnings?.map((item) => boundary.redactText(item)),
    suite: raw.suite && { ...structuredClone(raw.suite), entries: raw.suite.entries?.map((entry) => ({ ...structuredClone(entry), error: entry.error === undefined ? undefined : boundary.redactText(entry.error) })) },
    workflow: raw.workflow && { ...structuredClone(raw.workflow), entries: raw.workflow.entries.map((entry) => ({ ...structuredClone(entry), label: entry.label === undefined ? undefined : boundary.redactText(entry.label), error: entry.error === undefined ? undefined : boundary.redactText(entry.error) })) } };
}
function redactWorkflowOutput(raw: WorkflowRunResult, boundary: EvidenceOutputBoundary, budget: EvidenceBudget, attachments = true): WorkflowRunResult {
  const failure = (value: NonNullable<import("../workflow/runner.js").NodeResult["primaryError"]>) => ({ code: value.code, cause: value.cause, failureKind: value.failureKind, message: boundary.redactText(value.message) });
  const text = (value?: string) => value === undefined ? undefined : boundary.redactText(value);
  return { ...workflowInvocationDto(raw), environmentName: text(raw.environmentName), definitionRevision: raw.definitionRevision, reportingMode: raw.reportingMode, requestFacts: raw.requestFacts && { ...raw.requestFacts }, trace: attachments ? redactTraceOutput(raw.trace, boundary, budget) : undefined, workflowId: raw.workflowId, workflowName: boundary.redactText(raw.workflowName), status: raw.status, total: raw.total, passed: raw.passed, failed: raw.failed, skipped: raw.skipped, verdict: raw.verdict,
    startedAt: raw.startedAt, finishedAt: raw.finishedAt, warnings: raw.warnings.map((item) => boundary.redactText(item)), report: attachments && raw.report ? redactRunOutput(raw.report, boundary, budget) : undefined,
    nodeResults: raw.nodeResults.map((node) => ({ ...workflowIdentityDto(node), nodeId: node.nodeId, kind: node.kind, state: node.state, skipReason: node.skipReason, failureKind: node.failureKind,
      durationMs: node.durationMs,
      facts: node.facts && {
        op: node.facts.op, matched: node.facts.matched, field: text(node.facts.field), left: text(node.facts.left), right: text(node.facts.right),
        delayMs: node.facts.delayMs, nextId: node.facts.nextId,
        assignments: node.facts.assignments?.map(item => ({ name: boundary.redactText(item.name), value: boundary.redactText(item.value) })),
        references: node.facts.references?.map(name => boundary.redactText(name)),
      },
      primaryError: node.primaryError && failure(node.primaryError), secondaryErrors: node.secondaryErrors?.map(failure), recoveredError: node.recoveredError && failure(node.recoveredError),
      attempts: node.attempts?.map((attempt) => ({ attempt: attempt.attempt, state: attempt.state, error: attempt.error && failure(attempt.error) })),
      policyEvents: node.policyEvents && structuredClone(node.policyEvents), branches: node.branches && structuredClone(node.branches),
      childInvocations: node.childInvocations?.map((child) => redactWorkflowOutput(child, boundary, budget, attachments)), policyInvocations: node.policyInvocations?.map((child) => ({ role: child.role, result: redactWorkflowOutput(child.result, boundary, budget, attachments) })),
      label: node.label === undefined ? undefined : boundary.redactText(node.label), error: node.error === undefined ? undefined : boundary.redactText(node.error),
      outcomes: attachments ? node.outcomes?.map((item) => redactBudgetedCaseOutput(item, boundary, budget)) : undefined, outcome: attachments && node.outcome ? redactBudgetedCaseOutput(node.outcome, boundary, budget) : undefined })) };
}
function redactSafetyTarget<T extends { origin: string; appliedPolicy?: { trustedOrigins?: readonly string[]; deniedOrigins?: readonly string[] } }>(raw: T, boundary: EvidenceOutputBoundary): T {
  return { ...structuredClone(raw), origin: boundary.redactText(raw.origin), appliedPolicy: raw.appliedPolicy && { ...structuredClone(raw.appliedPolicy),
    trustedOrigins: raw.appliedPolicy.trustedOrigins?.map((origin) => boundary.redactText(origin)), deniedOrigins: raw.appliedPolicy.deniedOrigins?.map((origin) => boundary.redactText(origin)) } };
}
function redactStressOutput<T extends StressReport | StressReportV2>(raw: T, boundary: EvidenceOutputBoundary, budget = createEvidenceBudget(), evidenceCharged = false): T {
  // The strict existing schema supplies this protocol allowlist; all other report fields are numeric/enum/identity.
  const v2 = "formatVersion" in raw && raw.formatVersion === 2;
  const safe = (v2 ? StressReportV2Schema.parse(raw) : StressReportSchema.parse(raw)) as T;
  if (!evidenceCharged) budget.remaining = Math.max(0, budget.remaining - Buffer.byteLength(JSON.stringify(safe.failureEvidence ?? [])));
  const text = (value: string) => budget.remaining < 128 ? "[omitted diagnostics: budget exhausted]" : diagnosticText(value, boundary, budget);
  const collection = (items: readonly string[] | undefined): string[] | undefined => {
    if (!items) return undefined;
    const projected: string[] = [];
    for (const value of items) { if (budget.remaining < 128) break; projected.push(text(value)); }
    if (projected.length < items.length) {
      const omitted = `[omitted diagnostics: ${items.length - projected.length} values; budget exhausted]`;
      projected.push(omitted); budget.remaining = Math.max(0, budget.remaining - Buffer.byteLength(omitted) - 2);
    }
    return projected;
  };
  safe.errorKinds = {};
  for (const [error, count] of Object.entries(raw.errorKinds)) {
    const fixedCategory = error === "other" || STRESS_FAILURE_KINDS.some((kind) => kind === error)
      || (safe.endpoints !== undefined && /^HTTP_[1-9][0-9]*$/.test(error) && Number.isSafeInteger(Number(error.slice(5))));
    const key = v2 && fixedCategory ? error : text(error);
    Object.defineProperty(safe.errorKinds, key, { value: (Object.hasOwn(safe.errorKinds, key) ? safe.errorKinds[key]! : 0) + count, enumerable: true, configurable: true, writable: true });
  }
  if (safe.verdict) safe.verdict.violations = safe.verdict.violations.map((item, index) => ({ ...item, message: text(raw.verdict!.violations[index]!.message) }));
  const redactGenerator = (generator: NonNullable<StressReport["generator"]>) => ({ ...generator, unavailableReason: generator.unavailableReason === undefined ? undefined : text(generator.unavailableReason) });
  const redactSafety = (safety: NonNullable<StressReport["safety"]>) => ({ ...safety, unavailableReason: safety.unavailableReason === undefined ? undefined : text(safety.unavailableReason), targetOrigins: safety.targetOrigins.map((target) => ({ ...target,
    origin: text(target.origin), appliedPolicy: target.appliedPolicy && { ...target.appliedPolicy, trustedOrigins: collection(target.appliedPolicy.trustedOrigins), deniedOrigins: collection(target.appliedPolicy.deniedOrigins) } })) });
  if (safe.generator) safe.generator = redactGenerator(safe.generator);
  for (const row of safe.endpoints ?? []) {
    if (row.label === undefined) continue;
    if (boundary.businessUnavailable) delete row.label;
    else row.label = text(row.label);
  }
  if (safe.safety) safe.safety = redactSafety(safe.safety);
  if (safe.distributed && "perShard" in safe.distributed) safe.distributed = { ...safe.distributed, perShard: safe.distributed.perShard.map((shard) => ({ ...shard, generator: redactGenerator(shard.generator), safety: shard.safety && redactSafety(shard.safety) })),
    shardErrors: safe.distributed.shardErrors?.map((shard) => ({ ...shard, error: text(shard.error) })) };
  if (v2) {
    const report = safe as StressReportV2;
    if (report.targetLabel !== undefined) {
      if (boundary.businessUnavailable) delete report.targetLabel;
      else report.targetLabel = text(report.targetLabel);
    }
    if (boundary.businessUnavailable) delete report.nodeLabels;
    else for (const row of report.nodeLabels ?? []) {
      if (row.workflow) row.workflow = text(row.workflow);
      if (row.node) row.node = text(row.node);
    }
    // Inputs are business JSON; the surrounding identifiers/enums remain opaque typed metadata.
    const projectInputs = (owner: { inputs?: Record<string, import("../contract/schemaNode.js").JsonValue> }) => {
      if (boundary.businessUnavailable) delete owner.inputs;
      else if (owner.inputs) owner.inputs = boundary.redactValue(owner.inputs);
    };
    if (report.target.kind === "workflow") projectInputs(report.target);
    if (report.plan.target.kind === "workflow") projectInputs(report.plan.target);
    if (report.plan.scenarios && report.scenarios) {
      // Keep the two projections aligned even if redaction collapses names.
      const names = report.plan.scenarios.map(s => boundary.businessUnavailable ? "" : text(s.name).trim());
      const hidden = names.some(n => !n || n.length > 80) || new Set(names).size !== names.length;
      for (const [i, scenario] of report.plan.scenarios.entries()) {
        const row = report.scenarios[i]!;
        scenario.name = row.name = hidden ? "#" + (i + 1) : names[i]!;
        if (boundary.businessUnavailable) delete row.targetLabel;
        else if (row.targetLabel) row.targetLabel = text(row.targetLabel);
        if (scenario.target.kind === "workflow") projectInputs(scenario.target);
      }
    }
    for (const role of ["setup", "vuSetup", "vuTeardown", "teardown"] as const) {
      const step = report.plan.lifecycle?.[role]; if (step) projectInputs(step);
    }
    projectStressConsole(report, boundary, budget);
  }
  if (Buffer.byteLength(JSON.stringify(safe)) > budget.reportBytes) throw new Error("Merged evidence report exceeds capacity");
  return safe;
}

/** Final host persistence/IPC/worker boundary, preserving fixed keys and already projected evidence. */
export function redactExecutionOutput<T>(value: T, boundary: EvidenceOutputBoundary, limits: Partial<Omit<EvidenceBudget, "remaining">> = {}): T {
  if (value && typeof value === "object") {
    const raw = value as Record<string, unknown>;
    if ((Array.isArray(raw.cases) && typeof raw.collectionId === "string") || (Array.isArray(raw.nodeResults) && typeof raw.workflowId === "string")) {
      const budget = createEvidenceBudget(limits);
      const bounded = { ...boundary, redactText: (text: string) => diagnosticText(text, boundary, budget) };
      const safe = Array.isArray(raw.cases) ? redactRunOutput(value as unknown as RunResult, bounded, budget) : redactWorkflowOutput(value as unknown as WorkflowRunResult, bounded, budget);
      // This is the actual final DTO, including repeated nested aliases and structural framing.
      if (Buffer.byteLength(JSON.stringify(safe)) > budget.reportBytes) throw new Error("Execution output exceeds capacity");
      return safe as T;
    }
    if (typeof raw.totalRequests === "number" && typeof raw.concurrency === "number") return redactStressOutput(value as unknown as StressReport | StressReportV2, boundary, createEvidenceBudget(limits)) as T;
    if (raw.protocolVersion === 2 && typeof raw.shardId === "string") {
      if (raw.ok === false) return { protocolVersion: 2, shardId: raw.shardId, ok: false, error: boundary.redactText(String(raw.error)) } as T;
      if (Array.isArray(raw.samples)) {
        const samples = raw.samples.map((sample) => redactExecutionOutput(sample, boundary));
        const generator = raw.generator as NonNullable<StressReport["generator"]>;
        return { protocolVersion: 2, ok: true, shardId: raw.shardId, samples, generator: { ...structuredClone(generator), unavailableReason: generator.unavailableReason === undefined ? undefined : boundary.redactText(generator.unavailableReason) }, measurementWindow: structuredClone(raw.measurementWindow), failureEvidence: structuredClone(raw.failureEvidence) } as T;
      }
    }
    if (typeof raw.status === "number" && typeof raw.ok === "boolean") {
      const metadata = Object.fromEntries(["timeMs", "requestTimeMs", "scriptTimeMs", "iterationTimeMs", "requestStarted", "requestCompleted", "status", "ok", "failureKind"].filter((key) => raw[key] !== undefined).map((key) => [key, raw[key]]));
      return { ...metadata, error: raw.error === undefined ? undefined : boundary.redactText(String(raw.error)),
        ...(raw.outcome === undefined ? {} : { outcome: redactCaseOutput(raw.outcome as CaseOutcome, boundary) }), ...(raw.safety === undefined ? {} : { safety: redactSafetyTarget(raw.safety as StressSafetyTarget, boundary) }) } as T;
    }
  }
  return boundary.redactValue(value);
}

/** Raw observations live only until the host finalizes output. No marker values enter the returned DTO. */
export function createExecutionEvidenceCollector(base: EvidenceIdentity, markers: readonly string[], options: { mode?: ExecutionEvidenceInput["mode"]; maxSamples?: number; privateMarkers?: boolean; limits?: EvidenceLimits } = {}) {
  const sensitive = new Set<string>(); let markerBytes = 2; let markerFailure: string | undefined; let cookiesUnavailable = false;
  let stressConfigured = false;
  const privateLimit = () => Math.min(PRIVATE_EVIDENCE_BYTES, options.limits?.reportBytes ?? PRIVATE_EVIDENCE_BYTES);
  const assertMarkersComplete = () => { if (markerFailure) throw new Error(`Private evidence markers incomplete: ${markerFailure}`); };
  const addMarkers = (values: readonly string[]) => {
    assertMarkersComplete();
    for (const value of values) if (value && !sensitive.has(value)) {
      markerBytes += Buffer.byteLength(JSON.stringify(value)) + 1;
      if ((options.privateMarkers || stressConfigured) && markerBytes > privateLimit()) { markerFailure = "capacity exceeded"; sensitive.clear(); assertMarkersComplete(); }
      sensitive.add(value);
    }
  };
  addMarkers(markers);
  type Record = { execution: CaseExecutionResult; identity: EvidenceIdentity; omitBusiness?: boolean };
  const records: Record[] = [];
  // A retained row may grow when folder/module post scripts finish. Reserve its full
  // capture (including metadata), with a separate allowance for late failures.
  let regularSlots = 224, failureSlots = 32, logsOmitted = false;
  const containers: { record: ConsoleRecord; identity: EvidenceIdentity }[] = [];
  const observeContainerConsole = (record: ConsoleRecord, context: Partial<EvidenceIdentity>) => {
    if (options.mode === "none" || options.maxSamples !== undefined || !record.console.length && !record.consoleOmitted) return;
    if (containers.length >= 32) { logsOmitted = true; return; }
    containers.push({ record, identity: identityDto({ ...base, ...context }) });
  };
  const byIdentity = new Map<string, Record[]>();
  /** A host can narrow an externally supplied collector, never relax its existing limits. */
  const configureStressBudget = (input: StressMetricPlan["evidence"]): void => {
    const requested = StressMetricBudgetsSchema.shape.evidence.parse(input);
    const current = createEvidenceBudget(options.limits);
    const limits = { ...options.limits, ...Object.fromEntries((["bodyBytes", "valueBytes", "caseBytes", "reportBytes"] as const)
      .map(key => [key, Math.min(current[key], requested[key])])) };
    const reportBytes = limits.reportBytes!;
    limits.caseBytes = Math.min(limits.caseBytes!, reportBytes);
    limits.bodyBytes = Math.min(limits.bodyBytes!, limits.caseBytes);
    limits.valueBytes = Math.min(limits.valueBytes!, limits.caseBytes);
    if (requested.workflowMetadataBytes !== undefined) limits.workflowMetadataBytes = Math.min(limits.workflowMetadataBytes ?? Infinity, requested.workflowMetadataBytes, reportBytes);
    options = { ...options, maxSamples: Math.min(options.maxSamples ?? 20, requested.maxSamples), limits };
    stressConfigured = true;
    if (markerBytes > privateLimit()) markerFailure = "capacity exceeded";
    assertMarkersComplete();
  };
  const identityFor = (outcome: CaseOutcome, context: Partial<EvidenceIdentity> = {}): EvidenceIdentity => identityDto({ ...base, ...context,
    ...Object.fromEntries(["stressRunId", "vuId", "iterationId", "stageId"].filter((key) => outcome.evidence?.identity && Object.hasOwn(outcome.evidence.identity, key)).map((key) => [key, outcome.evidence!.identity[key as "stressRunId" | "vuId" | "iterationId" | "stageId"]])),
    ...Object.fromEntries(Object.entries(workflowIdentityDto(outcome)).filter(([, value]) => value !== undefined)),
    workflowId: outcome.invocationPath?.at(-1)?.workflowId ?? context.invocationPath?.at(-1)?.workflowId ?? context.workflowId ?? base.workflowId,
    locator: outcome.locator ?? context.locator ?? base.locator, rowIndex: outcome.row ?? context.rowIndex ?? base.rowIndex,
    nodeId: outcome.nodeId ?? context.nodeId ?? base.nodeId, entryId: outcome.entryId ?? context.entryId ?? base.entryId ?? outcome.nodeId ?? context.nodeId, suiteRow: outcome.suiteRow ?? context.suiteRow ?? base.suiteRow });
  const keyFor = (outcome: CaseOutcome, identity: EvidenceIdentity): string => JSON.stringify([
    identity.locator && [identity.locator.collectionId, identity.locator.folderIds, identity.locator.apiId, identity.locator.caseId, identity.locator.scope],
    outcome.apiId, outcome.caseId, outcome.scope ?? identity.locator?.scope, identity.entryId, identity.suiteRow, outcome.row, identity.rowIndex ?? 0, identity.nodeId,
    identity.invocationId, identity.parentInvocationId, identity.invocationPath, identity.nodeVisitId, identity.attempt,
    identity.stressRunId, identity.vuId, identity.iterationId, identity.stageId,
  ]);
  const boundary = (): EvidenceOutputBoundary => {
    assertMarkersComplete(); const safe = createCredentialOutputSanitizer(expandMarkers([...sensitive]));
    // Unknown Cookie boundaries cannot yield a complete marker set. Preserve protocol/identity,
    // but explicitly omit business text rather than guessing or returning unsafe partial details.
    return cookiesUnavailable ? { ...safe, businessUnavailable: true, redactIdentity: safe.redactText, redactText: (value: string) => value ? UNRELIABLE_COOKIE_TEXT : value } : safe;
  };
  const observe = (execution: CaseExecutionResult, context: Partial<EvidenceIdentity> & { isDataDriven?: boolean } = {}, omitBusiness = false): void => {
    if (unreliableResponseCookies(execution)) {
      cookiesUnavailable = true;
      if (options.privateMarkers) { markerFailure = "unavailable Set-Cookie boundaries"; sensitive.clear(); assertMarkersComplete(); }
    }
    addMarkers(executionMarkers(execution));
    if (options.maxSamples !== undefined && (execution.outcome.passed || records.length >= options.maxSamples)) return;
    // Pool keys can occur in any preview, even before a workflow resolves its output.
    // Keep failure facts without accumulating every unique key as a global redaction marker.
    // The ordinary case loop also counts from zero. Only a driver gives that
    // internal iteration a row identity that can be selected for a later run.
    const identity = identityFor(execution.outcome, context.isDataDriven === false ? { ...context, rowIndex: undefined } : context);
    if (execution.console) {
      const enabled = options.mode !== "none" && options.maxSamples === undefined && !omitBusiness && !identity.stressRunId;
      if (enabled && regularSlots > 0) regularSlots--;
      else if (enabled && !execution.outcome.passed && failureSlots > 0) failureSlots--;
      else {
        logsOmitted ||= enabled;
        execution = { ...execution, console: undefined, consoleStatus: undefined, consoleOmitted: undefined };
      }
    }
    const record = { execution, identity, omitBusiness };
    records.push(record);
    const key = keyFor(execution.outcome, record.identity); const bucket = byIdentity.get(key);
    if (bucket) bucket.push(record); else byIdentity.set(key, [record]);
  };
  function stageRun(raw: RunResult, limits: Partial<Omit<EvidenceBudget, "remaining">> = {}, sharedBudget?: EvidenceBudget) {
    const sanitizer = boundary(); const budget = sharedBudget ?? createEvidenceBudget({ ...options.limits, ...limits });
    let activeBudget = budget;
    const safe = redactRunOutput(raw, { ...sanitizer, redactText: (value) => diagnosticText(value, sanitizer, budget) }, budget, false);
    const cursors = new Map<string, number>();
    const suiteEntries = new Map(raw.suite?.entries?.map((entry) => [JSON.stringify([entry.entryId, entry.suiteRow]), entry]));
    // Legacy messages and script diagnostics consume the same report budget as evidence.
    const text = (value: string): string => diagnosticText(value, sanitizer, activeBudget);
    if (raw.trace) {
      safe.trace = { events: [], totalEvents: raw.trace.totalEvents, truncated: raw.trace.truncated };
      for (const event of raw.trace.events) {
        if (safe.trace.events.length >= 20000 || budget.remaining < 1024) { safe.trace.truncated = true; safe.evidenceOmitted = true; break; }
        const dto = traceEventDto(event, text);
        budget.remaining = Math.max(0, budget.remaining - Buffer.byteLength(JSON.stringify(dto)) - 32); safe.trace.events.push(dto);
      }
    }
    safe.projectId = base.projectId; safe.definitionRevision = base.definitionRevision;
    safe.executionIdentity = identityDto({ ...base, ...workflowIdentityDto(raw.executionIdentity ?? {}) });
    safe.kind = raw.suite ? "suite" : raw.workflowId ? "workflow" : raw.kind ?? "collection";
    if (safe.workflow) safe.workflow.entries = safe.workflow.entries.map((entry) => ({ ...entry, suiteRow: entry.suiteRow ?? base.suiteRow,
      ...(entry.skipReason === undefined ? {} : { skipReason: entry.skipReason }) }));
    const pendingLogs: { row: CaseOutcome; execution: CaseExecutionResult }[] = [];
    safe.cases = raw.cases.map((outcome) => {
      const allowance = Math.min(budget.caseBytes, budget.remaining); const rowBudget = { ...budget, remaining: allowance };
      activeBudget = rowBudget;
      const identity = identityFor(outcome); const key = keyFor(outcome, identity); const cursor = cursors.get(key) ?? 0;
      const matching = byIdentity.get(key)?.[cursor]; cursors.set(key, cursor + 1);
      const projected = redactCaseOutput({ ...outcome, apiName: "", caseName: "", error: undefined, assertions: [], evidence: undefined }, sanitizer);
      projected.apiName = text(outcome.apiName); projected.caseName = text(outcome.caseName);
      projected.entryId = identity.entryId; projected.suiteRow = identity.suiteRow; projected.nodeId = identity.nodeId;
      projected.error = outcome.error === undefined || rowBudget.remaining < 128 ? undefined : text(outcome.error);
      projected.skipReason = outcome.skipReason;
      projected.assertions = outcome.assertions.flatMap((assertion) => rowBudget.remaining < 128 ? [] : [{ pass: assertion.pass, message: options.mode === "summary" && outcome.passed ? "" : text(assertion.message),
        ...(assertion.kind === undefined ? {} : { kind: assertion.kind }), ...(assertion.code === undefined ? {} : { code: assertion.code }),
        ...(assertion.differencePath === undefined ? {} : { differencePath: text(assertion.differencePath) }), ...(assertion.schemaPath === undefined ? {} : { schemaPath: text(assertion.schemaPath) }) }]);
      projected.evidence = matching ? projectExecutionEvidence({ ...matching, mode: options.mode }, sanitizer, rowBudget)
        : { identity: identityDto({ ...identity, workflowId: suiteEntries.get(JSON.stringify([identity.entryId, identity.suiteRow]))?.workflowId ?? identity.workflowId }), state: "not-collected", scriptDiagnostics: "not-collected", bodyUnavailable: true, truncated: false };
      if (projected.assertions.length !== outcome.assertions.length) projected.evidence.truncated = true;
      budget.remaining = Math.max(0, budget.remaining - (allowance - rowBudget.remaining)); activeBudget = budget;
      if (matching?.execution.console) pendingLogs.push({ row: projected, execution: matching.execution });
      return enforceCaseBudget(projected, budget);
    });
    safe.reportingUnits = reportingUnits(safe).summary;
    if (options.limits?.workflowMetadataBytes !== undefined) {
      const metadataBytes = () => Buffer.byteLength(JSON.stringify({ workflow: safe.workflow, workflowUnits: safe.workflowUnits, trace: safe.trace }));
      while (safe.trace?.events.length && metadataBytes() > options.limits.workflowMetadataBytes) { safe.trace.events.pop(); safe.trace.truncated = true; safe.evidenceOmitted = true; }
      if (metadataBytes() > options.limits.workflowMetadataBytes) {
        const marker = boundedSafeText("[omitted metadata: budget]", { ...budget, remaining: budget.valueBytes + 128 });
        if (safe.workflow) safe.workflow.entries = safe.workflow.entries.map(entry => ({ ...entry, label: entry.label === undefined ? undefined : marker, error: entry.error === undefined ? undefined : marker }));
        // Invocation summaries can repeat a large error already elided on the node.
        if (safe.workflowUnits && metadataBytes() > options.limits.workflowMetadataBytes) {
          safe.workflowUnits = safe.workflowUnits.map(unit => unit.error === undefined ? unit : { ...unit, error: marker });
        }
        safe.evidenceOmitted = true;
      }
      if (metadataBytes() > options.limits.workflowMetadataBytes) throw new Error("Workflow metadata identity framing exceeds capacity");
    }
    // Structural framing also counts. Keep exact identities/facts if attachments exceed the ceiling.
    if (Buffer.byteLength(JSON.stringify(safe)) > budget.reportBytes) {
      safe.evidenceOmitted = true;
      const marker = boundedSafeText("[omitted diagnostics: report budget]", { ...budget, remaining: budget.valueBytes + 128 });
      for (const row of safe.cases) {
        row.evidence = { identity: row.evidence!.identity, state: "omitted", truncated: true, bodyUnavailable: true, scriptDiagnostics: "not-collected" };
        row.apiName = row.caseName = marker; row.error = row.error === undefined ? undefined : marker; row.assertions = [];
        enforceCaseBudget(row, budget);
      }
      safe.warnings = [marker];
      if (safe.trace) safe.trace = { ...safe.trace, events: [], truncated: true };
    }
    // Logs may only consume space left after failures, assertion text and framing.
    const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
    const appendLogs = (capacity: number) => {
      let free = Math.min(capacity, budget.remaining, budget.reportBytes - bytes(safe)) - 64;
      if (logsOmitted) safe.evidenceOmitted = true;
      for (const { record, identity } of containers) {
        const header: SafeExecutionEvidence = { identity, state: "not-collected", scriptDiagnostics: "not-collected", truncated: false };
        const room = Math.min(free, budget.caseBytes) - bytes(header) - 128;
        if (room < 128) { safe.evidenceOmitted = true; continue; }
        const item = { ...header, ...projectConsole(record, sanitizer, budget.valueBytes, room) };
        (safe.containerEvidence ??= []).push(item);
        free -= bytes(item) + 1;
        if (item.consoleOmitted) safe.evidenceOmitted = true;
      }
      for (const { row, execution } of pendingLogs.sort((a, b) => Number(a.row.passed) - Number(b.row.passed))) {
        const room = Math.min(free, budget.caseBytes - bytes(row)) - 128;
        if (room < 0) { safe.evidenceOmitted = true; continue; }
        const log = projectConsole({ console: execution.console!, consoleStatus: execution.consoleStatus, consoleOmitted: execution.consoleOmitted }, sanitizer, budget.valueBytes, room);
        Object.assign(row.evidence!, log);
        free -= bytes(log);
        if (log.consoleOmitted) safe.evidenceOmitted = true;
      }
      budget.remaining = Math.max(0, free);
    };
    if (bytes(safe) > budget.reportBytes) throw new Error("Evidence report identity framing exceeds capacity");
    return { report: safe, appendLogs, budget };
  }
  function projectRun(raw: RunResult, limits: Partial<Omit<EvidenceBudget, "remaining">> = {}, sharedBudget?: EvidenceBudget): RunResult {
    const { report, appendLogs, budget } = stageRun(raw, limits, sharedBudget);
    appendLogs(budget.reportBytes);
    return report;
  }
  /** Capacity failure keeps real aggregates and primary failure facts; attachments may be omitted. */
  function projectRunFailure(raw: RunResult): RunResult {
    const failure = { ...raw, reportFailure: true, evidenceOmitted: true, reportingUnits: { ...reportingUnits(raw).summary } };
    try { return projectRun(failure); } catch { /* reduce aliases/attachments, never raise selected ceilings */ }
    const firstCase = raw.cases.find(row => !row.passed && !row.skipped);
    const firstNode = raw.workflow?.entries.find(entry => entry.status === "failed");
    const firstEntry = raw.suite?.entries?.find(entry => entry.status === "failed" || entry.status === "aborted");
    const primary = firstNode?.error ?? firstCase?.error ?? firstEntry?.error;
    const classification = firstNode?.failureKind ?? firstCase?.failureKind;
    const warnings = [...(raw.warnings ?? []), ...(primary ? [`${classification ? `${classification}: ` : ""}${primary}`] : [])];
    const compact: RunResult = { ...failure, cases: [], workflowDetail: undefined, trace: undefined, workflowUnits: undefined, warnings,
      workflow: raw.workflow && { ...raw.workflow, entries: firstNode ? [{ ...firstNode, label: undefined }] : [] },
      suite: raw.suite && { ...raw.suite, entries: firstEntry ? [{ ...firstEntry }] : [] } };
    try { return projectRun(compact); } catch { /* minimal framing may only fit aggregates plus bounded primary diagnostics */ }
    return projectRun({ ...compact, workflow: compact.workflow && { ...compact.workflow, entries: [] }, suite: compact.suite && { ...compact.suite, entries: [] } });
  }
  function projectWorkflow(raw: WorkflowRunResult): WorkflowRunResult {
    const privateValues = workflowMarkers.get(raw);
    if (privateValues) addMarkers([...privateValues]);
    const configured = options.limits !== undefined;
    const shared = createEvidenceBudget(options.limits);
    const { report, appendLogs } = configured ? stageRun(workflowToRunResult(raw), {}, shared) : stageRun(workflowToRunResult(raw), { caseBytes: 128 * 1024, reportBytes: 4 * 1024 * 1024 });
    // Node metadata and its aliases share the other half of the same 16 MiB ceiling.
    const metadataLimit = options.limits?.workflowMetadataBytes ?? 4 * 1024 * 1024;
    const framing = configured ? Buffer.byteLength(JSON.stringify(redactWorkflowOutput(raw, { redactText: () => "", redactValue: value => value }, shared, false))) : 0;
    if (configured && framing > metadataLimit) throw new Error("Workflow metadata identity framing exceeds capacity");
    const metadataBudget = configured ? { ...shared, remaining: Math.min(shared.remaining, metadataLimit - framing) } : createEvidenceBudget({ reportBytes: 4 * 1024 * 1024 });
    const sanitizer = boundary();
    const safe = redactWorkflowOutput(raw, { ...sanitizer, redactText: (value) => diagnosticText(value, sanitizer, metadataBudget) }, metadataBudget, false);
    if (!configured) safe.warnings = report.warnings ?? [];
    safe.report = report;
    const rows = new Map<string, CaseOutcome[]>();
    const key = (item: { nodeId?: string; nodeVisitId?: string; invocationId?: string }) => JSON.stringify([item.invocationId, item.nodeVisitId, item.nodeId]);
    for (const item of report.cases) { const group = rows.get(key(item)); if (group) group.push(item); else rows.set(key(item), [item]); }
    const attach = (flow: WorkflowRunResult) => {
      for (const node of flow.nodeResults) {
        node.outcomes = rows.get(key(node)) ?? []; node.outcome = undefined;
        node.childInvocations?.forEach(attach); node.policyInvocations?.forEach((child) => attach(child.result));
      }
    };
    if (configured && Buffer.byteLength(JSON.stringify({ ...safe, report: undefined })) > metadataLimit) throw new Error("Workflow metadata exceeds capacity");
    attach(safe); safe.trace = report.trace;
    if (configured && safe.trace) {
      const metadata = (flow: WorkflowRunResult): unknown => ({ ...flow, report: undefined, nodeResults: flow.nodeResults.map(node => ({ ...node, outcome: undefined, outcomes: undefined, childInvocations: node.childInvocations?.map(metadata), policyInvocations: node.policyInvocations?.map(child => ({ role: child.role, result: metadata(child.result) })) })) });
      const metadataBytes = () => Buffer.byteLength(JSON.stringify(metadata(safe)));
      while (safe.trace.events.length && metadataBytes() > metadataLimit) { safe.trace.events.pop(); safe.trace.truncated = true; report.evidenceOmitted = true; }
      if (metadataBytes() > metadataLimit) { safe.trace = undefined; report.trace = undefined; report.evidenceOmitted = true; }
    }
    let copies = 2;
    if (Buffer.byteLength(JSON.stringify(safe)) > shared.reportBytes) {
      // The report is canonical. Drop duplicate row aliases before abandoning real facts.
      const omitAliases = (flow: WorkflowRunResult) => { for (const node of flow.nodeResults) { node.outcomes = undefined; node.outcome = undefined; node.childInvocations?.forEach(omitAliases); node.policyInvocations?.forEach(child => omitAliases(child.result)); } };
      omitAliases(safe); report.evidenceOmitted = true; copies = 1;
    }
    // The report and node.outcomes serialize the same attachments.
    appendLogs(Math.floor((shared.reportBytes - Buffer.byteLength(JSON.stringify(safe))) / copies));
    if (Buffer.byteLength(JSON.stringify(safe)) > shared.reportBytes) throw new Error("Workflow evidence report exceeds capacity");
    return safe;
  }
  function projectStressReport<T extends StressReport | StressReportV2>(raw: T, retainedEvidence = false): T {
    const budget = createEvidenceBudget(options.limits); const sanitizer = boundary();
    const selected = stressConfigured ? records.filter(record => !record.execution.outcome.passed).slice(0, options.maxSamples) : records;
    const retained = raw.failureEvidence?.slice(0, options.maxSamples);
    const failureEvidence = retainedEvidence ? stressConfigured ? retained?.map(sample => boundRetainedStressEvidence(sample, budget)) : retained
      : selected.map((record) => {
        const sample = projectExecutionEvidence({ ...record, mode: "all" }, sanitizer, budget);
        return stressConfigured ? boundRetainedStressEvidence(sample, { ...budget, remaining: budget.caseBytes }) : sample;
      });
    if (retainedEvidence && !stressConfigured) budget.remaining = Math.max(0, budget.remaining - Buffer.byteLength(JSON.stringify(failureEvidence ?? [])));
    return redactStressOutput({ ...raw, failureEvidence }, sanitizer, budget, true);
  }
  return { observe, observeContainerConsole, addMarkers, configureStressBudget, projectRun, projectRunFailure, projectWorkflow, projectStressReport, boundary,
    markers: () => { assertMarkersComplete(); if (cookiesUnavailable) throw new Error("Evidence marker set unavailable: Set-Cookie boundaries unavailable"); return [...sensitive]; },
    projectSamples: () => { const budget = createEvidenceBudget(options.limits); const safe = boundary();
      return (stressConfigured ? records.filter(record => !record.execution.outcome.passed).slice(0, options.maxSamples) : records).map((record) => {
        const sample = projectExecutionEvidence({ ...record, mode: "all" }, safe, budget);
        return stressConfigured ? boundRetainedStressEvidence(sample, { ...budget, remaining: budget.caseBytes }) : sample;
      }); } };
}

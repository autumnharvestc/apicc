import { isCredentialFieldName } from "../import/schemaMapping.js";
import { stableJson } from "../assert/schemaValue.js";
import type { ProjectSnapshot } from "../assets/snapshot.js";
import type { ProjectAssetContextReadView } from "../assets/context.js";
import type { CaseExecutionLocator } from "../runner/caseExecutor.js";
import type { RunResult } from "../report/types.js";
import type { DebugResult } from "../debug/model.js";
import type { AiChatMessage } from "./types.js";
import { ApiContractSchema, type ApiContract, type ApiAsset } from "../contract/model.js";
import type { DeepReadonly } from "../assets/context.js";
import { contractAiView, safeAiValue, redactAiText, assertionAiView } from "./contractView.js";
import { AiCaseWireOutputSchema, AiAssertionWireOutputSchema } from "./types.js";
import { z } from "zod";
import { buildAiBusinessMessages } from "./prompt.js";
import type { ReadableStressReport } from "../stress/reportV2.js";
import type { StressComparison } from "../stress/compare.js";
import { AiAnalysisOutputSchema, projectAiReport } from "./analysis.js";
import { projectAssertionContext, type AiAssertionContext } from "./assertions.js";

interface AiSourceIdentity {
  bindingId: string;
  projectId: string;
  definitionRevision: string;
  editRevision: number;
}
/** Host-created stable opaque identities, never access tokens or API keys. */
export type AiSourceBinding = AiSourceIdentity & (
  | { kind: "local"; rootIdentity: string }
  | { kind: "online"; serverIdentity: string; memberIdentity: string; workspaceId: string; groupId: string; serverProjectId: string; projectVersion: string }
);

interface AiContextBase {
  snapshot: ProjectSnapshot;
  context: ProjectAssetContextReadView;
  source: AiSourceBinding;
  bodySelection: readonly string[];
  excludeFields?: readonly string[];
  maxContextBytes?: number;
  currentDraft?: { locator: AiApiLocator; contract: ApiContract; documentation?: string; editRevision: number;
    assertionCase?: Pick<import("../contract/model.js").ApiTestCase, "id"|"scope"|"name"|"parameters"|"assertions">;
    requestCase?: { caseId: string; scope: string; override: boolean } };
}

export interface AiApiLocator {
  collectionId: string; folderIds: readonly string[]; apiId: string;
  caseId?: string; scope?: string;
}
export type AiReadableReport = RunResult | ReadableStressReport | DebugResult;

export type AiBusinessRequest = { instruction?: string; limit?: number; candidateCount?: number } & (
  | { purpose: "case-suggestion"; target: AiApiLocator }
  | { purpose: "assertion-suggestion"; target: CaseExecutionLocator; basis: { kind: "contract" } | { kind: "observation"; reportId: string; report: RunResult; caseIndex: number } }
  | { purpose: "report-analysis"; reportId: string; report: AiReadableReport; evidenceSelection?: readonly string[]; comparison?: { baselineReportId: string; baseline: ReadableStressReport; judgment: StressComparison } }
);
export type AiContextInput = AiContextBase & AiBusinessRequest;

interface AiEvidenceItem<Purpose extends AiContextInput["purpose"]> {
  purpose: Purpose;
  id: string;
  kind: string;
  location: string;
  state: "collected" | "not-collected" | "omitted" | "legacy";
  value: unknown;
  truncated?: boolean;
}
export type AiEvidence = AiEvidenceItem<"case-suggestion"> | AiEvidenceItem<"assertion-suggestion"> | AiEvidenceItem<"report-analysis">;

/** Selectable safe fields only; values and body text stay in the captured source. */
export interface AiSafeChoice { id: string; kind: string; location: string; state: AiEvidence["state"]; truncated?: boolean; visitRecovered?: true }
export interface AiBodyChoice { location: string; kind: "request" | "response" | "contract-request"; available: true }
export interface AiContextChoices { source: AiSourceSummary; evidence: readonly AiSafeChoice[]; bodies: readonly AiBodyChoice[] }
export function inspectAiContextChoices(input: AiContextInput): AiContextChoices {
  const projected = projectAiContext(input);
  return { source: projected.source, evidence: projected.evidence.map(({ id, kind, location, state, truncated, value }) => ({
    id, kind, location, state, ...(truncated === undefined ? {} : { truncated }),
    ...(kind === "case-outcome" && (value as { visitRecovered?: unknown } | null)?.visitRecovered === true
      ? { visitRecovered: true as const } : {}),
  })), bodies: projected.bodyChoices };
}

export interface AiContextPreview {
  resource?: { project: string; api?: string };
  excludeFields?: readonly string[];
  purpose: AiContextInput["purpose"];
  messages: readonly AiChatMessage[];
  caseParameterNames?: readonly string[];
  outputSchema: unknown;
  bytes: number;
  evidence: readonly AiEvidence[];
  source: AiSourceSummary;
  included: readonly string[];
  omitted: readonly { item: string; reason: string }[];
  redaction: { strategy: "heuristic"; limitations: readonly string[] };
  assertionContext?: AiAssertionContext;
  limit?: number;
  evidenceSelection?: { selected: number; total: number; omitted: number };
}

export interface AiSourceSummary {
  bindingId: string;
  kind: AiSourceBinding["kind"];
  projectId: string;
  definitionRevision: string;
  editRevision: number;
  unsaved: boolean;
  editor?: "api" | "case";
  target?: AiApiLocator;
  projectVersion?: string;
  observation?: { reportId: string; caseIndex: number; definitionRevision: string | null };
  report?: { reportId: string; definitionRevision: string | null; formatVersion: number | null; startedAt: string | number; finishedAt: string | number; summary: unknown };
  comparison?: { baseline: NonNullable<AiSourceSummary["report"]>; candidate: NonNullable<AiSourceSummary["report"]> };
}

/** Host-side comparison of captured identities; no filesystem or account lookup. */
export function sameAiSourceBinding(left: AiSourceBinding, right: AiSourceBinding): boolean {
  const fields = ["kind", "bindingId", "projectId", "definitionRevision", "editRevision", "rootIdentity", "serverIdentity", "memberIdentity", "workspaceId", "groupId", "serverProjectId", "projectVersion"] as const;
  return fields.every(field => (left as unknown as Record<string, unknown>)[field] === (right as unknown as Record<string, unknown>)[field]);
}

function sameLocator(left: AiApiLocator, right: AiApiLocator): boolean {
  return left.collectionId === right.collectionId && left.apiId === right.apiId && left.caseId === right.caseId && left.scope === right.scope
    && Array.isArray(left.folderIds) && left.folderIds.length === right.folderIds.length && left.folderIds.every((id, index) => id === right.folderIds[index]);
}

function currentAsset(input: AiContextInput, target: AiApiLocator): DeepReadonly<ApiAsset> {
  const collection = input.snapshot.project.collections.find(item => item.id === target.collectionId);
  let container: DeepReadonly<{ folders: import("../contract/workspace.js").ContractFolder[]; apis: ApiAsset[] }> | undefined = collection;
  for (const id of target.folderIds) container = container?.folders.find(item => item.id === id);
  const asset = container?.apis.find(item => item.contract.id === target.apiId);
  const draft = input.currentDraft?.assertionCase;
  const requestCase = input.currentDraft?.requestCase;
  if (draft && (input.purpose!=="assertion-suggestion" || input.basis.kind!=="contract" ||
      requestCase && (requestCase.caseId!==draft.id || requestCase.scope!==draft.scope) ||
      draft.id!==target.caseId || draft.scope!==target.scope)) throw new Error("draft-invalid");
  // Contract suggestions can target a new local draft. An observation, however,
  // must still have a persisted target AND the exact recorded locator.
  if (!asset || (!draft && (target.caseId !== undefined || target.scope !== undefined) && !asset.cases.some(item => item.id === target.caseId && item.scope === target.scope))) throw new Error("target-not-found");
  return asset;
}

/** UTF-8 bound without splitting a code point. */
export function boundedAiText(value: string, bytes = 4096): { text: string; truncated: boolean } {
  const encoded = new TextEncoder().encode(value);
  if (encoded.byteLength <= bytes) return { text: value, truncated: false };
  let end = bytes;
  while ((encoded[end]! & 0xc0) === 0x80) end--;
  return { text: new TextDecoder().decode(encoded.subarray(0, end)), truncated: true };
}

export const aiOutboundFields = ["path", "query", "headers", "cookies", "examples", "documentation", "cases", "instruction"] as const;

function excludeExamples(value: unknown) {
  if (!value || typeof value !== "object") return;
  if ("examples" in value && Array.isArray(value.examples)) delete (value as { examples?: unknown }).examples;
  for (const child of Object.values(value)) excludeExamples(child);
}

/** Operates only on fresh, projected data. Contract evidence shares the same safe view. */
// A recorded, typed header may identify the field, never its secret value.
// Drop credentials from editable inputs completely, including inherited IDs.
function publicFields(value: unknown, recordedHeaders = false) {
  if (recordedHeaders && Array.isArray(value) && value.every(Array.isArray)) {
    return value.filter(([name]) => typeof name === "string" && !/^(?:set-cookie|cookie|authorization|proxy-authorization)$/i.test(name))
      .map(([name, text]) => [name, isCredentialFieldName(name) ? "[REDACTED]" : text]);
  }
  if (Array.isArray(value)) return value.filter(field => {
    const name = Array.isArray(field) ? field[0] : field?.name;
    return typeof name === "string" && !isCredentialFieldName(name);
  });
  if (value && typeof value === "object") return Object.fromEntries(
    Object.entries(value).filter(([name]) => !isCredentialFieldName(name)));
  return value;
}

function publicUrl(value: string) {
  const start = value.indexOf("?");
  if (start < 0) return value;
  const query = value.slice(start + 1).split("#")[0]!.split("&").filter(pair => {
    try { return !isCredentialFieldName(decodeURIComponent(pair.split("=")[0]!.replace(/\+/g," "))); }
    catch { return false; }
  }).join("&");
  return value.slice(0, start) + (query ? "?" + query : "");
}

function filterRequest(request: Record<string, unknown>, excluded: Set<string>) {
  if (excluded.has("path")) {
    delete request.baseUrl; delete request.path; delete request.pathParams; delete request.url;
  }
  if (excluded.has("query")) delete request.query;
  for (const key of ["path", "baseUrl", "url"]) {
    const text = request[key];
    if (typeof text === "string") request[key] = excluded.has("query") ? text.split("?")[0] : publicUrl(text);
  }
  if (excluded.has("headers")) delete request.headers;
  delete request.auth;
  delete request.cookies;
  for (const key of ["headers", "query", "pathParams"]) {
    if (key in request) request[key] = publicFields(request[key], key === "headers");
  }
}

function projectAiContext(input: AiContextInput) {
  const excluded = new Set(input.excludeFields);
  for (const field of excluded) if (!aiOutboundFields.some(name => name === field)) throw new Error("field-selection-unavailable");
  const resource: NonNullable<AiContextPreview["resource"]> = { project: redactAiText(input.snapshot.project.name) };
  if (input.source.projectId !== input.snapshot.project.id || input.source.definitionRevision !== input.snapshot.definitionRevision) throw new Error("source-binding-mismatch");
  if (input.context !== input.snapshot.context) throw new Error("snapshot-context-mismatch");
  if (input.limit !== undefined && (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 50)) throw new Error("limit 须为 1–50 的整数");
  if (input.candidateCount !== undefined && (!Number.isInteger(input.candidateCount) || input.candidateCount < 1 || input.candidateCount > 50)) throw new Error("candidate-count-invalid");
  const candidateCount = input.candidateCount ?? (input.purpose === "assertion-suggestion" ? 10 : 5);
  const limit = input.purpose === "report-analysis" ? undefined : Math.min(input.limit ?? candidateCount, input.candidateCount ?? 50);
  const evidence: AiEvidence[] = [];
  const bodyChoices: AiBodyChoice[] = [];
  const included: string[] = [];
  const omitted = [{ item: "scripts", reason: "default-omitted" }, { item: "dataset-rows", reason: "default-omitted" }, { item: "secrets-attachments-absolute-paths", reason: "not-authorized" }];
  if (limit !== undefined && input.limit !== undefined && limit < input.limit) omitted.push({ item: "candidate-limit", reason: "candidate-count-budget" });
  let evidenceSelection: AiContextPreview["evidenceSelection"];
  let view: unknown;
  let assertionContext: AiAssertionContext | undefined;
  const observedBodySelections = new Set<string>();
  let source: AiContextPreview["source"] = {
    bindingId: input.source.bindingId, kind: input.source.kind, projectId: input.source.projectId,
    definitionRevision: input.source.definitionRevision, editRevision: input.source.editRevision, unsaved: false,
    ...(input.source.kind === "online" ? { projectVersion: input.source.projectVersion } : {}),
  };
  if (input.purpose !== "report-analysis") {
    const selected = currentAsset(input, input.target);
    let asset = selected;
    let context = input.context;
    if (input.currentDraft) {
      const draft = input.currentDraft;
      const parsed = ApiContractSchema.safeParse(draft.contract);
      if (!sameLocator(draft.locator, input.target) || draft.editRevision !== input.source.editRevision || !parsed.success || parsed.data.id !== selected.contract.id) throw new Error("draft-invalid");
      asset = { ...selected, contract: parsed.data, documentation: draft.documentation ?? selected.documentation };
      context = { ...context, getContract: id => id === selected.contract.id ? parsed.data : input.context.getContract(id) };
      // Presence of a version-checked editor copy says where the input came from.
      // Compare its effective contents with the matching saved definition separately.
      const identity = draft.requestCase;
      const override = identity && selected.cases.find(item => item.id === identity.caseId && item.scope === identity.scope)?.requestOverride;
      const saved = override ? { ...selected.contract, request: override } : selected.contract;
      const prior = selected.cases.find(item => item.id===draft.assertionCase?.id && item.scope===draft.assertionCase.scope);
      const caseEdited = draft.assertionCase && (!prior || stableJson(draft.assertionCase) !== stableJson({
        id:prior.id, scope:prior.scope, name:prior.name, parameters:prior.parameters, assertions:prior.assertions,
      }));
      const unsaved = !!caseEdited || !!identity?.override !== !!override || asset.documentation !== selected.documentation
        || stableJson(parsed.data) !== stableJson(ApiContractSchema.parse(saved));
      source = { ...source, editor: identity?.override ? "case" : "api", unsaved };
    }
    source.target = structuredClone(input.target);
    resource.api = redactAiText(asset.contract.metadata.name);
    const contract = contractAiView(asset, context, { includeBodies: false });
    const visibleIds = (request: Record<string, unknown>) => ["pathParams", "query", "headers", "cookies"]
      .flatMap(key => Array.isArray(request[key]) ? request[key].map(p => String(p.id)) : []);
    const privateIds = new Set(visibleIds(contract.request));
    filterRequest(contract.request, excluded);
    for (const id of visibleIds(contract.request)) privateIds.delete(id);
    // A draft may have removed or renamed the credential that used to own an
    // opaque parameter ID. Do not revive its old value from a case override.
    if (input.currentDraft) {
      const saved = contractAiView(selected, input.context, { includeBodies:false }).request;
      const active = new Set(visibleIds(contract.request)), original = visibleIds(saved);
      filterRequest(saved, excluded);
      const safe = new Set(visibleIds(saved));
      for (const id of original) if (!active.has(id) || !safe.has(id)) privateIds.add(id);
    }
    for (const response of contract.responses) {
      const row = response as Record<string, unknown>;
      const definition = (row.definition ?? row) as Record<string, unknown>;
      if (excluded.has("headers")) delete definition.headers;
      else if ("headers" in definition) definition.headers = publicFields(definition.headers);
    }
    if (excluded.has("examples")) excludeExamples(contract);
    if (excluded.has("documentation")) delete contract.description;
    assertionContext = projectAssertionContext(contract, input.purpose === "assertion-suggestion" ? input.basis.kind : "contract");
    if (input.purpose === "case-suggestion" || input.basis.kind === "contract") evidence.push({ purpose: input.purpose, id: `contract:${asset.contract.id}`, kind: "contract", location: "contract", state: "collected", value: contract });
    if (input.purpose === "assertion-suggestion" && input.basis.kind === "observation") {
        const basis = input.basis;
        const row = basis.report.cases[basis.caseIndex];
        if (!row || row.apiId !== input.target.apiId || row.caseId !== input.target.caseId) throw new Error("evidence-target-mismatch");
        const identityLocator = row.evidence?.identity.locator;
        if (!row.locator && !identityLocator) throw new Error("evidence-locator-unavailable");
        if ([row.locator, identityLocator].some(locator => locator && !sameLocator(locator, input.target))) throw new Error("evidence-target-mismatch");
        if (row.evidence?.state !== "collected" || !row.evidence.response) throw new Error("evidence-unavailable");
        const reportSelections = input.bodySelection.filter(selection => selection !== "contract:request-body");
        if (reportSelections.some(selection => !selection.startsWith(`cases[${basis.caseIndex}].evidence.`))) throw new Error("body-selection-unavailable");
        const projected = projectAiReport({ ...input, purpose: "report-analysis", bodySelection: reportSelections, report: basis.report, reportId: basis.reportId });
        bodyChoices.push(...projected.availableBodies.filter(location => location.startsWith(`cases[${basis.caseIndex}].evidence.`)).map(location => ({ location, kind: location.endsWith('.request.body') ? 'request' as const : 'response' as const, available: true as const })));
        reportSelections.forEach(selection => observedBodySelections.add(selection));
        source.observation = { reportId: basis.reportId, caseIndex: basis.caseIndex, definitionRevision: basis.report.definitionRevision ?? null };
        evidence.push(...projected.evidence.filter(item => item.location.startsWith(`cases[${basis.caseIndex}]`)).map(item => ({ ...item, purpose: "assertion-suggestion" as const })));
        included.push(...projected.included); omitted.push(...projected.omitted);
    }
    const bodies: Record<string, unknown> = {};
    if (!(asset.contract.request.protocol === "http" && ["none", "binary"].includes(asset.contract.request.body.kind))
      && !(asset.contract.request.protocol === "websocket" && asset.contract.request.message === undefined)) bodyChoices.push({ location: 'contract:request-body', kind: 'contract-request', available: true });
    for (const selection of input.bodySelection) {
      if (observedBodySelections.has(selection)) continue;
      if (selection !== "contract:request-body") throw new Error("body-selection-unavailable");
      if ((asset.contract.request.protocol === "http" && ["none", "binary"].includes(asset.contract.request.body.kind))
        || (asset.contract.request.protocol === "websocket" && asset.contract.request.message === undefined)) throw new Error("body-selection-unavailable");
      const request = contractAiView(asset, context).request;
      const content = request.body ?? request.envelope ?? request.message;
      if (excluded.has("examples")) excludeExamples(content);
      const bounded = boundedAiText(JSON.stringify(content));
      bodies[selection] = bounded;
      included.push(selection);
      if (bounded.truncated) omitted.push({ item: selection, reason: "truncated" });
    }
    if (!input.bodySelection.includes("contract:request-body")) omitted.push({ item: "contract:request-body", reason: "default-omitted" });
    included.push("contract", "related-models-and-components");
    if (!excluded.has("cases")) included.push("existing-case-names");
    const current = input.currentDraft?.assertionCase ?? asset.cases.find(item => item.id === input.target.caseId && item.scope === input.target.scope);
    view = { contract, ...(excluded.has("documentation") ? {} : { documentation: safeAiValue(asset.documentation) }),
      ...(excluded.has("cases") ? {} : { existingCases: safeAiValue(asset.cases.map(({ name, scope }) => ({ name, scope }))) }),
      ...(current && !excluded.has("cases") ? { currentCase: safeAiValue({
        name: current.name, scope: current.scope,
        parameters: Object.fromEntries(Object.entries(current.parameters).filter(([id]) =>
          !privateIds.has(id) && !isCredentialFieldName(id))),
        assertions: current.assertions.filter(assertion =>
          (assertion.target !== "cookie" || !excluded.has("cookies")) &&
          (assertion.target !== "header" || (!excluded.has("headers") && !!assertion.headerName &&
            !(excluded.has("cookies") && /^(?:set-)?cookie$/i.test(assertion.headerName)))))
          .map(assertion => assertion.target === "cookie" && assertion.expected !== undefined
            ? assertionAiView({...assertion,expected:"[REDACTED]"}) : assertionAiView(assertion)),
      }) } : {}), bodies };
  }
  if (input.purpose === "report-analysis") {
    const projected = projectAiReport(input);
    bodyChoices.push(...projected.availableBodies.map(location => ({ location, kind: location.endsWith('.request.body') ? 'request' as const : 'response' as const, available: true as const })));
    evidence.push(...projected.evidence); included.push(...projected.included); omitted.push(...projected.omitted);
    source.report = projected.source;
    if (projected.comparisonSource) source.comparison = projected.comparisonSource;
    const total = evidence.length;
    if (input.evidenceSelection !== undefined) {
      const selectedIds = new Set(input.evidenceSelection);
      if ([...selectedIds].some(id => !evidence.some(item => item.id === id))) throw new Error("evidence-selection-unavailable");
      for (let index = evidence.length - 1; index >= 0; index--) if (!selectedIds.has(evidence[index]!.id)) {
        omitted.push({ item: evidence[index]!.id, reason: "not-selected" }); evidence.splice(index, 1);
      }
    }
    evidenceSelection = { selected: evidence.length, total, omitted: total - evidence.length };
    for (let index = included.length - 1; index >= 0; index--) if (projected.availableBodies.includes(included[index]!) && !evidence.some(item => item.kind === 'body' && item.location === included[index])) included.splice(index, 1);
  }
  for (const item of evidence) {
    if (item.kind === "request" && item.value && typeof item.value === "object")
      filterRequest(item.value as Record<string, unknown>, excluded);
    if (item.kind === "response-headers") {
      if (excluded.has("headers")) { item.value = []; item.state = "omitted"; }
      else item.value = publicFields(item.value, true);
    }
  }
  return { evidence, included, omitted, source, view, assertionContext, limit, evidenceSelection, bodyChoices, resource };
}

// Only reference slots visible in the approved request projection. Never derive
// candidates from examples, docs, schema property names, auth, or destination hosts.
function visibleParameters(view: unknown): string[] {
  const { contract, bodies } = view as {contract:{request:Record<string,unknown>};bodies:Record<string,{text:string}>};
  const names = new Set<string>();
  function scan(value:unknown) {
    if (typeof value !== "string")return;
    for(const [,name] of value.matchAll(/\{\{\s*([A-Za-z_][A-Za-z0-9_-]{0,63})\s*\}\}/g)) {
      if (name && !/(?:secret|password|credential|passwd|token|cookie|auth|key|session|signature|private|bearer|__proto__|prototype|constructor)/i.test(name))names.add(name);
    }
  }
  function scanFields(fields:unknown) {
    if(Array.isArray(fields)) for(const field of fields)if(field?.enabled!==false)scan(field?.value);
  }
  for (const section of ["query","pathParams","headers"])scanFields(contract.request[section]);
  scan(contract.request.path);
  const body=bodies["contract:request-body"];
  if(body) {
    try {
      const data=JSON.parse(body.text);
      if(typeof data==="string")scan(data);
      else {
        scan(data?.content); scan(data?.query); scan(data?.variables);
        scanFields(data?.entries); scanFields(data?.fields);
      }
    } catch { /* Incomplete previews do not authorize derived inputs. */ }
  }
  return [...names].sort();
}

export function prepareAiContext(input: AiContextInput): AiContextPreview {
  const maxBytes = input.maxContextBytes ?? 131072;
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) throw new Error("context-budget-invalid");
  const { evidence, included, omitted, source, view, assertionContext, limit, evidenceSelection, resource } = projectAiContext(input);
  const outputSchema = z.toJSONSchema(input.purpose === "case-suggestion" ? AiCaseWireOutputSchema.extend({ cases: AiCaseWireOutputSchema.shape.cases.max(limit!) }) : input.purpose === "assertion-suggestion" ? AiAssertionWireOutputSchema.extend({ assertions: AiAssertionWireOutputSchema.shape.assertions.max(limit!) }) : AiAnalysisOutputSchema);
  const parameterPolicy = input.purpose === "case-suggestion" ? {caseParameterNames: visibleParameters(view)} : {};
  const messages = buildAiBusinessMessages(input.purpose, { purpose: input.purpose, ...parameterPolicy, ...(input.purpose==="assertion-suggestion"?{basis:input.basis.kind}:{}), view, evidence, evidenceSelection, operators: assertionContext?.operators, instruction: input.excludeFields?.includes("instruction") ? undefined : safeAiValue(input.instruction), limit });
  const system = messages.filter(message => message.role === "system").map(message => message.content).join("\n");
  const bytes = new TextEncoder().encode(JSON.stringify({ messages, outputSchema, instruction: system })).byteLength;
  if (bytes > maxBytes) throw new Error("context-budget");
  const preview = { purpose: input.purpose, ...parameterPolicy, resource, excludeFields: [...(input.excludeFields ?? [])], messages, outputSchema, bytes, evidence, source, included, omitted, ...(limit === undefined ? {} : { limit }), ...(evidenceSelection ? { evidenceSelection } : {}), ...(assertionContext ? { assertionContext } : {}), redaction: { strategy: "heuristic" as const, limitations: ["启发式脱敏不能保证发现所有用户自定义秘密。"] } };
  const freeze = (value: unknown): void => { if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); } };
  freeze(preview);
  return preview;
}

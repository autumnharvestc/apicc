import { supportsModelDiscovery } from "../../shared/ai/discovery.js";
import { discoverModels } from "./discovery.js";
import type { AiDiscoverInput, AiProbeInput } from "../../shared/ai/contract.js";
import type { DesktopAiPersonal } from "./personal.js";
import { aiCredentialAudience } from "@apitern/core/ai/config";
import type { AiPolicyPlan } from "@apitern/execution/client";
import type { DesktopAiSources } from "./sources.js";
import type { AiPrepareInput, AiStartInput, AiBusinessResultDto, AiContextPreviewDto, AiChoicesInput, AiChoicesDto, AiChoicesPageInput, AiChoicesPageDto } from "../../shared/ai/contract.js";
import { AiPrepareSchema, AiStartSchema } from "../../shared/ai/contract.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { createAiInvocationHost, resolveAiInvocation, prepareAiContext, inspectAiContextChoices, runAiAssistance, createCredentialOutputSanitizer, type AiContextChoices, type AiContextPreview, type AiResolvedInvocation, type AiResolvedCredentials, type AiBusinessResult } from "@apitern/core";
import { AiApplicationProtectionSchema } from "@apitern/core/schema";
import { AiConfigurationError } from "@apitern/core/ai/config";
import type { CapturedAiSource } from "./sources.js";
import { preparePlan, runPlan } from "./plan.js";
import type { AiPlanResult } from "../../shared/ai/plan.js";

type PersonalSettings = { revision: number; generation: number; connection: AiResolvedInvocation["connection"] };
import { prepareGeneration, runGeneration } from "./generation.js";
type PreviewRecord = { planning?: boolean; generation?: ReturnType<typeof prepareGeneration>["info"]; id: string; selection: AiPrepareInput["selection"]; context: CapturedAiSource; preview: AiContextPreview; resolved: AiResolvedInvocation; settings: PersonalSettings; policy?: AiPolicyPlan };
type ChoicesRecord = { id: string; input: AiPrepareInput; context: CapturedAiSource; resolved: AiResolvedInvocation; settings: PersonalSettings; metadata: AiContextChoices; totals: { evidence: number; bodies: number }; cursors: Partial<Record<'evidence' | 'bodies', { token: string; offset: number; limit: number }>> };
type OwnerState = { closed: boolean; preparing?: AbortController; preview?: PreviewRecord; choices?: ChoicesRecord; operations: Map<string, AbortController> };
type Credentials = { value: AiResolvedCredentials; settings: PersonalSettings; record?: PreviewRecord; invalidated?: boolean };
// Electron drops custom Error properties. Send only the stable configuration code
// on every route (choices, direct plans and probes), never a field or a raw value.
function resolveDesktopInvocation(input: Parameters<typeof resolveAiInvocation>[0]) {
  try { return resolveAiInvocation(input); }
  catch (error) {
    if (error instanceof AiConfigurationError) throw Object.assign(new Error(error.code), { code: error.code });
    throw error;
  }
}
/** Observe late readonly completion/failure, but never hold a cancelled caller open. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const detach = () => signal.removeEventListener("abort", abort);
    const abort = () => { detach(); reject(signal.reason); };
    signal.addEventListener("abort", abort, { once: true }); if (signal.aborted) abort();
    promise.then(value => { detach(); if (!signal.aborted) resolve(value); }, error => { detach(); reject(error); });
  });
}
type AuxiliaryDeadline = "connectionTestTimeoutMs" | "modelDiscoveryTimeoutMs";
function publicPreview(record: PreviewRecord): AiContextPreviewDto {
  const p = record.preview, r = record.resolved;
  return structuredClone({ ...(record.generation?{generation:record.generation}:{}), purpose: p.purpose, bytes: p.bytes, source: p.source, evidence: p.evidence, included: p.included, omitted: p.omitted, redaction: p.redaction,
    outbound: { resource: p.resource, excludeFields: p.excludeFields ?? [], content: p.messages.find(m=>m.role==="user")!.content,
      mode: record.policy?.mode ?? "personal", target: record.policy?.target,
      bodies: p.included.filter(item=>item==="contract:request-body" || p.evidence.some(e=>e.kind==="body"&&e.location===item)) },
    ...(p.limit !== undefined ? { limit: p.limit } : {}), ...(p.evidenceSelection ? { evidenceSelection: p.evidenceSelection } : {}),
    destination: { modelSource: r.modelSource, baseUrl: r.connection.baseUrl, modelProfileId: r.model.id, modelId: r.model.modelId, protocol: r.model.protocol },
    budgets: r.budgets, budgetSources: r.sources, capabilityStatus: r.capabilityStatus, warnings: r.warnings });
}
function publicResult(result: AiBusinessResult & { plan?: AiPlanResult }): AiBusinessResultDto {
  const common = { bindingId: result.source.bindingId, purpose: result.purpose, source: result.source, model: result.model, generatedAt: result.generatedAt, timeZone: result.timeZone, label: result.label, ...(result.usage ? { usage: result.usage } : {}) };
  if (result.purpose === "case-suggestion") return { ...common, purpose: result.purpose, cases: result.cases, explanations: result.explanations, ...(result.plan ? { plan: result.plan } : {}) };
  if (result.purpose === "assertion-suggestion") return { ...common, purpose: result.purpose, assertions: result.assertions, evidence: result.evidence };
  return { ...common, purpose: result.purpose, analysis: result.analysis, evidence: result.evidence, evidenceSelection: result.evidenceSelection };
}
function choicesMetadata(context: CapturedAiSource, input: AiPrepareInput): AiContextChoices {
  return inspectAiContextChoices({ ...context.business, snapshot: context.snapshot, context: context.snapshot.context, source: context.source, bodySelection: input.bodySelection, currentDraft: context.currentDraft, excludeFields: input.excludeFields });
}
import { reportPriority } from "../../shared/ai/reportPriority.js";
function rankedEvidence(metadata: AiContextChoices, source: CapturedAiSource["business"]) {
  if (source.purpose !== "report-analysis") return metadata.evidence;
  const cases="cases" in source.report ? source.report.cases : undefined;
  const recovered = new Set(metadata.evidence.filter(item => item.visitRecovered).map(item => item.location));
  const stress="formatVersion" in source.report && source.report.formatVersion===2 && "scenarios" in source.report ? source.report : undefined;
  const rank=(item:AiContextChoices["evidence"][number])=>{
    const group=/^(scenarios|endpoints)\[(\d+)\]$/.exec(item.location);
    const row=group?.[1]==="scenarios"?stress?.scenarios?.[Number(group[2])]:undefined;
    const endpoint=group?.[1]==="endpoints"&&"endpoints" in source.report ?source.report.endpoints?.[Number(group[2])]:undefined;
    const priority=reportPriority(item.kind,item.state,!!(row?.failed || row?.observation?.requests.failed || endpoint?.caseFailures));
    if(priority!==undefined)return priority;
    const index=/^cases\[(\d+)\]/.exec(item.location)?.[1];
    const outcome = index !== undefined ? cases?.[Number(index)] : undefined;
    if(outcome?.passed === false && !outcome.skipped && !recovered.has(`cases[${index}]`)){
      if(item.kind==="case-outcome")return 1;
      if(["response-status","execution-identity"].includes(item.kind))return 2;
    }
    if(["workflow","suite","stress-metrics","trace-summary","debug-failure"].includes(item.kind))return 2;
    if(["case-outcome","response-status","debug-outcome"].includes(item.kind))return 3;
    return item.kind==="trace-event"?5:4;
  };
  return metadata.evidence.map(item => ({ item, rank: rank(item) }))
    .sort((a, b) => a.rank - b.rank).map(entry => entry.item);
}
function catalog(metadata: AiContextChoices, source: CapturedAiSource["business"]) {
  // Keep late failures and workflow summaries selectable, even on large reports.
  const evidence = rankedEvidence(metadata, source).slice(0, 1000);
  return { metadata: { ...metadata, evidence, bodies: metadata.bodies.slice(0, 200) }, totals: { evidence: metadata.evidence.length, bodies: metadata.bodies.length } };
}
function publicChoices(record: ChoicesRecord): AiChoicesDto {
  const metadata = record.metadata, r = record.resolved;
  // A short report can still overflow its byte budget. Return its ranked fallback
  // order too, but leave the selection implicit until a real limit is reached.
  const suggestedEvidenceIds = record.context.business.purpose === "report-analysis"
    ? metadata.evidence.slice(0, Math.min(r.budgets.evidenceCount, 200)).map(item => item.id)
    : undefined;
  return structuredClone({ ...(suggestedEvidenceIds ? {suggestedEvidenceIds} : {}), choicesId: record.id, source: metadata.source, bodySelection: record.input.bodySelection,
    destination: { modelSource: r.modelSource, baseUrl: r.connection.baseUrl, modelProfileId: r.model.id, modelId: r.model.modelId, protocol: r.model.protocol },
    budgets: r.budgets, budgetSources: r.sources, capabilityStatus: r.capabilityStatus, warnings: r.warnings,
    evidence: choicesPage(record, 'evidence', 20), bodies: choicesPage(record, 'bodies', 20) });
}
function choicesPage<S extends 'evidence' | 'bodies'>(record: ChoicesRecord, section: S, limit: number, offset = 0): Extract<AiChoicesPageDto, { section: S }> {
  const all = record.metadata[section], selectable = all.length, total = record.totals[section], items = all.slice(offset, Math.min(offset + limit, selectable));
  const next = offset + items.length < selectable ? { token: randomUUID(), offset: offset + items.length, limit } : undefined;
  if (next) record.cursors[section] = next; else delete record.cursors[section];
  return structuredClone({ choicesId: record.id, section, items, total, selectable, returned: items.length, omitted: total - selectable, complete: selectable === total,
    ...(next ? { nextCursor: next.token } : {}) }) as unknown as Extract<AiChoicesPageDto, { section: S }>;
}

export function createDesktopAiRuntime(options: { personal: DesktopAiPersonal; sources: DesktopAiSources; fetch?: typeof fetch; onProgress?: (event: import("@apitern/core").AiProgress & { operationId: string }, owner: object) => void }) {
  const owners = new WeakMap<object, OwnerState>();
  const credentials = new AsyncLocalStorage<Credentials>();
  const captureSettings = (revision: number, connection: PersonalSettings["connection"]): PersonalSettings => ({
    revision, connection, generation: options.personal.host.credentialGeneration(connection.id),
  });
  async function assertSettingsCurrent(settings: PersonalSettings, signal: AbortSignal) {
    signal.throwIfAborted();
    const document = await untilAborted(options.personal.repository.read(), signal);
    signal.throwIfAborted();
    if (document.revision !== settings.revision ||
        options.personal.host.credentialGeneration(settings.connection.id) !== settings.generation)
      throw new Error("ai-configuration-changed");
  }
  // The OS store may become unavailable independently of config writes. A fresh lookup
  // can only verify the original authorization, never substitute a newly rotated key.
  async function assertAuthorized(scope: Credentials, signal: AbortSignal) {
    signal.throwIfAborted();
    try {
      if (!scope.record?.policy?.managed) {
        const current = await untilAborted(options.personal.host.credentialResolver.resolve(scope.settings.connection), signal);
        if (!isDeepStrictEqual(current, scope.value)) throw new Error("ai-configuration-changed");
      }
      await assertSettingsCurrent(scope.settings, signal);
    } catch {
      signal.throwIfAborted();
      // The invocation host classifies transport exceptions. Preserve this local cause.
      scope.invalidated = true;
      throw new Error("ai-configuration-changed");
    }
  }
  const host = createAiInvocationHost({ async fetch(input,init={}) {
    const scope=credentials.getStore();
    if (!scope) throw new Error("ai-operation-unavailable");
    const record=scope.record;
    const signal=init.signal??new AbortController().signal;
    const direct=async()=>{
      await assertAuthorized(scope, signal);
      signal.throwIfAborted();
      return (options.fetch??globalThis.fetch)(input,init);
    };
    await record?.context.assertCurrent(signal);
    signal.throwIfAborted();
    return record?.policy ? record.policy.send(init,direct,active=>assertAuthorized(scope,active)) : direct();
  }, credentials: { async resolve() {
    const current = credentials.getStore(); if (!current) throw new Error("ai-operation-unavailable"); return structuredClone(current.value);
  } } });
  const stateFor = (owner: object) => { let state = owners.get(owner); if (!state) { state = { closed: false, operations: new Map() }; owners.set(owner, state); } if (state.closed) throw new Error("ai-owner-closed"); return state; };
  let operationCount = 0;
  async function owned<T>(operationId: string, owner: object, deadline: AuxiliaryDeadline, work: (signal: AbortSignal, configure: (protection: AiResolvedInvocation["protection"]) => void) => Promise<T>): Promise<T> {
    const state = stateFor(owner);
    if (state.operations.has(operationId)) throw new Error("ai-operation-exists");
    // Before async settings are known, only the existing schema's legal ceilings
    // are authoritative. No guessed default deadline or independent quota.
    const schema = AiApplicationProtectionSchema.shape;
    if (operationCount >= schema.hostConcurrency.maxValue! + schema.hostQueueSize.maxValue!) throw new Error("ai-operation-capacity");
    const startedAt = performance.now();
    const abort = new AbortController(); state.operations.set(operationId, abort); operationCount++;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = (totalMs: number) => {
      clearTimeout(timer); const remaining = totalMs - (performance.now() - startedAt);
      if (remaining <= 0) abort.abort(new Error("ai-deadline"));
      else timer = setTimeout(() => abort.abort(new Error("ai-deadline")), remaining);
    };
    arm(schema[deadline].maxValue!);
    const configure = (protection: AiResolvedInvocation["protection"]) => {
      abort.signal.throwIfAborted(); arm(protection[deadline]); abort.signal.throwIfAborted();
      if (operationCount > protection.hostConcurrency + protection.hostQueueSize) throw new Error("ai-operation-capacity");
    };
    try { const result = await untilAborted(work(abort.signal, configure), abort.signal); abort.signal.throwIfAborted(); if (state.closed) throw new Error("ai-owner-closed"); return result; }
    finally { clearTimeout(timer); if (state.operations.get(operationId) === abort) state.operations.delete(operationId); operationCount--; }
  }
  async function authenticated<T>(settings: PersonalSettings, signal: AbortSignal, work: (sanitizer: ReturnType<typeof createCredentialOutputSanitizer>) => Promise<T>): Promise<T> {
    const value = await options.personal.host.credentialResolver.resolve(settings.connection); signal.throwIfAborted();
    const scope: Credentials = { settings, value };
    const markers = Object.values(value.headers).flatMap(v => /^Bearer /i.test(v) ? [v, v.slice(7)] : [v]);
    const sanitizer = createCredentialOutputSanitizer(markers);
    try {
      const result = await credentials.run(scope, () => work(sanitizer));
      await assertAuthorized(scope, signal);
      return result;
    }
    catch (error) {
      if (scope.invalidated) throw new Error("ai-configuration-changed");
      const status = error && typeof error === "object" && "status" in error ? error.status : undefined;
      const known = status === 401 ? "ai-auth-rejected" : status === 403 ? "ai-access-denied"
        : status === 404 || status === 405 ? "ai-target-unavailable" : status === 429 ? "ai-rate-limited" : undefined;
      const code = known ?? (error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : "ai-request-failed");
      throw new Error(sanitizer.redactText(`AI 请求失败（${/^[a-z][a-z0-9-]{0,100}$/.test(code) ? code : "ai-request-failed"}）`));
    } finally { markers.length = 0; }
  }
  async function assertChoicesCurrent(record: ChoicesRecord, signal: AbortSignal) {
    await record.context.assertCurrent(signal);
    await assertSettingsCurrent(record.settings, signal);
    await record.context.assertCurrent(signal);
  }
  return {
    async inspectChoices(raw: AiChoicesInput, owner: object): Promise<AiChoicesDto> {
      if (raw.operation === 'bodies') {
        const state = stateFor(owner), record = state.choices;
        if (!record || record.id !== raw.choicesId) throw new Error('ai-choices-unavailable');
        await assertChoicesCurrent(record, new AbortController().signal);
        if (state.choices !== record) throw new Error('ai-choices-unavailable');
        if (raw.bodySelection.some(location => !record.metadata.bodies.slice(0, 200).some(item => item.location === location))) throw new Error('body-selection-unavailable');
        const input = { ...record.input, bodySelection: raw.bodySelection };
        const metadata = choicesMetadata(record.context, input);
        await assertChoicesCurrent(record, new AbortController().signal);
        if (state.choices !== record) throw new Error('ai-choices-unavailable');
        const changed: ChoicesRecord = { ...record, input, ...catalog(metadata, record.context.business), id: randomUUID(), cursors: {} };
        state.choices = changed; state.preview = undefined;
        return publicChoices(changed);
      }
      const input = AiPrepareSchema.parse({ ...raw.input, bodySelection: [] }), state = stateFor(owner);
      if (input.planning && input.generation) throw new Error("ai-generation-purpose");
      state.preparing?.abort(); state.preview = undefined; state.choices = undefined;
      const abort = new AbortController(); state.preparing = abort;
      try {
        const context = await options.sources.capture(input, abort.signal, owner);
        const { document } = await options.personal.host.snapshot();
        const resolved = resolveDesktopInvocation({ document, purpose: input.selection.business.purpose, task: input.planning?.kind ?? input.generation?.kind ?? input.selection.business.purpose, projectKey: context.projectKey, modelProfileId: input.modelProfileId });
        const settings = captureSettings(document.revision, resolved.connection);
        const metadata = choicesMetadata(context, input);
        await context.assertCurrent(abort.signal); abort.signal.throwIfAborted();
        await assertSettingsCurrent(settings, abort.signal);
        if (state.closed || state.preparing !== abort) throw new Error('ai-preview-replaced');
        const record: ChoicesRecord = { id: randomUUID(), input, context, resolved, settings, ...catalog(metadata, context.business), cursors: {} };
        state.choices = record;
        return publicChoices(record);
      } finally { if (state.preparing === abort) state.preparing = undefined; }
    },
    async readChoicesPage(input: AiChoicesPageInput, owner: object): Promise<AiChoicesPageDto> {
      const state = stateFor(owner), record = state.choices;
      if (!record || record.id !== input.choicesId) throw new Error('ai-choices-unavailable');
      await assertChoicesCurrent(record, new AbortController().signal);
      if (state.choices !== record) throw new Error('ai-choices-unavailable');
      const limit = input.limit ?? 20, cursor = record.cursors[input.section];
      if (input.cursor && (!cursor || cursor.token !== input.cursor || cursor.limit !== limit)) throw new Error('ai-choices-cursor-unavailable');
      return choicesPage(record, input.section, limit, input.cursor ? cursor!.offset : 0);
    },
    async testConnection(input: AiProbeInput, owner: object): Promise<{ ok: true }> {
      return owned(input.operationId, owner, "connectionTestTimeoutMs", async (signal, configure) => {
        const document = await options.personal.repository.read();
        signal.throwIfAborted(); configure(document.application.protection);
        if (input.expectedRevision !== undefined && input.expectedRevision !== document.revision) throw new Error("ai-configuration-changed");
        const base = resolveDesktopInvocation({ document, purpose: "case-suggestion", modelProfileId: input.modelProfileId });
        const resolved = structuredClone(base);
        resolved.budgets = { ...resolved.budgets, deadlineMs: base.protection.connectionTestTimeoutMs, requestTimeoutMs: base.protection.connectionTestTimeoutMs,
          maxOutputTokens: Math.min(16, base.budgets.maxOutputTokens), totalOutputTokens: Math.min(16, base.budgets.maxOutputTokens), maxRequests: 1, transportRetries: 0, repairAttempts: 0 };
        const accepted = await authenticated(captureSettings(document.revision,resolved.connection), signal, () => host.run({ resolved, signal }, async session => {
          const result = await session.invoke({ kind: "initial", messages: [{ role: "user", content: 'Return JSON {"ok":true}' }], outputSchema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false } });
          try { return isDeepStrictEqual(JSON.parse(result.text), { ok: true }); }
          catch { return false; }
        }));
        if (!accepted) throw new Error("ai-probe-invalid");
        return { ok: true as const };
      });
    },
    async discover(input: AiDiscoverInput, owner: object): Promise<import("../../shared/ai/contract.js").AiDiscoverResultDto> {
      const deadline = input.probe ? "connectionTestTimeoutMs" : "modelDiscoveryTimeoutMs";
      return owned(input.operationId, owner, deadline, async (signal, configure) => {
        const document = await options.personal.repository.read();
        signal.throwIfAborted(); configure(document.application.protection);
        const connection = document.connections.find(c => c.id === input.connectionId);
        if (!connection) throw new Error("ai-connection-unavailable");
        if (input.expectedRevision !== undefined && input.expectedRevision !== document.revision) throw new Error("ai-configuration-changed");
        const settings = captureSettings(document.revision, connection);
        if (!supportsModelDiscovery(connection)) return { status: "unsupported", models: [], reason: "manual-model-configuration-required" };
        return authenticated(settings, signal, sanitizer =>
          host.runAuxiliary({ connection, protection: document.application.protection, signal,
            timeoutMs: document.application.protection[deadline], maxPages: input.probe ? 1 : 10 },
          session => discoverModels(cursor => session.request(cursor), s => sanitizer.redactText(s), !!input.probe)));
      });
    },
    async prepare(raw: AiPrepareInput, owner: object): Promise<{ previewId: string; preview: AiContextPreviewDto }> {
      const input = AiPrepareSchema.parse(raw), state = stateFor(owner);
      if (input.planning && input.generation) throw new Error("ai-generation-purpose");
      state.preparing?.abort(); state.preview = undefined;
      const abort = new AbortController(); state.preparing = abort;
      try {
        const choice = input.choicesId ? state.choices : undefined;
        if (input.choicesId && choice?.id !== input.choicesId) throw new Error('ai-choices-unavailable');
        if (choice) {
          await assertChoicesCurrent(choice, abort.signal);
          const { choicesId: _choices, evidenceSelection: _evidence, excludeFields: _fields, ...fixed } = input;
          if (!isDeepStrictEqual(fixed, choice.input)) throw new Error('ai-choices-input-changed');
          if (input.evidenceSelection?.some(id => !choice.metadata.evidence.slice(0, 1000).some(item => item.id === id))) throw new Error('evidence-selection-unavailable');
        }
        const context = choice?.context ?? await options.sources.capture(input, abort.signal, owner);
        const { document } = await options.personal.host.snapshot();
        const resolved = choice?.resolved ?? resolveDesktopInvocation({ document, purpose: input.selection.business.purpose, task: input.planning?.kind ?? input.generation?.kind ?? input.selection.business.purpose, projectKey: context.projectKey, modelProfileId: input.modelProfileId });
        const settings = choice?.settings ?? captureSettings(document.revision, resolved.connection);
        // Validate the same asset/draft/locator used for normal suggestions, without
        // charging GEN for an unrelated prompt that will never be dispatched.
        const generated = input.generation
          ? prepareGeneration(context, input.generation, choicesMetadata(context, input).source, input.excludeFields ?? [], resolved)
          : undefined;
        const preview = generated?.preview ?? (input.planning ? preparePlan(context, input, resolved) : prepareAiContext({ ...context.business, snapshot: context.snapshot, context: context.snapshot.context, source: context.source,
          // Coverage is derived from the complete contract and existing requests.
          // Drop it on any partial projection, even if the choices were captured earlier.
          ...(input.contractReview && !input.excludeFields?.length && context.business.purpose === "case-suggestion" && !input.currentDraft
            ? { instruction: [input.contractReview, context.business.instruction].filter(Boolean).join("\n") } : {}),
          bodySelection: input.bodySelection, excludeFields: input.excludeFields, maxContextBytes: resolved.budgets.maxInputBytes, candidateCount: resolved.budgets.candidateCount, currentDraft: context.currentDraft,
          ...(context.business.purpose === "report-analysis" ? { evidenceSelection: input.evidenceSelection } : {}),
        }));
        await context.assertCurrent(abort.signal); abort.signal.throwIfAborted();
        if (state.closed || state.preparing !== abort) throw new Error("ai-preview-replaced");
        if (choice) await assertChoicesCurrent(choice, abort.signal);
        if (choice && state.choices !== choice) throw new Error("ai-preview-replaced");
        if (context.source.kind==="online" && !context.policy) throw new Error("ai-policy-unavailable");
        const policy=await context.policy?.(preview,resolved,abort.signal);
        await assertSettingsCurrent(settings, abort.signal);
        abort.signal.throwIfAborted();
        if (state.closed || state.preparing!==abort || (choice && state.choices!==choice)) throw new Error("ai-preview-replaced");
        const record: PreviewRecord = { id: randomUUID(), selection: structuredClone(input.selection), context, preview,
          resolved:policy?.resolved??resolved, policy, settings, generation:generated?.info, planning: !!input.planning };
        state.preview = record;
        return { previewId: record.id, preview: publicPreview(record) };
      } finally { if (state.preparing === abort) state.preparing = undefined; }
    },
    async start(raw: AiStartInput, owner: object): Promise<AiBusinessResultDto> {
      const input = AiStartSchema.parse(raw), state = stateFor(owner), record = state.preview;
      if (!record || record.id !== input.previewId || !isDeepStrictEqual(record.selection, input.selection)) throw new Error("ai-preview-unavailable");
      if (state.operations.has(input.operationId)) throw new Error("ai-operation-exists");
      if (operationCount >= record.resolved.protection.hostConcurrency + record.resolved.protection.hostQueueSize) throw new Error("ai-operation-capacity");
      state.preview = undefined;
      const abort = new AbortController(); state.operations.set(input.operationId, abort); operationCount++;
      const timer = setTimeout(() => abort.abort(new Error("ai-deadline")), record.resolved.budgets.deadlineMs);
      let markers: string[] = [];
      let scope: Credentials | undefined;
      try {
        await record.context.assertCurrent(abort.signal);
        await assertSettingsCurrent(record.settings, abort.signal);
        await record.policy?.assertCurrent(abort.signal);
        const value = record.policy?.managed ? { audience: aiCredentialAudience(record.resolved.connection), headers: {} }
          : await options.personal.host.credentialResolver.resolve(record.resolved.connection);
        markers = Object.values(value.headers).flatMap(v => /^Bearer /i.test(v) ? [v, v.slice(7)] : [v]);
        abort.signal.throwIfAborted();
        scope = { value, record, settings:record.settings };
        const invoke=record.planning ? runPlan : record.generation ? runGeneration.bind(null,record.generation) : runAiAssistance;
        const result = await credentials.run(scope, () => invoke(record.preview, record.resolved, host, { signal: abort.signal,
          onProgress: event => { if (!state.closed && !abort.signal.aborted) options.onProgress?.({ operationId: input.operationId, phase: event.phase, attempt: event.attempt, ...(event.receivedBytes !== undefined ? { receivedBytes: event.receivedBytes } : {}) }, owner); },
        }));
        await record.context.assertCurrent(abort.signal);
        await record.policy?.assertCurrent(abort.signal);
        await assertAuthorized(scope, abort.signal);
        abort.signal.throwIfAborted();
        if (state.closed) throw new Error("ai-owner-closed");
        const dto=publicResult(result);
        if(record.generation)dto.generation=(result as Awaited<ReturnType<typeof runGeneration>>).generation;
        return createCredentialOutputSanitizer(markers).redactValue(dto);
      } catch (error) {
        error=scope?.invalidated ? new Error("ai-configuration-changed") : record.policy?.failure()??error;
        const code = error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : error instanceof Error ? error.message : "ai-operation-failed";
        throw new Error(createCredentialOutputSanitizer(markers).redactText(/^[a-z][a-z0-9-]{0,100}$/.test(code) ? `AI 辅助失败（${code}）` : "AI 辅助失败，请检查个人设置和来源后重试"));
      } finally { clearTimeout(timer); state.operations.delete(input.operationId); operationCount--; markers = []; }
    },
    cancel(operationId: string, owner: object): { cancelled: boolean } {
      const abort = owners.get(owner)?.operations.get(operationId);
      if (!abort) return { cancelled: false }; abort.abort(new Error("ai-cancelled")); return { cancelled: true };
    },
    clearOwner(owner: object): void {
      options.sources.clearOwner(owner);
      let state = owners.get(owner);
      if (!state) { state = { closed: true, operations: new Map() }; owners.set(owner, state); }
      state.closed = true; state.preparing?.abort(); state.preview = undefined; state.choices = undefined;
      for (const abort of state.operations.values()) abort.abort(new Error("ai-owner-closed"));
    },
  };
}
export type DesktopAiRuntime = ReturnType<typeof createDesktopAiRuntime>;

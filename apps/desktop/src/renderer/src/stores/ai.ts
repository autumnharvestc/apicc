import { createPinia, defineStore } from "pinia";
import { resolveAiInvocation } from "@apitern/core/ai/config";
import type { AiSuggestedCase, AiConfigDocument, AiResolvedInvocation, AiPurpose, AiEvidence } from "@apitern/core";
import type { ApiccApi } from "../../../shared/types.js";
import type { ApiLocator } from "../../../shared/locations.js";
import type { useEditorStore } from "./editor.js";
import { AiSettingsWriteSchema, type AiSettingsWriteInput, type AiSettingsView, type AiCatalogDto, type AiDiscoverResultDto, type AiCatalogImportInput, type AiMigrationResultDto, type AiPrepareInput, type AiContextPreviewDto, type AiProgressDto, type AiBusinessResultDto, type AiSourceRef, type AiReportRef, type AiChoicesDto, type AiChoicesPageDto } from "../../../shared/ai/contract.js";
import { aiReportDigest } from '../../../shared/ai/reportDigest.js';
import { aiFactRows, aiFactTitle, aiProgramFacts, aiSourceSections } from '../ai/presentation.js';
import { initI18n } from '../i18n/bridge.js';
import { validatePreferences } from "../../../shared/ai/modelChanges.js";
import { requestInputKey, type ApiTestCase, type ContractRow } from "@apitern/core/schema";
import { adoptionRow, adoptionRows, onlineScriptAccess, reviewedCase, type Adoption } from "../ai/adoption.js";
import { mergeAssertions, reviewAssertion } from "../ai/assertionReview.js";
import { withoutAuthentication } from "../ai/contractDifferences.js";

type Editor = ReturnType<typeof useEditorStore>;
type ContractReview = { savedContractRows: ContractRow[]; review?: string; labels?: string[]; validate?: () => Promise<boolean> };
type RuleSelection = { index: number; keepAssertions: boolean; disableAuth?: boolean };
import {applyGeneration, previousGenerationValue, materialize, type GenerationRow, type GenerationTask} from "../../../shared/ai/generation.js";
import type { DatasetAsset } from "@apitern/core";
type GenerationEntry={task:GenerationTask;identity:{caseId:string;scope:string};getDataset:()=>DatasetAsset|undefined};
export interface AiDisplayConnection { id: string; name: string; revision: number; providerId?: string; displayName?: string }
// Keep an explicit selection untouched. Only narrow a successfully inspected report.
function initialReportSelection(preview: AiContextPreviewDto): string[] | undefined {
  const max = Math.min(preview.budgets?.evidenceCount ?? 200, 200);
  if (!max || !preview.evidence || preview.evidence.length <= max) return;
  const summary = new Set(['logical-summary', 'request-summary', 'workflow-units', 'comparison', 'stress-verdict', 'stress-completeness']);
  const priority = (item: AiContextPreviewDto['evidence'][number]) => {
    if (item.state !== 'collected') return 6;
    if (summary.has(item.kind)) return 0;
    if (item.kind === 'case-outcome' && (item.value as { passed?: boolean } | null)?.passed === false) return 1;
    if (['workflow', 'suite', 'stress-metrics', 'trace-summary', 'debug-failure'].includes(item.kind)) return 2;
    if (['case-outcome', 'response-status', 'debug-outcome'].includes(item.kind)) return 3;
    return item.kind === 'trace-event' ? 5 : 4;
  };
  return [...preview.evidence].sort((a, b) => priority(a) - priority(b)).slice(0, max).map(item => item.id);
}

function displayConnection(settings: AiSettingsView | null, preview: AiContextPreviewDto): AiDisplayConnection | null {
  const model = settings?.models.find(item => item.id === preview.destination.modelProfileId);
  const connection = settings?.connections.find(item => item.id === model?.connectionId);
  return connection ? { id: connection.id, name: connection.name, revision: connection.revision,
    ...(model?.displayName && model.modelId === preview.destination.modelId ? { displayName: model.displayName } : {}),
    ...(connection.templateSource ? { providerId: connection.templateSource.id } : {}) } : null;
}

export function aiPublicDocument(view: AiSettingsView): AiConfigDocument {
  return { formatVersion: 1, revision: view.revision, application: view.application,
    connections: view.connections.map(({ credentialState: _state, ...connection }) => connection),
    models: view.models, bindings: view.bindings, projectOverrides: view.projectOverrides };
}

/** Legacy nonsecret input is captured by the native migration flow; never a renderer settings repository. */
export const AI_CONFIG_STORAGE_KEY = "apicc.ai.config";
interface SuggestionTarget {
  editor: Editor;
  root: string;
  activeKey: string;
  generation: number;
  locator: ApiLocator;
  content: string;
  settingsRevision: number | null;
  source: AiSourceRef;
  sourceVersion: string | number | null;
  caseIdentity?: { caseId: string; scope: string };
}

function sameLocator(left: ApiLocator, right: ApiLocator): boolean {
  return left.workspaceId === right.workspaceId
    && left.groupId === right.groupId
    && left.projectId === right.projectId
    && left.collectionId === right.collectionId
    && left.apiId === right.apiId
    && left.folderIds.length === right.folderIds.length
    && left.folderIds.every((id, index) => id === right.folderIds[index]);
}
function samePublicValue(left: unknown, right: unknown): boolean {
  const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical)
    : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical((value as Record<string, unknown>)[key])])) : value;
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
}
/** Same safe host-code normalization for settings and business operations; no raw Error storage. */
function aiErrorCode(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return typeof error === "object" && error && "code" in error && typeof error.code === "string" ? error.code
    : ["个人 AI 设置需要可信桌面宿主", "个人 AI 操作需要可信桌面宿主"].includes(message) ? "trusted-desktop-host-required"
    : message.match(/(?:^|Error: |（)((?:ai-|online-ai-)[a-z0-9-]+)(?:[:：）'"]|$)/)?.[1]
    ?? message.match(/(?:configuration: |（|Error: |^)([a-z][a-z0-9-]+)(?:）|['"])?$/)?.[1] ?? "invalid-configuration";
}

/** One App-created store. Personal settings use the safe host DTO only.
 * Legacy suggestion/adoption state remains until T11 migrates its business IPC.
 */
export function createAiStore(deps: {
  api: ApiccApi;
  editor: Editor;
  storage?: Storage;
  getContext?: () => { root: string; readOnly: boolean };
  getEditor?: () => Editor;
  getSource?: () => AiSourceRef | null;
  getSourceVersion?: () => string | number | null;
  canEditScripts?: () => boolean;
  onAdoptCases?: (item: { caseId: string; scope: string }) => void;
}) {
  const api = deps.api;
  const editor = deps.editor;
  const currentEditor = () => deps.getEditor?.() ?? editor;
  // Rule previews are compared locally. Never include their requests in the host DTO.
  let ruleRows: ContractRow[] = [];
  let validatedPlan: ContractReview | undefined;
  function mergedCase(candidate: AiSuggestedCase, pick: RuleSelection | undefined, scripts: string[]) {
    const draft = reviewedCase(candidate, scripts);
    const row = pick && ruleRows[pick.index];
    if (row && !row.duplicate) {
      draft.requestOverride = JSON.parse(JSON.stringify(pick?.disableAuth ? withoutAuthentication(row.request) : row.request));
      draft.tags = [...(draft.tags ?? []), "OpenAPI", row.rule.slice(0, 64)];
      if (!pick?.keepAssertions) draft.assertions = [];
    }
    return draft;
  }
  const overlap = (candidate: ApiTestCase, previous: ApiTestCase[] = []) => {
    const asset = currentEditor().api;
    if (!asset) return "";
    const wire = (item: ApiTestCase) => {
      const request = item.requestOverride ?? asset.contract.request;
      return request.protocol === "http" ? requestInputKey(request) : JSON.stringify(request);
    };
    const inputs = (item: ApiTestCase) => JSON.stringify([wire(item), Object.entries(item.parameters).sort(([a],[b]) => a.localeCompare(b)), item.dataDriver, item.requestSettingsOverride]);
    const behavior = (item: ApiTestCase) => JSON.stringify([item.scope, item.assertions.map(({id, ...rest}) => rest),
      item.preOperations.map(op => op.content), item.postOperations.map(op => op.content), item.extractors ?? []]);
    const key = inputs(candidate);
    const same = [...asset.cases, ...previous].filter(c => inputs(c) === key);
    if (same.some(c => behavior(c) === behavior(candidate))) return "duplicate";
    if (ruleRows.some(r => requestInputKey(r.request) === wire(candidate) ||
      (r.input !== undefined && Object.hasOwn(candidate.parameters, r.field.split(".").at(-1)!)
        && candidate.parameters[r.field.split(".").at(-1)!] === String(r.input)))) return "rule";
    return same.length ? "existing" : "";
  };
  const getContext = deps.getContext ?? (() => ({
    root: currentEditor().activeKey === null ? "" : currentEditor().sessions[currentEditor().activeKey!]?.root ?? "",
    readOnly: false,
  }));
  let suggestionGeneration = 0;
  let settingsRead: Promise<void> | null = null;
  let suggestionTarget: SuggestionTarget | null = null;
  let generationEntry:GenerationEntry|undefined;
  let checkedOnlineScripts = false;
  const assertionTarget = () => {
    const identity = suggestionTarget?.caseIdentity;
    return identity && currentEditor().api?.cases.find(item => item.id === identity.caseId && item.scope === identity.scope);
  };
  let preparedInput: AiPrepareInput | null = null;
  let choiceInput: AiPrepareInput | null = null;
  let releaseBusinessProgress: (() => void) | null = null;
  let assistanceIsCurrent: (() => boolean) | null = null;
  let reportSourceCurrent: (() => boolean) | undefined;
  let analysisReturn: { evidenceId: string; current: () => boolean } | undefined;
  let returnRequest = 0;
  let authorisedEvidence: readonly AiEvidence[] = [];
  let locateReportEvidence: ((evidence: AiEvidence, authorised: readonly AiEvidence[], index?: number) => void) | undefined;
  let canLocateReportEvidence: ((evidence: AiEvidence, authorised: readonly AiEvidence[], index?: number) => boolean) | undefined;
  const activeTarget = (settingsRevision: number | null = null): SuggestionTarget | null => {
    const selectedEditor = currentEditor();
    const activeKey = selectedEditor.activeKey;
    if (activeKey === null) return null;
    const session = selectedEditor.sessions[activeKey];
    const context = getContext();
    if (!session || !context.root || session.root !== context.root) return null;
    const source = deps.getSource ? deps.getSource() : { kind: 'local' as const,
      project: { workspaceId: session.locator.workspaceId, groupId: session.locator.groupId, projectId: session.locator.projectId } };
    if (!source) return null;
    return {
      editor: selectedEditor,
      root: session.root,
      activeKey,
      generation: session.generation,
      content: JSON.stringify(session.api),
      settingsRevision,
      source: JSON.parse(JSON.stringify(source)),
      sourceVersion: deps.getSourceVersion?.() ?? null,
      locator: {
        ...session.locator,
        folderIds: [...session.locator.folderIds],
      },
    };
  };
  const targetIsCurrent = (target: SuggestionTarget, settingsRevision: number | null): boolean => {
    const current = activeTarget(settingsRevision);
    return !getContext().readOnly && current !== null
      && current.root === target.root
      && current.activeKey === target.activeKey
      && current.generation === target.generation
      && current.content === target.content
      && current.settingsRevision === target.settingsRevision
      && current.editor === target.editor
      && samePublicValue(current.source, target.source)
      && current.sourceVersion === target.sourceVersion
      && sameLocator(current.locator, target.locator);
  };
  const clearSuggestions = (state: { suggestions: AiSuggestedCase[] | null; selectedIds: string[]; drawerOpen: boolean; outboundPreview: unknown; businessResult: AiBusinessResultDto | null; contentChoices: AiChoicesDto | null; reviewedScripts: string[]; includedScripts: string[]; replacements: string[]; onlineScripts: boolean; returnedEvidenceId: string }): void => {
    reportSourceCurrent = undefined;
    analysisReturn = undefined;
    state.returnedEvidenceId = "";
    state.suggestions = null;
    state.selectedIds = [];
    state.reviewedScripts = []; state.includedScripts = []; state.replacements = []; state.onlineScripts = false;
    state.drawerOpen = false;
    state.outboundPreview = null;
    state.businessResult = null;
    state.contentChoices = null; choiceInput = null;
    generationEntry=undefined;
    suggestionTarget = null;
  };
  return defineStore("ai", {
    state: () => ({
      returnedEvidenceId: "",
      // —— 配置（对话框）——
      configDialogOpen: false,
      settings: null as AiSettingsView | null,
      catalog: null as AiCatalogDto | null,
      catalogPreview: null as AiCatalogDto | null,
      catalogImportGeneration: 0,
      catalogImportInput: null as { file: string; document: unknown } | null,
      pendingConnectionAudienceId: null as string | null,
      migrationStatus: null as AiMigrationResultDto["status"] | null,
      settingsIssue: null as null | { code: string; field?: string; source?: string; allowed?: number | string; file?: string },
      baseUrl: "",
      model: "",
      configLoading: false,
      savingConfig: false,
      /** 保存成功提示（对话框内一次性；重新打开复位）。 */
      savedNotice: false,
      // —— 连接测试（fixture 两态）——
      testing: false,
      activeOperationId: null as string | null,
      discovery: null as AiDiscoverResultDto | null,
      testResult: null as null | "success" | "failure",
      // —— 建议（抽屉）——
      drawerOpen: false,
      outboundPreview: null as { previewId: string; preview: AiContextPreviewDto } | null,
      contentChoices: null as AiChoicesDto | null,
      contentEvidenceIds: null as string[] | null,
      assertionObservation: null as { target: ApiLocator & { caseId: string; scope: string }; basis: Extract<Extract<AiPrepareInput['selection']['business'], { purpose: 'assertion-suggestion' }>['basis'], { kind: 'observation' }>; isCurrent: () => boolean } | null,
      outboundConnection: null as AiDisplayConnection | null,
      businessOperationId: null as string | null,
      businessPurpose: 'case-suggestion' as AiPurpose,
      reportLocation: undefined as "local" | "agent" | undefined,
      businessError: null as string | null,
      businessProgress: null as AiProgressDto | null,
      businessResult: null as AiBusinessResultDto | null,
      businessElapsedMs: 0,
      suggestions: null as AiSuggestedCase[] | null,
      ruleSelections: {} as Record<string, RuleSelection>,
      suggestLoading: false,
      selectedIds: [] as string[],
      reviewedScripts: [] as string[],
      includedScripts: [] as string[],
      replacements: [] as string[],
      onlineScripts: false,
      checkingScripts: false,
      adoptions: {} as Record<string, Adoption>,
      savingAdoption: false,
      /** 共享错误通道（保存/测试/拉取失败文案上屏）。 */
      error: null as string | null,
    }),
    getters: {
      adoption(state) {
        const editor = currentEditor();
        return editor.activeKey ? adoptionRows(editor, state.adoptions[editor.activeKey]) : [];
      },
      canUndo(state): boolean {
        const rows = this.adoption;
        return !getContext().readOnly && !state.savingAdoption && !!rows.length
          && rows.every(row => row.state === "pending" || row.state === "failed");
      },
      scriptsAllowed(state): boolean {
        return !getContext().readOnly && (deps.canEditScripts?.() ?? true)
          && (suggestionTarget?.source.kind !== "online" || state.onlineScripts);
      },
      assertionReviews(state) {
        const existing = assertionTarget()?.assertions ?? [];
        if (state.businessResult?.purpose !== "assertion-suggestion") return {};
        const rules = state.businessResult.assertions.map(item => item.assertion);
        return Object.fromEntries(rules.map(rule => {
          const batch = reviewAssertion(rules.filter(other => other.id !== rule.id && state.selectedIds.includes(other.id)), rule);
          return [rule.id, { ...reviewAssertion(existing, rule), blocked: batch.duplicate || !!batch.conflicts.length }];
        }));
      },
      canSelectContentEvidence(state): boolean { return state.contentChoices !== null && choiceInput?.selection.business.purpose === 'report-analysis'; },
      contractOptions(state) {
        if (!state.suggestions || !validatedPlan?.labels) return [];
        return ruleRows.map((row, index) => ({
          index, label: validatedPlan!.labels![index], duplicate: row.duplicate, valid: row.valid,
          matches: state.suggestions!.filter(c => row.input !== undefined &&
            c.parameters[row.field.split(".").at(-1)!] === String(row.input)).map(c => c.id),
        }));
      },
      caseOverlap(state): Record<string, string> {
        const list = (state.suggestions ?? []).map(row => mergedCase(row, state.ruleSelections[row.id], state.includedScripts));
        return Object.fromEntries(list.map((c, index) => [c.id, overlap(c, list.slice(0,index))]));
      },
      canAdopt(state): boolean {
        return !getContext().readOnly
          && !state.checkingScripts && !state.savingAdoption
          && currentEditor().api !== null
          && (state.suggestions !== null || state.businessResult?.purpose === 'assertion-suggestion')
          && state.selectedIds.length > 0
          && !state.suggestions?.some(row => state.selectedIds.includes(row.id) && !row.name.trim())
          && suggestionTarget !== null && !!assistanceIsCurrent?.()
          && targetIsCurrent(suggestionTarget, state.settings?.revision ?? null);
      },
    },
    actions: {
      planContext(project?: import("../../../shared/locations.js").ProjectLocator | null) {
        const current = deps.getSource?.();
        const context = getContext();
        if (context.readOnly || !context.root || (project && current?.kind === "online")) return;
        const source = project ? { kind: "local" as const, project } : current?.kind === "online" ? current : null;
        if (!source) return;
        return { source, stamp: JSON.stringify([source, context.root, deps.getSourceVersion?.(), this.settings?.revision]) };
      },
      planPreview(input: AiPrepareInput) { return api.aiPrepareAssistance(input); },
      planGenerate(input: import("../../../shared/ai/contract.js").AiStartInput) { return api.aiStart(input); },
      planCancel(operationId: string) { return api.aiCancel({ operationId }); },
      planError(error: unknown) { return aiErrorCode(error); },
      async reloadCatalog(): Promise<void> {
        try { this.catalog = await api.aiCatalogReload(); }
        catch (error) { this.settingsFailure(error); }
      },
      beginCatalogImport(): number {
        this.catalogImportGeneration++;
        this.catalogPreview = null; this.catalogImportInput = null;
        return this.catalogImportGeneration;
      },
      async previewCatalog(input: Pick<AiCatalogImportInput, "file" | "document">, generation: number): Promise<void> {
        this.error = null; this.settingsIssue = null;
        try {
          const result = await api.aiCatalogImport(input);
          if (generation === this.catalogImportGeneration) { this.catalogPreview = result; this.catalogImportInput = input; }
        } catch (error) { if (generation === this.catalogImportGeneration) this.settingsFailure(error); }
      },
      async applyCatalog(confirmConflicts: boolean): Promise<void> {
        const input = this.catalogImportInput; if (!input) return;
        const generation = this.catalogImportGeneration;
        this.error = null; this.settingsIssue = null;
        try {
          const result = await api.aiCatalogImport({ ...input, apply: true, confirmConflicts });
          if (generation !== this.catalogImportGeneration) return;
          this.catalog = result;
          this.catalogPreview = null; this.catalogImportInput = null; this.savedNotice = true;
        } catch (error) { if (generation === this.catalogImportGeneration) this.settingsFailure(error); }
      },
      async personalProject(source: AiSourceRef): Promise<string | undefined> {
        try { return (await api.aiSettingsRead(source)).projectKey; }
        catch { return undefined; }
      },
      resolveSettings(modelProfileId: string, purpose: AiPurpose, projectKey?: string): AiResolvedInvocation {
        if (!this.settings) throw new Error("invalid-configuration");
        return resolveAiInvocation({ document: aiPublicDocument(this.settings), modelProfileId, purpose, projectKey });
      },
      settingsFailure(error: unknown): void {
        const code = aiErrorCode(error);
        this.settingsIssue = { code };
        if (typeof error === "object" && error) {
          if ("field" in error && typeof error.field === "string") this.settingsIssue.field = error.field;
          if ("source" in error && typeof error.source === "string") this.settingsIssue.source = error.source;
          if ("allowed" in error && (typeof error.allowed === "number" || typeof error.allowed === "string")) this.settingsIssue.allowed = error.allowed;
        }
        this.error = code;
      },
      businessFailure(error: unknown): void {
        this.error = aiErrorCode(error); this.businessError = this.error;
        if (this.businessError === "ai-configuration-changed") {
          // The host also invalidates the choices token. Keep the explanation visible.
          this.contentChoices = null; this.contentEvidenceIds = null; choiceInput = null;
          this.outboundPreview = null; preparedInput = null;
        }
      },
      async writeSettings(input: AiSettingsWriteInput): Promise<boolean> {
        if (this.savingConfig || this.configLoading || this.activeOperationId || this.businessOperationId) return false;
        this.savingConfig = true; this.error = null; this.settingsIssue = null; this.savedNotice = false;
        try {
          const validated = AiSettingsWriteSchema.safeParse(input);
          if (!validated.success) {
            const path = validated.error.issues[0]?.path ?? [];
            this.settingsIssue = { code: "invalid-configuration", field: path.includes("headers") ? "headers" : path.includes("auth") ? "auth" : String(path.at(-1) ?? "") };
            return false;
          }
          if (input.operation === "credential" && input.mode === "persistent" && this.settings?.backend !== "available") throw new Error("secure-backend-unavailable");
          if (validated.data.operation === "preferences" && this.settings) validatePreferences(aiPublicDocument(this.settings), validated.data);
          const result = await api.aiSettingsWrite(validated.data);
          if ("scope" in result) { this.settings = result; this.savedNotice = true; }
          else { this.migrationStatus = result.status; this.settings = await api.aiSettingsRead(); }
          // Even a RAM-only credential update invalidates the prepared destination.
          this.outboundPreview = null;
          this.contentChoices = null;
          this.contentEvidenceIds = null;
          this.outboundConnection = null;
          preparedInput = choiceInput = null;
          return true;
        } catch (error) { this.settingsFailure(error); return false; }
        finally { this.savingConfig = false; }
      },
      /** App initialization reads the main-owned personal settings and provider catalog. */
      init(): Promise<void> {
        if (settingsRead) return settingsRead;
        this.configLoading = true;
        const task = (async () => {
          try {
            this.error = null;
            this.settingsIssue = null;
            this.settings = await api.aiSettingsRead();
            this.catalog = await api.aiCatalogReload();
          } catch (error) { this.settingsFailure(error); }
          finally { this.configLoading = false; }
        })();
        settingsRead = task;
        void task.finally(() => { if (settingsRead === task) settingsRead = null; });
        return task;
      },


      /**
       * 连接测试（任务 2 真探测）：本地护栏（未保存 baseUrl/model 不发 IPC）→
       * ai:test-config 轻量探测——resolve → success；reject（provider 归一化错误）→
       * failure + 可读 error。
       */
      async runAuxiliary(kind: "probe" | "discover", id: string): Promise<void> {
        if (this.activeOperationId) return;
        const operationId = crypto.randomUUID(); this.activeOperationId = operationId;
        this.testing = true; this.testResult = null; this.discovery = null; this.error = null; this.settingsIssue = null;
        try {
          if (kind === "probe") {
            await api.aiConnectionTest({ operationId, modelProfileId: id });
            if (this.activeOperationId === operationId) this.testResult = "success";
          } else {
            const result = await api.aiDiscover({ operationId, connectionId: id });
            if (this.activeOperationId === operationId) this.discovery = result;
          }
        } catch (error) { if (this.activeOperationId === operationId) { this.testResult = "failure"; this.settingsFailure(error); } }
        finally { if (this.activeOperationId === operationId) { this.activeOperationId = null; this.testing = false; } }
      },
      async testConnection(modelProfileId?: string): Promise<void> {
        const id = modelProfileId ?? this.settings?.bindings[0]?.modelProfileId;
        if (!id) { this.testResult = "failure"; this.settingsFailure(new Error("missing-model")); return; }
        await this.runAuxiliary("probe", id);
      },
      async cancelAuxiliary(): Promise<void> {
        const operationId = this.activeOperationId; if (!operationId) return;
        this.activeOperationId = null; this.testing = false; this.testResult = null;
        try { await api.aiCancel({ operationId }); } catch (error) { this.settingsFailure(error); }
      },

      /** Prepare the current API through the trusted host; sending requires a separate confirmation. */
      async fetchSuggestions(caseIdentity?: { caseId: string; scope: string }, basis: Extract<AiPrepareInput['selection']['business'], { purpose: 'assertion-suggestion' }>['basis'] = { kind: 'contract' }, entryIsCurrent: () => boolean = () => true, plan?: ContractReview, draft?: NonNullable<AiPrepareInput["currentDraft"]>, entry?:GenerationEntry): Promise<void> {
        validatedPlan = plan;
        ruleRows = plan ? JSON.parse(JSON.stringify(plan.savedContractRows)) : [];
        this.ruleSelections = {};
        const target = activeTarget(this.settings?.revision ?? null);
        if (!target || getContext().readOnly) {
          this.error = this.businessError = "ai-source-unavailable";
          return;
        }
        const session = target.editor.sessions[target.activeKey]!;
        if (caseIdentity) target.caseIdentity = { ...caseIdentity };
        if (entry) target.caseIdentity={...entry.identity};
        const { workspaceId, groupId, projectId, collectionId, folderIds, apiId } = target.locator;
        const input: AiPrepareInput = {
          selection: { source: target.source, editGeneration: target.generation,
            business: caseIdentity
              ? { purpose: 'assertion-suggestion', target: { collectionId, folderIds, apiId, ...caseIdentity }, basis }
              : { purpose: "case-suggestion", target: { collectionId, folderIds, apiId } } },
          bodySelection: [],
          ...(plan?.review ? { contractReview: plan.review } : {}),
          ...(entry?{generation:entry.task}:{}),
          // The contract plan uses the host's saved source even when it has zero candidates.
          // Only the separate editor actions explicitly ask to overlay current edits.
          ...(plan ? {} : { currentDraft: draft ?? { sourceApiRevision: session.sourceApiRevision,
            contract: JSON.parse(JSON.stringify(session.api.contract)), documentation: session.api.documentation } }),
        };
        const requestGeneration = ++suggestionGeneration;
        clearSuggestions(this);
        this.suggestLoading = true;
        this.error = null;
        this.businessError = null; this.businessPurpose = input.selection.business.purpose;
        this.outboundPreview = null;
        this.businessResult = null;
        this.drawerOpen = true;
        const isCurrent = () => entryIsCurrent() && targetIsCurrent(target, this.settings?.revision ?? null);
        try {
          assistanceIsCurrent = isCurrent;
          const { bodySelection: _body, evidenceSelection: _evidence, choicesId: _choices, ...captureInput } = input;
          const choices = await api.aiInspectChoices({ operation: 'capture', input: captureInput });
          if (requestGeneration !== suggestionGeneration) return;
          if (!isCurrent()) { clearSuggestions(this); return; }
          this.contentChoices = choices; this.contentEvidenceIds = null; choiceInput = input;
          generationEntry=entry;
          input.choicesId = choices.choicesId;
          const prepared = await api.aiPrepareAssistance(input);
          if (requestGeneration !== suggestionGeneration) return;
          if (!isCurrent()) {
            clearSuggestions(this);
            return;
          }
          this.outboundPreview = prepared;
          this.outboundConnection = displayConnection(this.settings, prepared.preview);
          preparedInput = input;
          this.suggestions = null;
          this.selectedIds = [];
          this.drawerOpen = true;
          suggestionTarget = target;
          assistanceIsCurrent = isCurrent;
        } catch (e) {
          if (requestGeneration !== suggestionGeneration) return;
          if (!isCurrent()) {
            clearSuggestions(this);
            return;
          }
          this.businessFailure(e);
        } finally {
          if (requestGeneration === suggestionGeneration) this.suggestLoading = false;
        }
      },

      async prepareAssertions(identity: { caseId: string; scope: string }, basis?: Extract<AiPrepareInput['selection']['business'], { purpose: 'assertion-suggestion' }>['basis']): Promise<void> {
        await this.fetchSuggestions(identity, basis);
      },
      selectAssertionObservation(selection: NonNullable<typeof this.assertionObservation>): void {
        suggestionGeneration++; preparedInput = null; clearSuggestions(this);
        this.assertionObservation = selection;
      },

      async prepareReportAnalysis(input: { source: AiSourceRef; displayed?: unknown; report?: AiReportRef; baseline?: AiReportRef; isCurrent?: () => boolean; locateEvidence?: typeof locateReportEvidence; canLocateEvidence?: typeof canLocateReportEvidence; evidenceSelection?: string[] }): Promise<void> {
        const capturedRoot = getContext().root, revision = this.settings?.revision ?? null;
        const source: AiSourceRef = JSON.parse(JSON.stringify(input.source));
        const sourceVersion = deps.getSourceVersion?.() ?? null;
        const content = JSON.stringify(input.displayed);
        const sameSource = () => !!capturedRoot && getContext().root === capturedRoot && (source.kind === 'online' || !getContext().readOnly)
          && (source.kind !== 'online' || !deps.getSource || samePublicValue(deps.getSource(), source))
          && (deps.getSourceVersion?.() ?? null) === sourceVersion
          && (this.settings?.revision ?? null) === revision && JSON.stringify(input.displayed) === content;
        const current = () => sameSource() && (input.isCurrent?.() ?? true);
        const requestGeneration = ++suggestionGeneration;
        clearSuggestions(this);
        if (!current()) { this.staleReport(); return; }
        reportSourceCurrent = sameSource;
        locateReportEvidence = input.locateEvidence; canLocateReportEvidence = input.canLocateEvidence;
        this.suggestLoading = true; this.error = null; this.outboundPreview = null; this.businessResult = null; this.suggestions = null; this.selectedIds = []; this.drawerOpen = true;
        this.businessError = null; this.businessPurpose = 'report-analysis';
        try {
          const report = input.report ?? { kind: 'current' as const, expectedReportDigest: await aiReportDigest(input.displayed) };
          if (requestGeneration !== suggestionGeneration) return;
          this.reportLocation = report.kind === "online" ? report.location.kind : "local";
          if (!current()) { this.staleReport(); return; }
          const prepared: AiPrepareInput = { selection: { source, editGeneration: 0,
            business: { purpose: 'report-analysis', report, ...(input.baseline ? { baseline: input.baseline } : {}) } }, bodySelection: [], ...(input.evidenceSelection ? { evidenceSelection: [...input.evidenceSelection] } : {}) };
          assistanceIsCurrent = current;
          const { bodySelection: _body, evidenceSelection: _evidence, ...captureInput } = prepared;
          const choices = await api.aiInspectChoices({ operation: 'capture', input: captureInput });
          if (requestGeneration !== suggestionGeneration) return;
          if (!current()) { this.staleReport(); return; }
          this.contentChoices = choices; this.contentEvidenceIds = input.evidenceSelection ? [...input.evidenceSelection] : null; choiceInput = prepared;
          prepared.choicesId = choices.choicesId;
          const suggested = input.evidenceSelection === undefined ? choices.suggestedEvidenceIds : undefined;
          if (suggested && suggested.length < choices.evidence.total) this.contentEvidenceIds = prepared.evidenceSelection = [...suggested];
          let preview;
          for (;;) {
            try {
              preview = await api.aiPrepareAssistance({ ...prepared });
              break;
            } catch (error) {
              if (requestGeneration !== suggestionGeneration) return;
              if (!current()) { this.staleReport(); return; }
              const ids=prepared.evidenceSelection ?? suggested;
              if (!suggested || !ids || ids.length<=1 || !(error instanceof Error) || !error.message.endsWith('context-budget')) throw error;
              this.contentEvidenceIds = prepared.evidenceSelection = ids.slice(0,Math.floor(ids.length/2));
            }
          }
          if (requestGeneration !== suggestionGeneration) return;
          if (!current()) { this.staleReport(); return; }
          const initial = prepared.evidenceSelection === undefined && initialReportSelection(preview.preview);
          if (initial) {
            this.contentEvidenceIds = initial;
            preview = await api.aiPrepareAssistance({ ...prepared, evidenceSelection: initial });
            prepared.evidenceSelection = initial;
          }
          if (requestGeneration !== suggestionGeneration) return;
          if (!current()) { this.staleReport(); return; }
          this.outboundPreview = preview; preparedInput = prepared; assistanceIsCurrent = current; suggestionTarget = null; this.drawerOpen = true;
          this.outboundConnection = displayConnection(this.settings, preview.preview);
          authorisedEvidence = JSON.parse(JSON.stringify(preview.preview.evidence));
        } catch (error) {
          if (requestGeneration === suggestionGeneration) {
            if (!current()) this.staleReport();
            else this.businessFailure(error);
          }
        }
        finally { if (requestGeneration === suggestionGeneration) this.suggestLoading = false; }
      },

      staleReport(): void {
        clearSuggestions(this); preparedInput = null;
        this.suggestLoading = false; this.drawerOpen = true;
        this.businessPurpose = 'report-analysis';
        this.businessError = this.error = 'ai-source-changed';
      },
      reviewCurrent(generation: number): boolean {
        if (generation !== suggestionGeneration) return false;
        if (assistanceIsCurrent?.()) return true;
        if (this.businessPurpose === "report-analysis") this.staleReport();
        return false;
      },
      reviewFailure(error: unknown) {
        if (this.businessPurpose === "report-analysis" && !assistanceIsCurrent?.()) this.staleReport();
        else this.businessFailure(error);
      },
      async contentPage(section: 'evidence' | 'bodies', next = false): Promise<void> {
        const choices = this.contentChoices!, generation = suggestionGeneration;
        try {
          const page = await api.aiReadChoicesPage({ choicesId: choices.choicesId, section, ...(next ? { cursor: choices[section].nextCursor } : {}) });
          if (!this.reviewCurrent(generation)) return;
          this.contentChoices = { ...choices, [section]: page };
        } catch (error) { if (generation === suggestionGeneration) this.reviewFailure(error); }
      },
      clearContentEvidence(): void {
        suggestionGeneration++;
        this.contentEvidenceIds = []; this.outboundPreview = null; preparedInput = null;
        this.error = null; this.businessError = null;
      },
      async toggleContentEvidence(id: string): Promise<void> {
        const choices = this.contentChoices!, generation = ++suggestionGeneration;
        this.outboundPreview = null; preparedInput = null; this.error = null; this.businessError = null;
        try {
          let ids = this.contentEvidenceIds;
          if (ids === null) {
            let page = await api.aiReadChoicesPage({ choicesId: choices.choicesId, section: 'evidence', limit: 50 }) as Extract<AiChoicesPageDto, { section: 'evidence' }>;
            if (!this.reviewCurrent(generation)) return;
            ids = page.items.map(item => item.id);
            while (page.nextCursor) {
              page = await api.aiReadChoicesPage({ choicesId: choices.choicesId, section: 'evidence', limit: 50, cursor: page.nextCursor }) as Extract<AiChoicesPageDto, { section: 'evidence' }>;
              if (!this.reviewCurrent(generation)) return;
              ids.push(...page.items.map(item => item.id));
            }
            const first = await api.aiReadChoicesPage({ choicesId: choices.choicesId, section: 'evidence' }) as Extract<AiChoicesPageDto, { section: 'evidence' }>;
            if (!this.reviewCurrent(generation)) return;
            this.contentChoices = { ...choices, evidence: first };
          }
          if (!this.reviewCurrent(generation)) return;
          this.contentEvidenceIds = ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id];
        } catch (error) { if (generation === suggestionGeneration) this.reviewFailure(error); }
      },
      async toggleContentBody(location: string): Promise<void> {
        const choices = this.contentChoices!, generation = ++suggestionGeneration;
        this.outboundPreview = null; preparedInput = null; this.contentEvidenceIds = this.canSelectContentEvidence ? [] : null; this.error = null; this.businessError = null;
        const bodies = choices.bodySelection.includes(location) ? choices.bodySelection.filter(value => value !== location) : [...choices.bodySelection, location];
        try {
          const changed = await api.aiInspectChoices({ operation: 'bodies', choicesId: choices.choicesId, bodySelection: bodies });
          if (!this.reviewCurrent(generation)) return;
          this.contentChoices = changed; choiceInput = { ...choiceInput!, bodySelection: [...changed.bodySelection], choicesId: changed.choicesId };
        } catch (error) { if (generation === suggestionGeneration) this.reviewFailure(error); }
      },
      async excludeFields(fields: string[]): Promise<void> {
        if (this.businessOperationId || !this.outboundPreview || !choiceInput || !this.contentChoices) return;
        choiceInput = { ...choiceInput, excludeFields: [...fields] };
        await this.repreviewContent();
      },
      async selectInvocationModel(modelProfileId: string): Promise<void> {
        const previous = this.contentChoices;
        if (!previous || !choiceInput || this.businessOperationId || this.suggestLoading ||
            !this.settings?.models.some(m => m.id === modelProfileId) || previous.destination.modelProfileId === modelProfileId) return;
        const generation = ++suggestionGeneration;
        const { bodySelection: _body, evidenceSelection: _evidence, choicesId: _id, ...base } = choiceInput;
        const input = { ...base, modelProfileId };
        this.outboundPreview = null;
        this.outboundConnection = null;
        this.contentChoices = null;
        preparedInput = null;
        this.error = this.businessError = null;
        this.suggestLoading = true;
        try {
          if (!this.reviewCurrent(generation)) return;
          let choices = await api.aiInspectChoices({ operation: "capture", input });
          if (!this.reviewCurrent(generation)) return;
          if (previous.bodySelection.length) {
            choices = await api.aiInspectChoices({ operation: "bodies", choicesId: choices.choicesId, bodySelection: [...previous.bodySelection] });
            if (!this.reviewCurrent(generation)) return;
          }
          this.contentChoices = choices;
          choiceInput = { ...input, bodySelection: [...choices.bodySelection], choicesId: choices.choicesId };
        } catch (error) { if (generation === suggestionGeneration) this.reviewFailure(error); }
        finally { if (generation === suggestionGeneration) this.suggestLoading = false; }
      },
      async repreviewContent(): Promise<void> {
        const choices = this.contentChoices!, generation = ++suggestionGeneration;
        this.outboundPreview = null; preparedInput = null; this.error = null; this.businessError = null; this.suggestLoading = true;
        const input: AiPrepareInput = { ...choiceInput!, choicesId: choices.choicesId, bodySelection: [...choices.bodySelection], ...(this.contentEvidenceIds === null ? {} : { evidenceSelection: [...this.contentEvidenceIds] }) };
        try {
          const prepared = await api.aiPrepareAssistance(input);
          if (!this.reviewCurrent(generation)) return;
          this.outboundPreview = prepared; preparedInput = input;
          authorisedEvidence = JSON.parse(JSON.stringify(prepared.preview.evidence));
          this.outboundConnection = displayConnection(this.settings, prepared.preview);
        } catch (error) { if (generation === suggestionGeneration) this.reviewFailure(error); }
        finally { if (generation === suggestionGeneration) this.suggestLoading = false; }
      },

      async confirmAssistance(): Promise<void> {
        const prepared = this.outboundPreview, current = assistanceIsCurrent, input = preparedInput;
        if (!prepared || !current || !input || this.businessOperationId) return;
        if (!current()) { if (this.businessPurpose === "report-analysis") this.staleReport(); else clearSuggestions(this); return; }
        const requestGeneration = suggestionGeneration;
        const operationId = crypto.randomUUID();
        this.businessOperationId = operationId; this.businessProgress = null;
        const startedAt = performance.now(); this.businessElapsedMs = 0;
        const elapsed = setInterval(() => { this.businessElapsedMs = Math.max(0, Math.floor(performance.now() - startedAt)); }, 100);
        const unsubscribe = api.onAiProgress(progress => {
          if (this.businessOperationId === operationId && progress.operationId === operationId
            && current()) this.businessProgress = structuredClone(progress);
        });
        let subscribed = true;
        const cleanup = () => { if (subscribed) { subscribed = false; unsubscribe(); clearInterval(elapsed); this.businessElapsedMs = Math.max(0, Math.floor(performance.now() - startedAt)); } };
        releaseBusinessProgress = cleanup;
        this.suggestLoading = true; this.error = null; this.businessError = null;
        try {
          const result = await api.aiStart({ previewId: prepared.previewId, operationId, selection: input.selection });
          if (requestGeneration !== suggestionGeneration) return;
          if (!current()) { if (this.businessPurpose === "report-analysis") this.staleReport(); else clearSuggestions(this); return; }
          if (result.purpose !== input.selection.business.purpose || result.bindingId !== prepared.preview.source.bindingId
            || !samePublicValue(result.source, prepared.preview.source)) {
            clearSuggestions(this); this.businessFailure(new Error('ai-result-binding-changed')); return;
          }
          if (result.purpose === 'case-suggestion' && input.selection.source.kind === "online"
            && result.cases.some(row => row.preOperations.length || row.postOperations.length)) {
            const allowed = await onlineScriptAccess(api, input.selection.source);
            if (requestGeneration !== suggestionGeneration) return;
            if (!current()) { clearSuggestions(this); return; }
            this.onlineScripts = allowed;
          }
          this.businessResult = result;
          this.suggestions = result.purpose === 'case-suggestion' ? result.cases.map(candidate => structuredClone(candidate)) : null;
          this.selectedIds = []; this.outboundPreview = null; preparedInput = null;
        } catch (error) {
          if (requestGeneration === suggestionGeneration) {
            this.reviewFailure(error);
            // Main consumes the preview on start. A denied or failed send requires a fresh review.
            this.outboundPreview = null; preparedInput = null;
          }
        }
        finally {
          cleanup();
          if (releaseBusinessProgress === cleanup) releaseBusinessProgress = null;
          if (this.businessOperationId === operationId) this.businessOperationId = null;
          if (requestGeneration === suggestionGeneration) this.suggestLoading = false;
        }
      },

      async cancelAssistance(): Promise<void> {
        const operationId = this.businessOperationId;
        this.businessOperationId = null;
        suggestionGeneration++; this.suggestLoading = false;
        releaseBusinessProgress?.(); releaseBusinessProgress = null;
        preparedInput = null; clearSuggestions(this);
        if (operationId) {
          const generation = suggestionGeneration;
          try { await api.aiCancel({ operationId }); }
          catch (error) { if (generation === suggestionGeneration) this.businessFailure(error); }
        }
      },

      dispose(): void { void this.cancelAssistance(); },

      canLocateEvidence(id: string, index?:number): boolean {
        if (this.businessResult?.purpose !== 'report-analysis' || !assistanceIsCurrent?.() || !locateReportEvidence) return false;
        const evidence = authorisedEvidence.find(item => item.id === id);
        return !!evidence && !!canLocateReportEvidence?.(evidence, authorisedEvidence, index);
      },
      // Capture while the evidence owner is still mounted. Only an actual
      // navigation away from it may detach an already completed analysis.
      rememberAnalysisReturn(id: string, captureAccess: (source: AiSourceRef, reports: AiReportRef[]) => () => boolean, index?: number) {
        const result = this.businessResult, choicesId = this.contentChoices?.choicesId;
        const selection = choiceInput?.selection, sourceCurrent = reportSourceCurrent, generation = suggestionGeneration;
        if (!this.canLocateEvidence(id, index) || result?.purpose !== "report-analysis" || !choicesId || !sourceCurrent ||
            selection?.business.purpose !== "report-analysis") return;
        const { report, baseline } = selection.business;
        const access = captureAccess(selection.source, baseline ? [report, baseline] : [report]);
        const current = () => generation === suggestionGeneration && result === this.businessResult &&
          choicesId === this.contentChoices?.choicesId && access() && sourceCurrent();
        if (!current()) return;
        return { access: current, depart: () => {
          if (!current()) return false;
          analysisReturn = { evidenceId: id, current };
          return true;
        } };
      },
      interruptAnalysisReturn() { returnRequest++; },
      async returnToAnalysis(stillHere: () => boolean = () => true) {
        const result = this.businessResult, visit = analysisReturn, generation = suggestionGeneration;
        if (result?.purpose !== "report-analysis") return;
        const choicesId = choiceInput?.choicesId;
        const current = () => choicesId === this.contentChoices?.choicesId &&
          (visit ? visit.current() : !!assistanceIsCurrent?.());
        if (!choicesId || !current()) { this.staleReport(); return; }
        const request = ++returnRequest;
        let verified = false;
        try {
          // The original host catalog rechecks owner, project, permissions,
          // settings and every report digest. It cannot start an AI operation.
          const page = await api.aiReadChoicesPage({ choicesId, section: "evidence", limit: 1 });
          verified = page.choicesId === choicesId && page.section === "evidence";
        } catch { /* A removed report or revoked grant must stay inaccessible. */ }
        if (request !== returnRequest || generation !== suggestionGeneration || analysisReturn !== visit ||
            this.businessResult !== result || !stillHere()) return;
        if (!verified || !current()) { this.staleReport(); return; }
        this.returnedEvidenceId = visit && !assistanceIsCurrent?.() ? visit.evidenceId : "";
        this.drawerOpen = true;
      },

      locateEvidence(id: string, index?:number): void {
        if (!this.canLocateEvidence(id,index)) return;
        const evidence = authorisedEvidence.find(item => item.id === id)!;
        locateReportEvidence?.(JSON.parse(JSON.stringify(evidence)), authorisedEvidence, index);
      },

      exportAnalysis(): { filename: string; content: string } | null {
        const result = this.businessResult;
        if (result?.purpose !== 'report-analysis') return null;
        const t = (key: string) => String(initI18n().i18n.global.t(key));
        const lines = [result.label, `${t('ai.model')}: ${result.model.modelId} (${result.model.profileId})`,
          `${t('ai.connectionIdentity')}: ${result.model.connectionId}${this.outboundConnection?.id === result.model.connectionId ? ` · ${this.outboundConnection.name}` : ''}`,
          `${t('ai.generatedAt')}: ${new Date(result.generatedAt).toISOString()} (${result.timeZone})`];
        for (const section of aiSourceSections(result.source, t)) lines.push(section.label, ...section.rows.map(row => `${row.label}: ${row.value}`));
        lines.push('', t('ai.conclusion'), result.analysis.conclusion, '', t('ai.observedFacts'));
        for (const fact of aiProgramFacts(result.evidence, result.analysis.observedFacts)) {
          lines.push(aiFactTitle(fact, t), ...aiFactRows(fact, t).map(row => `${row.label}: ${row.value}`));
        }
        lines.push(`${t('ai.modelReferences')}: ${result.analysis.observedFacts.map(fact => fact.id).join(', ') || t('ai.none')}`);
        lines.push('', t('ai.possibleCauses'), ...result.analysis.possibleCauses.map(cause => `${cause.text} (${t('ai.possibleOnly')}; ${cause.evidenceIds.join(', ')})`),
          '', t('ai.checks'), ...result.analysis.checks.map(check => `${check.text} (${check.evidenceIds.join(', ')})`), '', t('ai.limitations'), ...result.analysis.limitations, t('ai.bodyOmitted'));
        return { filename: `ai-analysis-${Date.parse(result.generatedAt)}.txt`, content: lines.join('\n') };
      },

      toggleSelect(id: string): void {
        const index = this.selectedIds.indexOf(id);
        if (index >= 0) this.selectedIds.splice(index, 1);
        else this.selectedIds.push(id);
      },

      async adoptReviewed(): Promise<number> {
        const target = suggestionTarget;
        if (!target || !this.canAdopt) return 0;
        const plan = validatedPlan;
        if (plan?.validate) {
          if (!await plan.validate()) {
            if (target === suggestionTarget) {
              this.businessError = "ai-source-changed";
              this.suggestions = null; this.selectedIds = [];
            }
            return 0;
          }
          if (target !== suggestionTarget || plan !== validatedPlan || !this.canAdopt) return 0;
        }
        if (target.source.kind !== "online" || !this.includedScripts.length) return this.adopt();
        this.checkingScripts = true;
        try {
          const allowed = await onlineScriptAccess(api, target.source);
          if (target !== suggestionTarget) return 0;
          if (!allowed) {
            this.onlineScripts = false; this.includedScripts = [];
            return 0;
          }
          checkedOnlineScripts = true;
          return this.adopt();
        } finally { checkedOnlineScripts = false; this.checkingScripts = false; }
      },

      priorGenerationValue(field:string) {
        const editor=currentEditor(),item=assertionTarget();
        if(!editor.api||!item||!assistanceIsCurrent?.())return;
        return previousGenerationValue(editor.api.contract,item,field);
      },
      async adoptGeneration(rows:GenerationRow[], createDataset?:(data:ReturnType<typeof materialize>)=>Promise<boolean>):Promise<boolean> {
        const target=suggestionTarget, info=this.businessResult?.generation, editor=currentEditor(), item=assertionTarget();
        if(!target||!info||!generationEntry||!item||!editor.api||!assistanceIsCurrent?.()
          ||!samePublicValue(info.task,generationEntry.task)||!targetIsCurrent(target,this.settings?.revision??null))return false;
        if(info.task.kind==="dataset"){
          if(!createDataset||!await createDataset(materialize(info,rows)))return false;
        }else{
          const draft=applyGeneration(editor.api.contract,item,info,rows,generationEntry.getDataset());
          const saved=(JSON.parse(editor.snapshot) as {cases:ApiTestCase[]}).cases.find(c=>c.id===item.id&&c.scope===item.scope);
          const receipt={...adoptionRow(draft,saved),beforeCase:JSON.parse(JSON.stringify(item))};
          editor.api.cases.splice(editor.api.cases.indexOf(item),1,draft);
          this.adoptions[target.activeKey]={key:target.activeKey,generation:target.generation,rows:[receipt]};
        }
        if(suggestionTarget===target)clearSuggestions(this);
        return true;
      },
      undoAdoption(): boolean {
        const editor = currentEditor();
        if (!this.canUndo || !editor.api || !editor.activeKey) return false;
        for (const row of this.adoption) {
          const index = editor.api.cases.findIndex(item => item.id === row.caseId && item.scope === row.scope);
          if(row.beforeCase)editor.api.cases.splice(index,1,JSON.parse(JSON.stringify(row.beforeCase)));
          else if (row.previous) editor.api.cases[index]!.assertions = JSON.parse(JSON.stringify(row.previous));
          else editor.api.cases.splice(index, 1);
        }
        delete this.adoptions[editor.activeKey];
        return true;
      },

      async saveAdoption(available: () => boolean): Promise<void> {
        const editor = currentEditor(), key = editor.activeKey;
        if (!key || this.savingAdoption || !available()) return;
        const receipt = this.adoptions[key];
        if (!receipt || receipt.rows.some(row => row.previous)) return;
        this.savingAdoption = true;
        try {
          for (const row of receipt.rows) {
            if (currentEditor() !== editor || editor.activeKey !== key || getContext().readOnly ||
                !available() || receipt !== this.adoptions[key]) return;
            const state = this.adoption.find(item => item.caseId === row.caseId)?.state;
            if (state !== "pending" && state !== "failed") continue;
            row.failed = false;
            try {
              await editor.saveCaseDraft({ caseId: row.caseId, scope: row.scope });
            } catch {
              // Stop on uncertain writes and conflicts. The ordinary project feedback still owns resolution.
              row.failed = true;
              break;
            }
          }
        } finally { this.savingAdoption = false; }
      },

      /**
       * 采用勾选建议（裁定③）：并入 editor.api.cases（id 沿用 core 本地生成的 ULID——
       * 不信任 AI 生成 id 的边界由 core suggestCases 兜住），清空建议与勾选并关抽屉；
       * **不自动保存**——dirty 点亮，落盘由用户显式触发既有保存链路。未加载接口 /
       * 未勾选时为空操作（返回 0）。
       */
      adopt(): number {
        const target = currentEditor().api;
        if (getContext().readOnly || !target || (this.suggestions === null && this.businessResult?.purpose !== 'assertion-suggestion') || this.selectedIds.length === 0) return 0;
        if (!suggestionTarget || !assistanceIsCurrent?.() || !targetIsCurrent(suggestionTarget, this.settings?.revision ?? null)) {
          clearSuggestions(this);
          return 0;
        }
        const selected = new Set(this.selectedIds);
        const receipt: Adoption = { key: suggestionTarget.activeKey, generation: suggestionTarget.generation, rows: [] };
        let count = 0;
        if (this.businessResult?.purpose === 'assertion-suggestion') {
          const testCase = assertionTarget();
          if (!testCase) return 0;
          const previous = testCase.assertions;
          const merged = mergeAssertions(previous, this.businessResult.assertions.map(item => item.assertion).filter(item => selected.has(item.id)), this.replacements);
          if (!merged.count || merged.next.length > 256) return 0;
          const saved = (JSON.parse(currentEditor().snapshot) as { cases: ApiTestCase[] }).cases.find(item => item.id === testCase.id && item.scope === testCase.scope);
          testCase.assertions = JSON.parse(JSON.stringify(merged.next));
          receipt.rows.push(adoptionRow(testCase, saved, previous));
          count = merged.count;
        }
        const scripts = (deps.canEditScripts?.() ?? true) && (suggestionTarget.source.kind !== "online" || checkedOnlineScripts)
          ? this.includedScripts.filter(key => this.reviewedScripts.includes(key)) : [];
        for (const row of this.suggestions ?? []) {
          if (!selected.has(row.id) || target.cases.some(c => c.id === row.id)) continue;
          const draft = mergedCase(row, this.ruleSelections[row.id], scripts);
          if (overlap(draft) === "duplicate") continue;
          target.cases.push(draft);
          receipt.rows.push(adoptionRow(draft, undefined));
          count += 1;
        }
        if (count) this.adoptions[receipt.key] = receipt;
        const first = receipt.rows[0];
        clearSuggestions(this);
        if (first && !first.previous) deps.onAdoptCases?.({ caseId: first.caseId, scope: first.scope });
        return count;
      },

      /** 关闭/丢弃（零落盘）：建议与勾选清空、抽屉关闭，editor 不动。 */
      dismissSuggestions(): void {
        void this.cancelAssistance();
      },
    },
  })(createPinia());
}

export type AiStore = ReturnType<typeof createAiStore>;

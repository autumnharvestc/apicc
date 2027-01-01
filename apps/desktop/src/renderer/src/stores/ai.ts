import type { AiTask } from "../ai/routing.js";
import { createPinia, defineStore } from "pinia";
import { resolveAiInvocation } from "@apitern/core/ai/config";
import type { AiSuggestedCase, AiConfigDocument, AiResolvedInvocation, AiPurpose, AiEvidence } from "@apitern/core";
import type { ApiccApi } from "../../../shared/types.js";
import type { ApiLocator } from "../../../shared/locations.js";
import type { useEditorStore } from "./editor.js";
import { AiSettingsWriteSchema, type AiSettingsWriteInput, type AiSettingsView, type AiCatalogDto, type AiDiscoverResultDto, type AiCatalogImportInput, type AiMigrationResultDto, type AiPrepareInput, type AiContextPreviewDto, type AiProgressDto, type AiBusinessResultDto, type AiSourceRef, type AiReportRef, type AiChoicesDto, type AiChoicesPageDto } from "../../../shared/ai/contract.js";
import { aiReportDigest } from '../../../shared/ai/reportDigest.js';
import { aiSourceSections } from '../ai/presentation.js';
import { appendReportExport } from '../ai/analysisReading.js';
import { reportPriority } from '../../../shared/ai/reportPriority.js';
import { initI18n } from '../i18n/bridge.js';
import { validatePreferences } from "../../../shared/ai/modelChanges.js";
import { requestInputKey, type ApiTestCase, type ContractRow } from "@apitern/core/schema";
import { adoptionRow, adoptionRows, onlineScriptAccess, reviewedCase, type Adoption } from "../ai/adoption.js";
import { mergeAssertions, reviewAssertion } from "../ai/assertionReview.js";
import { caseIssue, type CaseIssue } from "../ai/caseReview.js";
import { caseDisplayParameters } from "../ai/caseParameters.js";
import { withoutAuthentication } from "../ai/contractDifferences.js";

type Editor = ReturnType<typeof useEditorStore>;
type ContractReview = { savedContractRows: ContractRow[]; review?: string; labels?: string[]; validate?: () => Promise<boolean> };
type RuleSelection = { index: number; keepAssertions: boolean; disableAuth?: boolean };
import {applyGeneration, previousGenerationValue, materialize, type GenerationRow, type GenerationEdits, type GenerationTask} from "../../../shared/ai/generation.js";
import type { DatasetAsset } from "@apitern/core";
type GenerationEntry={task:GenerationTask;identity:{caseId:string;scope:string};getDataset:()=>DatasetAsset|undefined};
export interface AiDisplayConnection { id: string; name: string; revision: number; providerId?: string; displayName?: string }
// Keep an explicit selection untouched. Only narrow a successfully inspected report.
function initialReportSelection(preview: AiContextPreviewDto): string[] | undefined {
  const max = Math.min(preview.budgets?.evidenceCount ?? 200, 200);
  if (!max || !preview.evidence || preview.evidence.length <= max) return;
  const priority = (item: AiContextPreviewDto['evidence'][number]) => {
    const row=item.value as { passed?:boolean; visitRecovered?:boolean; skipped?:boolean; failed?:number; caseFailures?:number; observation?:{requests?:{failed?:number}} }|null;
    const rank=reportPriority(item.kind,item.state,!!(row?.failed||row?.caseFailures||row?.observation?.requests?.failed));
    if(rank!==undefined)return rank;
    if (item.kind === 'case-outcome' && row?.passed === false && !row.skipped && !row.visitRecovered) return 1;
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
  apiRevision: string;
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
  beforeReviewWrite?: (target: Pick<SuggestionTarget, "locator" | "source"> & { apiRevision?: string; datasetId?: string }) => Promise<boolean>;
  beforeAdoptCases?: () => Promise<boolean>;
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
  const caseContract = () => {
    const owner = currentEditor();
    const saved = owner.snapshot ? JSON.parse(owner.snapshot) as { contract?: import("@apitern/core/schema").ApiContract } : undefined;
    return saved?.contract ?? owner.api?.contract;
  };
  const overlap = (candidate: ApiTestCase, previous: ApiTestCase[] = [], contract = caseContract()) => {
    const asset = currentEditor().api;
    if (!asset) return "";
    const wire = (item: ApiTestCase) => {
      const request = item.requestOverride ?? (contract ?? asset.contract).request;
      return request.protocol === "http" ? requestInputKey(request) : JSON.stringify(request);
    };
    const inputs = (item: ApiTestCase) => JSON.stringify([wire(item), Object.entries(item.parameters).sort(([a],[b]) => a.localeCompare(b)), item.dataDriver, item.requestSettingsOverride]);
    const behavior = (item: ApiTestCase) => [item.scope, item.assertions.map(({ id, match = "first", ...rest }) => ({ match, ...rest })),
      item.preOperations.map(op => op.content), item.postOperations.map(op => op.content), item.extractors ?? []];
    const key = inputs(candidate);
    const same = [...asset.cases, ...previous].filter(c => inputs(c) === key);
    if (same.some(c => samePublicValue(behavior(c), behavior(candidate)))) return "duplicate";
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
  let resumeTask: (() => void) | undefined;
  let resumeRevision: (() => void) | undefined;
  let retainedEvidence: string[] | null = null;
  let retainedRequest: AiPrepareInput | null = null;
  let datasetSource: Pick<SuggestionTarget, "locator" | "source"> | null = null;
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
  const detached = new Map<string, () => void>();
  let assistanceIsCurrent: (() => boolean) | null = null;
  let reportSourceCurrent: (() => boolean) | undefined;
  // An implicit "all" still belongs to the exact evidence shown on entry.
  // A fresh choice ticket cannot replace the report underneath that selection.
  let reportSelectionProof: { current: string; baseline?: string } | undefined;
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
      apiRevision: session.sourceApiRevision,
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
      && current.apiRevision === target.apiRevision
      && sameLocator(current.locator, target.locator);
  };
  const clearSuggestions = (state: { suggestions: AiSuggestedCase[] | null; selectedIds: string[]; drawerOpen: boolean; outboundPreview: unknown; businessResult: AiBusinessResultDto | null; contentChoices: AiChoicesDto | null; reviewedScripts: string[]; includedScripts: string[]; replacements: string[]; onlineScripts: boolean; returnedEvidenceId: string }): void => {
    resumeRevision = undefined;
    retainedRequest = null;
    datasetSource = null;
    retainedEvidence = null;
    assistanceIsCurrent = null;
    preparedInput = null;
    authorisedEvidence = [];
    Object.assign(state, { instruction: "", invocationModel: undefined, taskSettings: undefined, stoppedReview: false,
      reportReturnHost: undefined, nativeReportOwner: undefined,
      lastPreview: null, contentEvidenceIds: null, requestedTask: undefined, businessProgress:null,
      outboundConnection: null, fieldsDirty: false, userEdited: false });
    reportSourceCurrent = undefined;
    reportSelectionProof = undefined;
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
      stoppedReview: false,
      taskSettings: undefined as AiTask | undefined,
      requestedTask: undefined as AiTask | undefined,
      invocationModel: undefined as string | undefined,
      instruction: "",
      fieldsDirty: false,
      userEdited: false,
      lastPreview: null as AiContextPreviewDto | null,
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
      probeEmpty: false,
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
      reportReturnHost: undefined as "native" | undefined,
      nativeReportOwner: undefined as string | undefined,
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
      generationDataset(state) { return state.drawerOpen && state.requestedTask==="bind" ? generationEntry?.getDataset() : undefined; },
      extractionContract(state) {
        if (!state.drawerOpen || state.requestedTask !== "extract" || generationEntry?.task.kind !== "extract" || !assistanceIsCurrent?.()) return;
        return choiceInput?.currentDraft?.contract ?? currentEditor().api?.contract;
      },
      reviewApi(state) { return state.drawerOpen && state.businessPurpose !== "report-analysis" && !datasetSource ? currentEditor().api : null; },
      canResumeStopped(state): boolean {
        return state.stoppedReview && !state.drawerOpen && !state.suggestLoading &&
          !!choiceInput && !!assistanceIsCurrent?.();
      },
      reviewRequest(state) {
        if (!state.drawerOpen || state.businessPurpose==="report-analysis" || datasetSource) return;
        const owner=currentEditor(), snapshot=owner.snapshot && JSON.parse(owner.snapshot) as {contract?:{request?:import("@apitern/core").ApiRequest}};
        return { current:choiceInput?.currentDraft?.contract.request ?? owner.api?.contract.request,
          saved:snapshot ? snapshot.contract?.request : undefined };
      },
      reviewTarget(state) { return state.drawerOpen && state.businessPurpose !== "report-analysis" ? assertionTarget() : undefined; },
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
      caseEdits(state): Record<string, boolean> {
        // The result is the original host reply. The editable rows are independent structured clones.
        const originals = state.businessResult?.purpose === "case-suggestion" ? state.businessResult.cases : [];
        return Object.fromEntries((state.suggestions ?? []).map(row => {
          const original = originals.find(c => c.id === row.id);
          return [row.id, !!state.ruleSelections[row.id] || !!original && !samePublicValue(original, row)];
        }));
      },
      caseIssues(state): Record<string, CaseIssue | undefined> {
        if (!state.suggestions) return {};
        const contract = caseContract();
        const scripts = this.scriptsAllowed ? state.includedScripts.filter(key => state.reviewedScripts.includes(key)) : [];
        return Object.fromEntries(state.suggestions.map(row => {
          const pick = state.ruleSelections[row.id];
          const issue: CaseIssue | undefined = pick && (!ruleRows[pick.index] || ruleRows[pick.index]!.duplicate)
            ? { kind: "override" } : !contract ? { kind: "structure" }
              : caseIssue(mergedCase(row, pick, scripts), contract);
          return [row.id, issue];
        }));
      },
      caseOverlap(state): Record<string, string> {
        if (!state.suggestions?.length) return {};
        const contract = caseContract();
        const scripts = this.scriptsAllowed ? state.includedScripts.filter(key => state.reviewedScripts.includes(key)) : [];
        const list = (state.suggestions ?? []).map(row => mergedCase(row, state.ruleSelections[row.id], scripts));
        const selected = new Set(state.selectedIds);
        // Preserve a stable first choice for an already-selected pair; compare other rows to every active choice.
        return Object.fromEntries(list.map((c, index) =>
          [c.id, overlap(c, list.filter((row, i) => selected.has(row.id) && (!selected.has(c.id) || i < index)), contract)]));
      },
      canAdopt(state): boolean {
        return !getContext().readOnly
          && !state.checkingScripts && !state.savingAdoption
          && currentEditor().api !== null
          && (state.suggestions !== null || state.businessResult?.purpose === 'assertion-suggestion')
          && state.selectedIds.length > 0
          && new Set(state.selectedIds).size === state.selectedIds.length
          && (!state.suggestions || state.selectedIds.every(id => {
            return state.suggestions!.filter(item => item.id === id).length === 1
              && !this.caseIssues[id] && this.caseOverlap[id] !== "duplicate"
              && !currentEditor().api?.cases.some(item=>item.id===id);
          }))
          && (state.businessResult?.purpose!=="assertion-suggestion" ||
            state.selectedIds.every(id=>{
              const review=this.assertionReviews[id];
              return review && !review.duplicate && !review.blocked &&
                (!review.conflicts.length || state.replacements.includes(id));
            }))
          && suggestionTarget !== null && !!assistanceIsCurrent?.()
          && targetIsCurrent(suggestionTarget, state.settings?.revision ?? null);
      },
    },
    actions: {
      openTaskSettings(task: AiTask, back: () => void) {
        if (this.businessOperationId || this.configDialogOpen) return;
        resumeTask = back;
        this.taskSettings = task;
        this.configDialogOpen = true;
      },
      forgetTaskSettings() { this.taskSettings = undefined; resumeTask = undefined; },
      finishTaskSettings() {
        const back = resumeTask;
        this.forgetTaskSettings();
        back?.();
      },
      suspendForSettings(check: () => boolean) {
        if (this.suggestLoading || this.businessOperationId || this.businessResult || !this.drawerOpen) return;
        const ticket = ++suggestionGeneration;
        retainedRequest = choiceInput;
        retainedEvidence = this.contentEvidenceIds && [...this.contentEvidenceIds];
        this.outboundPreview = null; preparedInput = null;
        this.openTaskSettings(this.requestedTask ?? this.businessPurpose, () => {
          if (ticket !== suggestionGeneration) return;
          if (!check()) { this.dismissSuggestions(); return; }
          resumeRevision?.();
          if (!assistanceIsCurrent?.() || !retainedRequest) {
            clearSuggestions(this); this.drawerOpen = true; this.businessFailure(new Error("ai-source-changed")); return;
          }
          choiceInput = retainedRequest;
          this.contentEvidenceIds = retainedEvidence;
          retainedRequest = null; retainedEvidence = null;
          this.drawerOpen = true;
          const chosen = this.invocationModel;
          if (chosen && !this.settings?.models.some(m => m.id === chosen)) {
            this.contentChoices = null;
            this.businessFailure(new Error("missing-model"));
            return;
          }
          void this.refreshPreparation();
        });
        this.drawerOpen = false;
      },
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
      resolveSettings(modelProfileId: string, purpose: AiPurpose, projectKey?: string, task?: AiTask): AiResolvedInvocation {
        if (!this.settings) throw new Error("invalid-configuration");
        return resolveAiInvocation({ document: aiPublicDocument(this.settings), modelProfileId, purpose, projectKey, task });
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
          this.requestedTask = undefined;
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


      async runAuxiliary(kind: "probe" | "discover" | "connection", id: string): Promise<void> {
        if (this.activeOperationId || this.savingConfig || this.configLoading) return;
        const operationId = crypto.randomUUID(), expectedRevision = this.settings?.revision;
        this.activeOperationId = operationId;
        this.testing = true; this.testResult = null; this.discovery = null; this.probeEmpty = false; this.error = null; this.settingsIssue = null;
        const current = () => this.activeOperationId === operationId && this.settings?.revision === expectedRevision;
        try {
          if (kind === "probe") {
            await api.aiConnectionTest({ operationId, modelProfileId: id, expectedRevision });
            if (current()) this.testResult = "success";
          } else {
            const result = await api.aiDiscover({ operationId, connectionId: id, expectedRevision, ...(kind === "connection" ? { probe: true as const } : {}) });
            if (!current()) return;
            if (kind === "discover") this.discovery = result;
            else if (result.status !== "available") throw new Error("ai-directory-unavailable");
            else { this.testResult = "success"; this.probeEmpty = result.reason === "empty-directory"; }
          }
        } catch (error) { if (current()) { this.testResult = "failure"; this.settingsFailure(error); } }
        finally { if (this.activeOperationId === operationId) { this.activeOperationId = null; this.testing = false; } }
      },
      async testConnection(modelProfileId?: string): Promise<void> {
        if (!modelProfileId) { this.testResult = "failure"; this.settingsFailure(new Error("missing-model")); return; }
        await this.runAuxiliary("probe", modelProfileId);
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
        const contractCase=caseIdentity && basis.kind==="contract" ? session.api.cases.find(row=>
          row.id===caseIdentity.caseId && row.scope===caseIdentity.scope) : undefined;
        const assertionContract=contractCase ? JSON.parse(session.snapshot).contract : undefined;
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
            contract: JSON.parse(JSON.stringify(contractCase?.requestOverride
              ? {...assertionContract,request:contractCase.requestOverride} : assertionContract ?? session.api.contract)), documentation: session.api.documentation,
            ...(contractCase ? {assertionCase: JSON.parse(JSON.stringify({id:contractCase.id, scope:contractCase.scope,
              name:contractCase.name, parameters:contractCase.parameters, assertions:contractCase.assertions})),
              requestCase:{caseId:contractCase.id, scope:contractCase.scope, override:!!contractCase.requestOverride}} : {}) } }),
        };
        const requestGeneration = ++suggestionGeneration;
        clearSuggestions(this);
        this.suggestLoading = true;
        this.error = null;
        this.businessError = null; this.businessPurpose = input.selection.business.purpose;
        this.outboundPreview = null;
        this.businessResult = null;
        this.drawerOpen = true;
        suggestionTarget = target;
        generationEntry = entry;
        choiceInput = input;
        this.requestedTask = entry?.task.kind ?? this.businessPurpose;
        resumeRevision = () => { target.settingsRevision = this.settings?.revision ?? null; };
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

      async prepareDataset(locator: ApiLocator, source: AiSourceRef, current: () => boolean) {
        if (this.suggestLoading || this.businessOperationId || !current() || getContext().readOnly) return;
        suggestionGeneration++; clearSuggestions(this);
        const {collectionId, folderIds, apiId} = locator;
        const sourceVersion=deps.getSourceVersion?.();
        let revision=this.settings?.revision;
        resumeRevision=()=>{revision=this.settings?.revision;};
        choiceInput={ selection:{source:JSON.parse(JSON.stringify(source)),editGeneration:0,
          business:{purpose:"case-suggestion", target:{collectionId, folderIds:[...folderIds], apiId}}},
          bodySelection:[],generation:{kind:"dataset"} };
        assistanceIsCurrent=()=>current() && !getContext().readOnly && sourceVersion===deps.getSourceVersion?.()
          && revision===this.settings?.revision;
        datasetSource={locator: JSON.parse(JSON.stringify(locator)), source: JSON.parse(JSON.stringify(source))};
        this.businessPurpose="case-suggestion"; this.requestedTask="dataset"; this.drawerOpen=true;
        await this.refreshPreparation();
      },
      async prepareAssertions(identity: { caseId: string; scope: string }, basis?: Extract<AiPrepareInput['selection']['business'], { purpose: 'assertion-suggestion' }>['basis']): Promise<void> {
        await this.fetchSuggestions(identity, basis);
      },
      selectAssertionObservation(selection: NonNullable<typeof this.assertionObservation>): void {
        suggestionGeneration++; preparedInput = null; clearSuggestions(this);
        this.assertionObservation = selection;
      },

      async prepareReportAnalysis(input: { source: AiSourceRef; displayed?: unknown; report?: AiReportRef; baseline?: AiReportRef; location?: "local" | "agent"; nativeReportOwner?: string; isCurrent?: () => boolean; locateEvidence?: typeof locateReportEvidence; canLocateEvidence?: typeof canLocateReportEvidence; evidenceSelection?: string[] }): Promise<void> {
        const capturedRoot = getContext().root;
        let revision = this.settings?.revision ?? null;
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
        if (input.nativeReportOwner) {
          this.reportReturnHost = "native";
          this.nativeReportOwner = input.nativeReportOwner;
        }
        this.requestedTask = 'report-analysis';
        resumeRevision = () => { revision = this.settings?.revision ?? null; };
        locateReportEvidence = input.locateEvidence; canLocateReportEvidence = input.canLocateEvidence;
        this.suggestLoading = true; this.error = null; this.outboundPreview = null; this.businessResult = null; this.suggestions = null; this.selectedIds = []; this.drawerOpen = true;
        this.businessError = null; this.businessPurpose = 'report-analysis';
        try {
          const report = input.report ?? { kind: 'current' as const, expectedReportDigest: await aiReportDigest(input.displayed) };
          if (requestGeneration !== suggestionGeneration) return;
          // Online debug history can outlive its submission. Never infer the
          // historical host from today's selection in the project footer.
          this.reportLocation = report.kind === "online" ? report.location.kind : source.kind==="local" ? "local" : input.location;
          if (!current()) { this.staleReport(); return; }
          const prepared: AiPrepareInput = { selection: { source, editGeneration: 0,
            business: { purpose: 'report-analysis', report, ...(input.baseline ? { baseline: input.baseline } : {}) } }, bodySelection: [], ...(input.evidenceSelection ? { evidenceSelection: [...input.evidenceSelection] } : {}) };
          assistanceIsCurrent = current;
          choiceInput = prepared;
          const { bodySelection: _body, evidenceSelection: _evidence, ...captureInput } = prepared;
          const choices = await api.aiInspectChoices({ operation: 'capture', input: captureInput });
          if (requestGeneration !== suggestionGeneration) return;
          if (!current()) { this.staleReport(); return; }
          this.contentChoices = choices; this.contentEvidenceIds = input.evidenceSelection ? [...input.evidenceSelection] : null; choiceInput = prepared;
          if (choices.source.report) reportSelectionProof = {
            current: choices.source.report.reportId, baseline: choices.source.comparison?.baseline.reportId,
          };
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
        else { clearSuggestions(this); this.drawerOpen = true; this.businessFailure(new Error("ai-source-changed")); }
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
      async restrictBindingColumns(columns: string[]): Promise<void> {
        if (this.businessOperationId || this.businessResult || this.suggestLoading || !choiceInput ||
          !columns.length || generationEntry?.task.kind !== "bind" || !assistanceIsCurrent?.()) return;
        generationEntry.task = { ...generationEntry.task, columns: [...columns] };
        choiceInput = { ...choiceInput, generation:generationEntry.task };
        await this.refreshPreparation();
      },
      async excludeFields(fields: string[]): Promise<void> {
        if (this.businessOperationId || !this.outboundPreview || !choiceInput || !this.contentChoices) return;
        choiceInput = { ...choiceInput, excludeFields: [...fields] };
        await this.repreviewContent();
      },
      updateRequirement(value: string) {
        if (this.businessOperationId || this.businessResult || !choiceInput || value === this.instruction) return;
        this.instruction = value;
        this.fieldsDirty = true;
        suggestionGeneration++;
        this.suggestLoading = false;
        this.outboundPreview = null;
        preparedInput = null;
      },
      async selectInvocationModel(modelProfileId?: string): Promise<void> {
        if (!choiceInput || this.businessOperationId || this.suggestLoading || this.businessResult ||
            (modelProfileId && !this.settings?.models.some(m => m.id === modelProfileId))) return;
        this.invocationModel = modelProfileId;
        await this.refreshPreparation();
      },
      async refreshPreparation(): Promise<void> {
        if (!choiceInput || this.businessOperationId || this.suggestLoading) return;
        const generation = ++suggestionGeneration;
        const { bodySelection, choicesId: _id, instruction: _previous, modelProfileId: _old,
          excludeFields, evidenceSelection: _ids, ...base } = choiceInput;
        const input = { ...base, ...(this.invocationModel ? {modelProfileId:this.invocationModel} : {}),
          ...(this.instruction.trim() ? {instruction:this.instruction.trim()} : {}) };
        this.outboundPreview = null; this.outboundConnection = null; this.contentChoices = null;
        this.fieldsDirty = false; this.lastPreview = null; this.businessResult = null;
        this.suggestions = null; this.selectedIds = []; this.ruleSelections = {};
        this.includedScripts = []; this.reviewedScripts = []; this.replacements = [];
        this.userEdited = false; this.onlineScripts = false;
        this.error = this.businessError = null;
        this.suggestLoading = true;
        preparedInput = null;
        try {
          if (!this.reviewCurrent(generation)) return;
          let choices = await api.aiInspectChoices({ operation: "capture", input });
          if (!this.reviewCurrent(generation)) return;
          if (input.selection.business.purpose === "report-analysis" && reportSelectionProof &&
              (choices.source.report?.reportId !== reportSelectionProof.current ||
               choices.source.comparison?.baseline.reportId !== reportSelectionProof.baseline)) {
            this.staleReport();
            return;
          }
          if (bodySelection.length) {
            choices = await api.aiInspectChoices({ operation: "bodies", choicesId: choices.choicesId, bodySelection: [...bodySelection] });
            if (!this.reviewCurrent(generation)) return;
          }
          this.contentChoices = choices;
          choiceInput = { ...input, bodySelection: [...choices.bodySelection], choicesId: choices.choicesId,
            ...(excludeFields ? {excludeFields} : {}) };
          if (this.contentEvidenceIds === null && choices.suggestedEvidenceIds && choices.suggestedEvidenceIds.length < choices.evidence.total) {
            this.contentEvidenceIds = [...choices.suggestedEvidenceIds];
          }
        } catch (error) { if (generation === suggestionGeneration) this.reviewFailure(error); return; }
        finally { if (generation === suggestionGeneration) this.suggestLoading = false; }
        if (this.contentEvidenceIds?.length !== 0) await this.repreviewContent();
      },
      async repreviewContent(): Promise<void> {
        if (this.businessOperationId || this.suggestLoading || !choiceInput || this.businessResult) return;
        if (!this.contentChoices || this.fieldsDirty) return this.refreshPreparation();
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
          this.lastPreview = prepared.preview;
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
          const notify = detached.get(operationId);
          detached.delete(operationId);
          notify?.();
        }
      },

      leaveRunningSource(notify: () => void) {
        const operationId = this.businessOperationId;
        if (operationId) detached.set(operationId,notify);
        if (operationId || this.stoppedReview) void this.cancelAssistance();
      },
      async resumeStopped() {
        if (!this.canResumeStopped) { this.dismissSuggestions(); return; }
        this.stoppedReview=false;
        this.drawerOpen=true;
        await this.refreshPreparation();
      },
      async stopGeneration(hide=false): Promise<void> {
        const operationId = this.businessOperationId;
        if (!operationId) return;
        const ticket = ++suggestionGeneration;
        releaseBusinessProgress?.(); releaseBusinessProgress = null;
        this.outboundPreview = null; preparedInput = null;
        this.businessOperationId = null; this.businessProgress = null;
        if (hide) { this.stoppedReview=true; this.drawerOpen=false; }
        try { await api.aiCancel({operationId}); }
        catch (error) { if (ticket === suggestionGeneration) this.reviewFailure(error); return; }
        finally { if (ticket === suggestionGeneration) this.suggestLoading = false; }
        if (ticket === suggestionGeneration && !hide) await this.refreshPreparation();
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

      dispose(): void { detached.clear(); this.forgetTaskSettings(); void this.cancelAssistance(); },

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
      canReturnAnalysis(): boolean {
        return this.businessResult?.purpose === "report-analysis" &&
          (analysisReturn ? analysisReturn.current() : !!assistanceIsCurrent?.());
      },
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
        appendReportExport(lines,result,t,this.reportLocation);
        return { filename: `ai-analysis-${Date.parse(result.generatedAt)}.txt`, content: lines.join('\n') };
      },

      toggleSelect(id: string): void {
        const index = this.selectedIds.indexOf(id);
        if (index >= 0) this.selectedIds.splice(index, 1);
        else this.selectedIds.push(id);
      },

      selectedDraft(row: AiSuggestedCase) {
        const scripts = this.scriptsAllowed ? this.includedScripts.filter(key => this.reviewedScripts.includes(key)) : [];
        return mergedCase(row, this.ruleSelections[row.id], scripts);
      },
      async adoptReviewed(): Promise<number> {
        const target = suggestionTarget;
        if (!target || !this.canAdopt) return 0;
        if (deps.beforeReviewWrite && !await deps.beforeReviewWrite(target)) {
          if (target === suggestionTarget) this.businessError = "ai-source-changed";
          return 0;
        }
        if (target !== suggestionTarget || !this.canAdopt) return 0;
        if (this.suggestions && deps.beforeAdoptCases) {
          if (!await deps.beforeAdoptCases() || target !== suggestionTarget || !this.canAdopt) return 0;
        }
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
        return previousGenerationValue(choiceInput?.currentDraft?.contract ?? editor.api.contract,item,field);
      },
      checkGeneration(rows:GenerationRow[], decisions:GenerationEdits={}) {
        const info = this.businessResult?.generation, item=assertionTarget(), api=currentEditor().api;
        if(info?.task.kind==="dataset" && datasetSource && assistanceIsCurrent?.())return materialize(info,rows);
        if(!info || !generationEntry || !assistanceIsCurrent?.() || !api || !item) throw Error("ai-source-changed");
        if(info.task.kind==="dataset")return materialize(info,rows);
        return applyGeneration(choiceInput?.currentDraft?.contract ?? api.contract,item,info,rows,generationEntry.getDataset(),decisions);
      },
      async adoptGeneration(rows:GenerationRow[], createDataset?:(data:ReturnType<typeof materialize>)=>Promise<boolean>,decisions:GenerationEdits={}):Promise<boolean> {
        const original = suggestionGeneration;
        const subject = suggestionTarget ?? datasetSource;
        const task = generationEntry?.task;
        if (!subject || !assistanceIsCurrent?.() ||
            (deps.beforeReviewWrite && !await deps.beforeReviewWrite(task?.kind === "bind" ? {...subject, datasetId: task.datasetId} : subject)) ||
            original !== suggestionGeneration || !assistanceIsCurrent?.()) return false;
        const target=suggestionTarget, info=this.businessResult?.generation, editor=currentEditor(), item=assertionTarget();
        if (datasetSource && info?.task.kind==="dataset" && assistanceIsCurrent?.() && createDataset) {
          const generation=suggestionGeneration;
          if (!await createDataset(materialize(info,rows))) return false;
          if (generation===suggestionGeneration) clearSuggestions(this);
          return true;
        }
        if(!target||!info||!generationEntry||!item||!editor.api||!assistanceIsCurrent?.()
          ||!samePublicValue(info.task,generationEntry.task)||!targetIsCurrent(target,this.settings?.revision??null))return false;
        if(info.task.kind==="dataset"){
          if(!createDataset||!await createDataset(materialize(info,rows)))return false;
        }else{
          const draft=applyGeneration(choiceInput?.currentDraft?.contract ?? editor.api.contract,item,info,rows,generationEntry.getDataset(),decisions);
          const saved=(JSON.parse(editor.snapshot) as {cases:ApiTestCase[]}).cases.find(c=>c.id===item.id&&c.scope===item.scope);
          const receipt={...adoptionRow(draft,saved),beforeCase:JSON.parse(JSON.stringify(item)),
            detail: { model:this.businessResult?.model?.modelId, reasons:[], basis:info.task.kind,
              fields: rows.flatMap(row=>row.cells.map(cell=>({
                name:cell.field, after:cell.value, action:decisions[cell.field],
                before: info.task.kind==="request" ? this.priorGenerationValue(cell.field) : undefined
              }))) }};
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
            const state = this.adoption.find(item => item.caseId === row.caseId && item.scope === row.scope)?.state;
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
        // Direct calls and delayed permission checks must not commit an invalid or partially valid batch.
        if (this.suggestions && (selected.size !== this.selectedIds.length || this.selectedIds.some(id =>
          this.caseIssues[id] || this.suggestions!.filter(row => row.id === id).length !== 1))) return 0;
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
          const applied=this.businessResult.assertions.filter(item => selected.has(item.assertion.id)
            && merged.next.some(a=>a.id === item.assertion.id));
          receipt.rows.push({ ...adoptionRow(testCase, saved, previous), detail:{
            model:this.businessResult.model?.modelId, reasons:applied.map(a=>a.reason),
            assertions: JSON.parse(JSON.stringify(applied.map(a=>a.assertion))), basis:applied[0]?.basis } });
          count = merged.count;
        }
        const scripts = (deps.canEditScripts?.() ?? true) && (suggestionTarget.source.kind !== "online" || checkedOnlineScripts)
          ? this.includedScripts.filter(key => this.reviewedScripts.includes(key)) : [];
        const batch: ApiTestCase[] = [];
        const contract = this.suggestions ? caseContract() : undefined;
        for (const row of this.suggestions ?? []) {
          if (!selected.has(row.id)) continue;
          if (target.cases.some(c => c.id === row.id)) return 0;
          const draft = mergedCase(row, this.ruleSelections[row.id], scripts);
          if (overlap(draft, batch, contract) === "duplicate") return 0;
          batch.push(draft);
          const result=this.businessResult;
          const why=result?.purpose==="case-suggestion" ? result.explanations?.find(e=>e.caseId===row.id)?.reason : undefined;
          receipt.rows.push({ ...adoptionRow(draft, undefined), detail: {
            ...(this.caseEdits[row.id]
              ? { reasons: [], editedFrom: { model: result?.model?.modelId, reason: why } }
              : { model: result?.model?.modelId, reasons: why ? [why] : [] }),
            assertions: JSON.parse(JSON.stringify(draft.assertions)),
            scripts:draft.preOperations.length+draft.postOperations.length,
            fields:Object.entries(caseDisplayParameters(draft.parameters,draft.requestOverride ?? contract?.request))
              .map(([name,after]) => ({name,after}))
          } });
        }
        if (batch.length) target.cases.push(...batch);
        count += batch.length;
        if (!count) return 0;
        this.adoptions[receipt.key] = receipt;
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

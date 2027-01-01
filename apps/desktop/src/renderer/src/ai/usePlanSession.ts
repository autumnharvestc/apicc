import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import type { Workflow, StressPlan } from "@apitern/core";
import type { ProjectLocator } from "../../../shared/locations.js";
import type { AiContextPreviewDto, AiPrepareInput } from "../../../shared/ai/contract.js";
import { PlanningSchema, planSelection, type AiPlanResult, type PlanFact, type PlanLimits, type StressDraft } from "../../../shared/ai/plan.js";
import type { AiStore } from "../stores/ai.js";
import { copy } from "../execution/scenarioLoad.js";
import { stressKey, type StressChoice } from "../execution/stressTargets.js";
import { compilePlan, defaultLimits } from "./planCompiler.js";
import { ceiling, exceededLimit, unavailableLoad } from "./planTraffic.js";
import { existingRequests, inspectWorkflow, workflowTerminalValid } from "./planWorkflow.js";
import { effectiveModel } from "./routing.js";

export interface PlanSessionProps {
  ai: AiStore; project?: ProjectLocator | null; workflow?: Workflow; plan?: StressPlan;
  vuLimit?: number; targets: StressChoice[]; disabled: boolean;
  planName?: string; locationKey?: string; environmentId?: string | null; environmentName?: string;
}
type Action = "preview" | "generate" | "adopt";

export function usePlanSession(props: PlanSessionProps, apply: (next: { workflow?: Workflow; stress?: StressPlan }) => void) {
  const opened = ref(false), suspended = ref(false), instruction = ref(""), chosen = ref<string[]>([]);
  const busy = ref<Action>(), error = ref(""), limits = ref<PlanLimits>(), model = ref<string>(), projectKey = ref<string>();
  const result = ref<AiPlanResult>(), generated = ref(""), reviewing = ref(false), details = ref(false);
  const authorized = ref(false), omit = ref(false), switching = ref(false), invalidated = ref(false);
  const task = computed(() => props.workflow ? "workflow" as const : "stress" as const);
  const active = computed(() => props.ai.planContext(props.project));
  const resolved = computed(() => props.ai.settings && effectiveModel(props.ai.settings, task.value, projectKey.value, model.value));
  const prepared = shallowRef<{ previewId: string; preview: AiContextPreviewDto; input: AiPrepareInput }>();
  const preview = computed(() => prepared.value?.preview);
  const outbound = computed(() => preview.value?.outbound && JSON.parse(preview.value.outbound.content) as { facts: PlanFact[]; instruction: string });
  const retained = computed(() => props.plan?.scenarios?.map(row => stressKey(row.target)) ?? (props.plan ? [stressKey(props.plan.target)] : []));
  const rows = computed(() => chosen.value.map(key => props.targets.find(row => stressKey(row.target) === key)).filter(row => !!row));
  const reuse = (row: StressChoice) => !!props.workflow && existingRequests(props.workflow, row).length > 0;
  const prior = computed(() => rows.value.flatMap((row, i) => reuse(row) ? [i] : []));
  const planSpec = computed(() => PlanningSchema.safeParse({
    kind: task.value, ...(props.plan ? { limits: limits.value } : prior.value.length ? { retained: prior.value } : {}),
    targets: rows.value.map(({ target }) => target.kind === "case" ? target : { kind: target.kind, workflowId: target.workflowId }),
  }));
  const hardLimits = computed(() => props.plan && ceiling(props.plan, props.vuLimit));
  const unsupported = computed(() => {
    if (props.plan) {
      const reason = unavailableLoad(props.plan);
      if (reason) return reason;
    }
    if (props.workflow && !workflowTerminalValid(props.workflow)) return "terminal";
    if (props.targets.length < 2) return "tooFew";
    if (!active.value) return "stale";
  });
  const selectionIssue = computed(() => {
    if (unsupported.value) return unsupported.value;
    if (rows.value.length !== chosen.value.length) return "ai-plan-target";
    if (chosen.value.length < 2) return "tooFew";
    if (prior.value.length === chosen.value.length) return "existing";
    if (resolved.value?.disabled) return "disabled";
    if (!planSpec.value.success || (limits.value && hardLimits.value && exceededLimit(limits.value, hardLimits.value))) return "traffic";
  });
  const allowed = computed(() => !!instruction.value.trim() && !selectionIssue.value && !busy.value && !props.disabled);
  const load = computed(() => result.value && "mode" in result.value.draft ? result.value.draft : undefined);
  const inspection = computed(() => props.workflow && result.value && "steps" in result.value.draft
    ? inspectWorkflow(props.workflow, result.value.draft.steps, result.value.facts, rows.value) : undefined);
  const risky = computed(() => !!inspection.value?.items.some(item => !item.retained && !(item.step.cleanup && omit.value)
    && (item.step.cleanup || !["GET", "HEAD", "OPTIONS"].includes(item.fact?.method ?? ""))));
  const changed = computed(() => !!result.value && (omit.value || JSON.stringify(result.value.draft) !== generated.value));
  const singleCall = computed(() => result.value?.facts.every((fact, i) =>
    fact.calls === 1 && rows.value[i]?.target.kind === "case" && !rows.value[i]?.dataRows) ?? false);
  function compile() {
    if (!result.value || invalidated.value || props.disabled || selectionIssue.value) return;
    return compilePlan(result.value, rows.value, { workflow: props.workflow, plan: props.plan, limits: limits.value,
      vuLimit: props.vuLimit, omitCleanup: omit.value });
  }
  const candidate = computed(() => {
    try { return { approved: compile() }; }
    catch (e) { return { blocked: e instanceof Error ? e.message : "blocked" }; }
  });
  function updateLoad(draft: StressDraft) {
    if (result.value) result.value.draft = draft;
  }
  const fingerprint = computed(() => JSON.stringify([props.workflow, props.plan, props.planName, props.environmentId, props.environmentName, props.targets,
    props.disabled, props.vuLimit, props.locationKey, active.value?.stamp]));
  const mutation = computed(() => JSON.stringify([result.value?.draft, omit.value]));
  watch(mutation, () => { authorized.value = false; reviewing.value = false; }, { flush: "sync" });

  let serial = 0, operationId = "", projectGeneration = 0;
  async function lookupProject() {
    const source = active.value?.source, token = ++projectGeneration;
    if (!source || !props.ai.personalProject) return;
    const key = await props.ai.personalProject(copy(source));
    if (token === projectGeneration && opened.value) projectKey.value = key;
  }
  function stop() {
    serial++;
    if (operationId) void props.ai.planCancel(operationId).catch(() => {});
    operationId = "";
    busy.value = undefined;
  }
  function reset() {
    stop();
    error.value = ""; prepared.value = undefined; result.value = undefined;
    omit.value = false; reviewing.value = false; authorized.value = false; details.value = false;
    switching.value = false; invalidated.value = false;
  }
  function close() {
    reset(); projectGeneration++;
    if (suspended.value) props.ai.forgetTaskSettings();
    suspended.value = false;
    opened.value = false; instruction.value = ""; chosen.value = []; projectKey.value = undefined; model.value = undefined;
  }
  function open() {
    if (props.disabled || unsupported.value) return;
    reset();
    chosen.value = [...retained.value];
    limits.value = props.plan ? defaultLimits(props.plan, props.vuLimit) : undefined;
    opened.value = true;
    void lookupProject();
  }
  function stale() {
    stop();
    if (result.value) {
      invalidated.value = true;
      reviewing.value = false; authorized.value = false;
    } else {
      prepared.value = undefined;
      chosen.value = [...new Set([...retained.value, ...chosen.value.filter(key => props.targets.some(r => stressKey(r.target) === key))])];
    }
    error.value = "stale";
  }
  watch(fingerprint, () => {
    if (opened.value && !suspended.value) stale();
  }, { flush: "sync" });
  watch(() => JSON.stringify(active.value?.source), (now, before) => {
    if (opened.value && now !== before) close();
  });
  onBeforeUnmount(close);
  async function changeModel(id: string | undefined) {
    const refresh = !!prepared.value;
    reset();
    model.value = id;
    if (refresh && allowed.value) await perform("preview");
  }
  function settings() {
    if (props.ai.businessOperationId || props.ai.configDialogOpen || busy.value) return;
    const source = JSON.stringify(active.value?.source), wasPreview = !!preview.value;
    reset();
    suspended.value = true;
    props.ai.openTaskSettings(task.value, () => {
      suspended.value = false;
      if (!opened.value || source !== JSON.stringify(active.value?.source)) { close(); return; }
      if (!props.ai.settings?.models.some(m => m.id === model.value)) model.value = undefined;
      void lookupProject();
      if (wasPreview && allowed.value) void perform("preview");
    });
  }

  async function perform(action: Action) {
    if (!opened.value || suspended.value || !allowed.value || !planSpec.value.success) return;
    const stamp = fingerprint.value, source = active.value?.source, id = ++serial;
    if (!source) { error.value = "stale"; return; }
    const current = () => serial === id && opened.value && !props.disabled && stamp === fingerprint.value;
    busy.value = action; error.value = "";
    try {
      if (action === "preview") {
        const planning = planSpec.value.data;
        const input = copy({ selection: planSelection(source, planning), bodySelection: [], planning,
          instruction: instruction.value, ...(model.value ? { modelProfileId: model.value } : {}) });
        const answer = await props.ai.planPreview(input);
        if (!answer.preview.outbound) throw Error("stale");
        if (current()) prepared.value = { ...answer, input };
        return;
      }
      const request = prepared.value;
      if (!request) return;
      if (action === "generate") {
        operationId = crypto.randomUUID();
        const answer = await props.ai.planGenerate({ operationId, previewId: request.previewId, selection: copy(request.input.selection) });
        if (!current()) return;
        if (answer.bindingId !== request.preview.source.bindingId || !answer.plan ||
            ("steps" in answer.plan.draft) !== !!props.workflow ||
            JSON.stringify(answer.plan.facts) !== JSON.stringify(outbound.value?.facts)) throw Error("stale");
        result.value = copy(answer.plan);
        generated.value = JSON.stringify(answer.plan.draft);
        return;
      }
      if (!reviewing.value || (risky.value && !authorized.value) || switching.value || !candidate.value.approved) return;
      const captured = mutation.value;
      // Re-read project and policy before applying. No provider call here.
      const fresh = await props.ai.planPreview(copy(request.input));
      if (!current()) return;
      const before = request.preview, after = fresh.preview;
      if (!reviewing.value || (risky.value && !authorized.value) || captured !== mutation.value
        || before.source.definitionRevision !== after.source.definitionRevision || before.source.projectId !== after.source.projectId
        || before.source.projectVersion !== after.source.projectVersion || before.source.editRevision !== after.source.editRevision
        || JSON.stringify(before.outbound) !== JSON.stringify(after.outbound) || JSON.stringify(before.destination) !== JSON.stringify(after.destination)
        || JSON.stringify(before.budgets) !== JSON.stringify(after.budgets)) throw Error("stale");
      const next = compile();
      if (!next) throw Error("stale");
      apply(next);
      close();
    } catch (issue) {
      if (!current()) return;
      const kind = issue instanceof Error && issue.message === "stale" ? "stale" : props.ai.planError(issue);
      if (action === "adopt") stale();
      else reset();
      error.value = kind;
    } finally {
      if (id === serial) { busy.value = undefined; operationId = ""; }
    }
  }
  return { opened, suspended, instruction, chosen, busy, error, limits, model, resolved, hardLimits, task, preview, outbound,
    result, load, inspection, singleCall, retained, rows, unsupported, selectionIssue, allowed, reviewing, details, omit, authorized,
    switching, changed, risky, candidate, open, close, reuse, reset, perform, updateLoad, settings, changeModel };
}

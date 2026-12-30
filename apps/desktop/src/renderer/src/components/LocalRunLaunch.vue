<script setup lang="ts">
import PlanScope from "./PlanScope.vue";
import WorkflowScope from "./WorkflowScope.vue";
import { inject, computed, ref, shallowRef, watch, onBeforeUnmount } from "vue";
import { useI18n } from "vue-i18n";
import { useWorkbenchPosition } from "../stores/workbenchPosition.js";
import type { JsonValue, SavedStressPlan, Workflow } from "@apitern/core";
import { StressPlanSchema } from "@apitern/core/schema";
import type { CollectionLaunchPreview } from "../../../shared/collection-launch.js";
import type { LocalSuitePreview, SuiteInvocation, TestingAssets } from "../../../shared/testing.js";
import type { LocalLaunchProps } from "../execution/localLaunch.js";
import type { CollaborationLocalSource } from "../../../shared/online/collaboration.js";
import { buildSavedCaseInvocation, type LaunchKind } from "../execution/launch.js";
import { useLaunchMessages, launchError } from "../execution/launchMessages.js";
import { apiSessionKey, projectSessionKey } from "../stores/localIdentity.js";
import { useCaseDrafts, workflowCaseTargets } from "../execution/savedCaseGuard.js";
import SuiteSavedVersion from "./SuiteSavedVersion.vue";
import RunLaunchForm from "./RunLaunchForm.vue";
import RunWorkflowInputs from "./RunWorkflowInputs.vue";

const props = defineProps<LocalLaunchProps>();
const openTarget=inject<import("../execution/launch.js").OpenLaunchTarget|null>("openLaunchTarget",null);
const emit = defineEmits<{ collaboration: [source: CollaborationLocalSource]; records: [file: string]; "open-debug-record": [historyId: string]; selection: [kind: LaunchKind, id: string] }>();
const { t } = useI18n();
const label = useLaunchMessages();
const kinds = ["module", "case", "suite", "workflow", "stress"] as const;
const position = useWorkbenchPosition(() => scope.value);
const kind = computed<LaunchKind>({ get: () => position.value.launchTarget?.kind ?? "module", set: kind => { position.value.launchSearch = ""; position.value.launchTarget = { kind, id: "" }; } });
const selected = computed({ get: () => position.value.launchTarget?.id ?? "", set: id => { position.value.launchTarget = { kind: kind.value, id }; } });
const catalog = shallowRef<TestingAssets | null>(null), plans = shallowRef<SavedStressPlan[]>([]);
const collection = shallowRef<CollectionLaunchPreview>(), suitePreview = shallowRef<LocalSuitePreview>(), workflow = shallowRef<Workflow>();
const readError = ref(""), previewError = ref(""), notice = ref("");
const loading = ref(false), reading = ref(false), starting = ref(false), refresh = ref(0);
const allowDraft = ref(false), inputs = shallowRef<Record<string, JsonValue>>(), inputsValid = ref(false);
const scope = computed(() => props.projectLocator ? projectSessionKey(props.workspace.root, props.projectLocator) : "");
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const caseChoices = computed(() => (catalog.value?.cases ?? []).flatMap(row => row.scopes.map(caseScope => ({
  id: JSON.stringify([row.locator, row.caseId, caseScope]), label: row.variants?.find(item => item.scope === caseScope)?.name ?? row.caseName ?? row.name,
  detail: [row.apiName, caseScope === "base" ? undefined : caseScope].filter(Boolean).join(" · "), modulePath: row.modulePath,
  route: { moduleId: row.locator.collectionId, apiId: row.locator.apiId, apiName: row.apiName ?? row.name, variant: caseScope,
    method: row.variants?.find(item => item.scope === caseScope)?.method, path: row.variants?.find(item => item.scope === caseScope)?.path },
  locator: row.locator, caseId: row.caseId, scope: caseScope, dataRows: row.variants?.find(item=>item.scope===caseScope)?.dataRows,
}))));
const form = ref<InstanceType<typeof RunLaunchForm>>();
const choices = computed(() => {
  if (kind.value === "case") return caseChoices.value;
  const items = kind.value === "module" ? catalog.value?.collections : kind.value === "suite" ? catalog.value?.suites
    : kind.value === "workflow" ? catalog.value?.workflows : plans.value;
  return (items ?? []).map(item => ({ id: item.id, label: item.name }));
});
const chosenCase = computed(() => kind.value === "case" ? caseChoices.value.find(item => item.id === selected.value) : undefined);
const suite = computed(() => kind.value === "suite" ? catalog.value?.suites.find(item => item.id === selected.value) : undefined);
const dataset=computed(()=>catalog.value?.datasets.find(item=>item.id===suite.value?.datasetId));
const savedPlan = computed(() => kind.value === "stress" ? plans.value.find(item => item.id === selected.value) : undefined);
const actualEnvId = computed(() => savedPlan.value?.plan.environmentId ?? props.environmentId ?? suite.value?.environmentId);
const actualEnv = computed(() => catalog.value?.environments.find(env => env.id === actualEnvId.value));
const intent = computed(() => JSON.stringify([scope.value, kind.value, selected.value, props.environmentId, allowDraft.value, inputs.value]));
const busy = computed(() => starting.value || props.run.running || props.run.caseRunning || props.testing.running || props.workflowDesign.running || props.stress.running);
const ownCase = computed(() => props.run.caseOwner && projectSessionKey(props.run.caseOwner.root, props.run.caseOwner.project) === scope.value);
const ownWorkflow = computed(() => {
  const pending = position.value.pendingLocalLaunch, active = props.workflowDesign.activeRun;
  return pending?.kind === "workflow" && props.workflowDesign.running && !!active
    && active.launchToken === pending.token && active.locator.workflowId === pending.id
    && projectSessionKey(active.root, active.locator) === scope.value;
});
const canCancel = computed(() => {
  const pending = position.value.pendingLocalLaunch;
  if (!pending || pending.stopping) return false;
  if (pending.kind === "module") return props.run.running;
  return pending.kind === "case" ? ownCase.value && props.run.caseRunning
    : pending.kind === "suite" ? props.testing.running && props.testing.current
    : pending.kind === "workflow" ? ownWorkflow.value && !props.workflowDesign.stopping
    : pending.kind === "stress" && props.stress.running && props.stress.planCurrent();
});
const archive = ref(""), debugHistoryId = ref("");
const lastResult = shallowRef<CollaborationLocalSource>();
// Hold only the single receipt that was displayed. The host resolves the body after selection.
watch([archive,debugHistoryId],()=>{
  if (!archive.value && !debugHistoryId.value) lastResult.value=undefined;
},{flush:"sync"});
let catalogueRead = 0, previewRead = 0, selectionEpoch = 0, alive = true;
let lastPreview: { target: string; signature: string } | undefined;
onBeforeUnmount(() => { alive = false; catalogueRead++; previewRead++; });
function resetConfirmation() {
  if (props.stress.planConfirmation?.saved) props.stress.denyPlanTarget();
}
watch(scope, () => { archive.value = ""; debugHistoryId.value = ""; starting.value = false; notice.value = ""; }, { flush: "sync" });
watch([scope, () => props.selectedCollectionLocator], () => {
  const target = props.selectedCollectionLocator;
  if (kind.value === "module" && !position.value.launchTarget && target && projectSessionKey(props.workspace.root, target) === scope.value) selected.value = target.collectionId;
}, { immediate: true });
watch(() => form.value?.selectionVisible, visible => { if (!visible) resetConfirmation(); });
watch([kind, selected], ([type, id]) => emit("selection", type, id), { immediate: true, flush: "sync" });
watch([kind, selected], () => { inputs.value = undefined; inputsValid.value = false; allowDraft.value = false; lastPreview = undefined; }, { flush: "sync" });
watch([scope, kind, selected, () => props.environmentId, actualEnvId], () => {
  selectionEpoch++; archive.value = ""; debugHistoryId.value = ""; notice.value = ""; resetConfirmation();
}, { flush: "sync" });

watch([scope, () => props.workspace.tree, refresh], async () => {
  const read = ++catalogueRead;
  readError.value = ""; catalog.value = null; plans.value = [];
  const project = props.projectLocator;
  if (!scope.value || !project) { loading.value = false; return; }
  loading.value = true;
  try {
    const view = await props.api.listTestingAssets({ root: props.workspace.root, project: plain(project) });
    if (read === catalogueRead) catalog.value = view;
  } catch (error) { if (read === catalogueRead) readError.value = launchError(error, label); }
  finally { if (read === catalogueRead) loading.value = false; }
}, { immediate: true, flush: "sync" });

function suiteInput(): SuiteInvocation {
  const context = catalog.value!.context;
  return { context: plain(context), locator: { ...context.project, suiteId: selected.value },
    invocationId: crypto.randomUUID(), evidenceMode: props.testing.evidenceMode,
    overrides: { allowDraft: allowDraft.value, ...(props.environmentId ? { environmentId: props.environmentId } : {}) } };
}
watch([kind, selected, () => props.environmentId, allowDraft, () => props.testing.evidenceMode, catalog], async () => {
  const read = ++previewRead, data = catalog.value;
  collection.value = undefined; workflow.value = undefined; suitePreview.value = undefined; previewError.value = "";
  if (!data) { reading.value = false; return; }
  reading.value = true;
  try {
    const context = data.context;
    if (kind.value === "stress") {
      const saved = await props.api.stressPlansList(plain(context.project));
      if (read === previewRead) plans.value = saved;
    } else if (selected.value && choices.value.some(item => item.id === selected.value)) {
      if (kind.value === "module" || chosenCase.value) {
        const collectionId = chosenCase.value?.locator.collectionId ?? selected.value;
        const result = await props.api.previewCollection({ root: context.root, locator: { ...context.project, collectionId },
          ...(props.environmentId ? { environmentId: props.environmentId } : {}) });
        if (read === previewRead) collection.value = result;
      } else if (kind.value === "suite") {
        const result = await props.api.previewSuite(suiteInput());
        if (read === previewRead) suitePreview.value = result;
      } else if (kind.value === "workflow") {
        const result = await props.api.wfGet({ ...context.project, workflowId: selected.value });
        if (read === previewRead) workflow.value = result.workflow;
      }
    }
    if (read === previewRead && selected.value) {
      const target = JSON.stringify([scope.value, kind.value, selected.value]);
      const signature = JSON.stringify([data.context.revision, props.environmentId, collection.value, suitePreview.value, workflow.value, savedPlan.value]);
      if (lastPreview?.target === target && lastPreview.signature !== signature) notice.value = label("preview-changed");
      lastPreview = {target, signature};
    }
  } catch (error) { if (read === previewRead) previewError.value = launchError(error, label); }
  finally { if (read === previewRead) reading.value = false; }
}, { immediate: true, flush: "sync" });

const effectiveCase = computed(() => {
  const picked = chosenCase.value;
  return picked && collection.value?.cases.find(item => item.apiId === picked.locator.apiId && item.caseId === picked.caseId
    && item.scope === picked.scope && JSON.stringify(item.folderIds) === JSON.stringify(picked.locator.folderIds));
});
const apiCount = computed(() => new Set([...(collection.value?.cases ?? []), ...(collection.value?.skipped ?? [])].map(item => JSON.stringify([item.folderIds, item.apiId]))).size);
const caseTab = computed(() => chosenCase.value ? props.debug.requestTabForSession(apiSessionKey(props.workspace.root, chosenCase.value.locator)) : null);
const caseState = computed(() => caseTab.value ? props.debug.requestTabs[caseTab.value.tabId] : undefined);
const savedOnly = ref(false);
const caseTargets = computed(() => {
  const row = chosenCase.value;
  if (row) return [{ ...row.locator, caseId: row.caseId, scope: row.scope }];
  if (kind.value === "module") return collection.value?.cases.map(item => ({ ...item, collectionId: selected.value }));
  if (workflow.value && catalog.value) return workflowCaseTargets(catalog.value, workflow.value.id, actualEnvId.value);
  return suitePreview.value?.plan.selections.map(item => item.locator);
});
const caseDrafts = useCaseDrafts(savedOnly, () => catalog.value && caseTargets.value
  ? { editor: props.editor, cases: props.cases, context: catalog.value.context, targets: caseTargets.value } : undefined);
watch([intent,()=>catalog.value?.context.revision,()=>props.workspace.revision,selected,scope],
  ()=>{savedOnly.value=false;},{flush:"sync"});
const reason = computed(() => {
  if (readError.value || previewError.value) return readError.value || previewError.value;
  if (!scope.value || (props.readOnly && !props.workspace.readOnly)) return label("unavailable");
  if (!selected.value || loading.value || reading.value) return "";
  if (!choices.value.some(item => item.id === selected.value)) return label("target-unavailable");
  if (actualEnvId.value && !actualEnv.value) return label("environment-unavailable");
  if ((kind.value === "module" || workflow.value) && actualEnv.value && catalog.value!.environments.some(env => env.id !== actualEnvId.value && env.name === actualEnv.value!.name)) return label("environment-ambiguous");
  if (kind.value === "module" && !collection.value?.cases.length) return label("no-cases");
  if (chosenCase.value) {
    if (!effectiveCase.value) return label("scope-unavailable");
    if (caseState.value?.sending || caseState.value?.starting) return label("busy");
  }
  if (suite.value && (!props.testing.current || props.testing.transitioning)) return label("unavailable");
  if (caseDrafts.value.length && !savedOnly.value) return label("case-choice");
  if (suite.value && props.testing.suite?.id === suite.value.id && props.testing.dirty) return label("save-before-running");
  if (suite.value && props.testing.otherDrafts?.().some(row=>row.kind==="suite" && row.asset.id===suite.value?.id)) return label("save-before-running");
  if (workflow.value) {
    const design = props.workflowDesign;
    if (props.projectLocator && design.shelved?.(props.workspace.root,props.projectLocator).some(row=>row.locator.workflowId===workflow.value?.id)) return label("save-before-running");
    if (design.root === props.workspace.root && design.locator && projectSessionKey(design.root, design.locator) === scope.value && design.workflowId === selected.value && (design.dirty || design.saving)) return label("save-before-running");
    if (workflow.value.status === "draft") return label("workflow-draft");
    if (!caseTargets.value) return label("workflow-cases-unavailable");
  }
  if (savedPlan.value) {
    if (!StressPlanSchema.safeParse(savedPlan.value.plan).success) return label("invalid-stress");
    if (props.stress.blockedSavedPlan(selected.value)) return label("save-before-running");
  }
  return "";
});
const pendingOrigin = computed(() => props.stress.planConfirmation?.saved?.id === savedPlan.value?.id && !!savedPlan.value
  && props.stress.planCurrent() && props.stress.planConfirmation?.saved?.revision === catalog.value?.context.revision
  && props.stress.planConfirmation?.plan.environmentId === actualEnvId.value ? props.stress.planPendingOrigin : null);
function changed() { resetConfirmation(); refresh.value++; notice.value = label("preview-changed"); }
async function start(confirmOrigin = false) {
  if (!form.value?.selectionVisible || !catalog.value || busy.value || reason.value || loading.value || reading.value || !selected.value
    || workflow.value && !inputsValid.value || !!pendingOrigin.value !== confirmOrigin) return;
  const captured = intent.value, owner = scope.value, data = catalog.value;
  const selection = selectionEpoch;
  const stillSelected = () => alive && form.value?.selectionVisible && scope.value === owner && selection === selectionEpoch;
  const ownerPosition = position.value, token = crypto.randomUUID();
  const name = choices.value.find(choice=>choice.id===selected.value)?.label ?? "";
  ownerPosition.pendingLocalLaunch = {kind:kind.value, id:selected.value, name:chosenCase.value ? [chosenCase.value.route.apiName,name].join(" / ") : name,
    token, environment:actualEnv.value?.name, started:Date.now(), stopping:false};
  starting.value = true;
  notice.value = ""; archive.value = ""; debugHistoryId.value = "";
  try {
    const current = await props.api.listTestingAssets({ root: data.context.root, project: plain(data.context.project) });
    if (!stillSelected() || captured !== intent.value || reason.value) return;
    if (current.context.revision !== data.context.revision || catalog.value !== data) { changed(); return; }
    const context = current.context;
    const useSaved = savedOnly.value;
    if (!suite.value) savedOnly.value = false;
    let file: string | undefined, feedback: string | undefined;
    if (kind.value === "module" && collection.value) {
      const value = await props.run.runCollection(context.root, { ...context.project, collectionId: selected.value }, collection.value.environmentName,
        { root: context.root, revision: collection.value.revision, ...(props.environmentId ? { environmentId: props.environmentId } : {}) }, token);
      file = value?.archiveFile;
      if (value) feedback = value.moduleStopped ? t("runImprovements.cancelled") : label("caseOutcome",{passed:value.passed,failed:value.failed});
    } else if (chosenCase.value) {
      const identity = chosenCase.value;
      const invocation = buildSavedCaseInvocation(identity.locator, { caseId: identity.caseId, scope: identity.scope }, props.environmentId ?? undefined, caseState.value?.settings ?? props.debug.settings);
      const result = await props.run.runSavedCase(invocation, context);
      if (result && !result.historyId) {
        ownerPosition.sessionCases.unshift({ historyId:"", rowIndex:invocation.rowIndex, runId:result.runId, historyUncertain:result.historyUncertain, counts:{passed:result.run.passed,failed:result.run.failed},createdAt:new Date().toISOString(),apiName:identity.route.apiName,
          caseName:identity.label,result:result.failureKind==="aborted" ? "aborted" : result.run.failed || result.failureKind ? "failed" : "passed" });
        ownerPosition.sessionCases.splice(100);
      }
      if (result?.historyId && stillSelected()) {
        debugHistoryId.value = result.historyId;
        lastResult.value = { kind:"debug", project:plain(context.project), historyId:result.historyId,
          owner:{sourceKind:"asset", mode:"case", case:plain(invocation.case)} };
      }
      if (result) feedback = [result.failureKind==="aborted" ? t("runImprovements.cancelled") : label("caseOutcome", { passed: result.run.passed, failed: result.run.failed }), result.error, ...result.warnings, !result.historyId && !result.historyUncertain && t("runImprovements.session")].filter(Boolean).join(" · ");
    } else if (suite.value && suitePreview.value) {
      const input = suiteInput(), before = suitePreview.value;
      const actual = await props.api.previewSuite(input);
      if (!stillSelected() || captured !== intent.value || reason.value) return;
      if (suitePreview.value !== before || JSON.stringify(actual) !== JSON.stringify(before)) { changed(); return; }
      savedOnly.value = false;
      const result = await props.testing.run(input.overrides, { context, suiteId: suite.value.id, preview: before });
      file = result?.archiveFile;
      if (result) feedback = verdictText(result.result.suite?.verdict);
    } else if (workflow.value) {
      const result = await props.workflowDesign.run(actualEnv.value?.name, inputs.value,
        { catalog: current, workflow: workflow.value, environmentId: actualEnvId.value, savedOnly: useSaved, launchToken: token });
      file = result?.archiveFile;
      if (result) feedback = verdictText(result.verdict);
    } else if (savedPlan.value) {
      const saved = savedPlan.value;
      const latest = await props.api.stressPlansGet(plain(context.project), saved.id);
      if (!stillSelected() || captured !== intent.value || reason.value) return;
      if (!latest || JSON.stringify(saved) !== JSON.stringify(latest)) { changed(); return; }
      const result = confirmOrigin ? await props.stress.confirmPlanTarget(false, saved.id)
        : await props.stress.startPlan(false, { root: context.root, scope: context.project, revision: context.revision, id: saved.id, updatedAt:saved.updatedAt,
          plan: StressPlanSchema.parse({ ...saved.plan, ...(actualEnvId.value ? { environmentId: actualEnvId.value } : {}) }) });
      if (!result) { if (stillSelected()) notice.value = props.stress.error ?? ""; return; }
      file = result.file;
      if ("verdict" in result.report) feedback=verdictText(result.report.verdict.status);
    } else return;
    if (stillSelected()) {
      archive.value = file ?? "";
      if (file) lastResult.value = { kind:kind.value === "stress" ? "stress" : "run", file, project:plain(context.project) };
      notice.value = feedback ?? label("finished");
    }
  } catch (error) {
    if (stillSelected()) {
      const pending = ownerPosition.pendingLocalLaunch;
      if (pending?.token === token && pending.kind === 'stress' && pending.stopping && /\bNETWORK_PREPARATION_ABORTED\b/.test(String(error))) {
        notice.value = verdictText('cancelled');
      } else if (suite.value && String(error).includes("run-launch-source-unavailable")) {
        suitePreview.value = undefined;
        previewError.value = label("source-unavailable");
      } else if (/run-launch-preview-(changed|required)|revision-conflict|root\/revision changed/.test(String(error))) changed();
      else { notice.value = launchError(error, label); props.reportError(error); }
    }
  } finally {
    if (stillSelected()) savedOnly.value = false;
    if (ownerPosition.pendingLocalLaunch?.token === token) ownerPosition.pendingLocalLaunch = null;
    if (alive && scope.value === owner) starting.value = false;
  }
}
function verdictText(value?:string) {
  return value==="aborted" || value==="cancelled" ? t("runImprovements.cancelled") :
    value==="passed" || value==="failed" ? t("runImprovements."+value) : label("finished");
}
defineExpose({canCancel,ownWorkflow,cancel});
async function cancel() {
  const pending = position.value.pendingLocalLaunch;
  if (!canCancel.value || !pending) return;
  pending.stopping = true;
  try {
    if (pending.kind === "module") {
      if (!await props.run.cancelCollection(props.workspace.root,pending.token)) pending.stopping=false;
    } else if (pending.kind === "case" && props.projectLocator) await props.run.cancelSavedCase(props.workspace.root, props.projectLocator);
    else if (pending.kind === "suite") await props.testing.cancel(pending.id);
    else if (pending.kind === "workflow") await props.workflowDesign.cancel();
    else if (pending.kind === "stress") { await props.stress.stopPlan(); if(props.stress.running && props.stress.planState!=="stopping") {pending.stopping=false;notice.value=props.stress.error ?? "";} }
  } catch (error) { pending.stopping=false; props.reportError(error); }
}
</script>

<template>
  <RunLaunchForm ref="form" :choice="chosenCase" v-model:search="position.launchSearch" v-model:kind="kind" v-model:selected="selected" :kinds="kinds" :choices="choices" :reason="reason" :notice="notice"
    :loading="loading || reading" :busy="busy && position.pendingLocalLaunch?.id === selected" :disabled="busy || !!pendingOrigin || (!!workflow && !inputsValid)" @launch="start()">
    <SuiteSavedVersion v-if="caseDrafts.length && catalog" v-model="savedOnly" :affected="caseDrafts"
      :revision="catalog.context.revision" :disabled="busy" source="launch" />
    <dl class="launch-facts">
      <template v-if="chosenCase"><dt>{{ label('api') }}</dt><dd>{{ effectiveCase?.apiName ?? chosenCase.detail }}</dd><dt>{{ t('run.case') }}</dt><dd>{{ chosenCase.label }}</dd>
        <template v-if="chosenCase.dataRows"><dt>{{ label("data") }}</dt><dd>{{ chosenCase.dataRows === "file" ? label('dataDriven') : t("runImprovements.rows",{n:chosenCase.dataRows}) }}</dd></template>
      </template>
      <template v-else><dt>{{ label('scope') }}</dt>
      <dd v-if="kind === 'module'">{{ label('moduleScope') }}</dd>
      <dd v-else-if="suitePreview">{{ label('entries',{count:suitePreview.entries.length}) }}<small v-if="Number.isFinite(suitePreview.plannedExecutions)"> · {{ t('runImprovements.suiteSize',{n:suitePreview.plannedExecutions},suitePreview.plannedExecutions) }}</small></dd>
      <dd v-else-if="workflow">{{ label('nodes', {count: workflow.nodes.length}) }}<WorkflowScope :workflow="workflow" :workflows="catalog?.workflows" /></dd>
      <dd v-else>{{ label(kind) }}</dd></template>
      <dt>{{ label('environment') }}</dt><dd>{{ actualEnv?.name ?? (actualEnvId ? label('environment-unavailable') : t('editor.noEnv')) }}<small v-if="actualEnv && (savedPlan?.plan.environmentId || (suite?.environmentId && !environmentId))"> · {{ label('planEnvironment') }}</small></dd>
      <dt>{{ label('location') }}</dt><dd>{{ label('local') }}</dd>
      <template v-if="suite"><dt>{{ label('data') }}</dt><dd>{{ dataset?.name ?? (suitePreview?.sources?.length ? t('runImprovements.embedded',{n:suitePreview.sources.length}) : label('noData')) }}<span v-if="dataset"> · {{t('runImprovements.rows',{n:dataset.rows.length})}}</span></dd></template>
      <template v-if="savedPlan"><dt>{{ label('maxVus') }}</dt><dd>{{ savedPlan.plan.maxVus }}</dd></template>
    </dl>
    <PlanScope show-caps v-if="savedPlan && StressPlanSchema.safeParse(savedPlan.plan).success" :plan="savedPlan.plan" :workflows="catalog?.workflows" :cases="caseChoices" :chain="actualEnv?.chain" />
    <section v-if="kind === 'module' && collection" class="case-preview" data-testid="module-scope">
      <header><h4>{{ label('previewCases') }}</h4><span>{{ label('apis', {count: apiCount}) }} · {{ label('cases', {count: collection.cases.length}) }}</span></header>
      <div class="case-scroll" v-if="collection.cases.length"><table>
        <thead><tr><th>{{ label('api') }}</th><th>{{ t('run.case') }}</th></tr></thead>
        <tbody><tr v-for="item in collection.cases" :key="JSON.stringify([item.folderIds,item.apiId,item.caseId,item.scope])">
          <td>{{ item.apiName }}</td><td><button class="case-link" v-if="openTarget && projectLocator" @click="openTarget('case',item.caseId,{locator:{...projectLocator,collectionId:selected,folderIds:[...item.folderIds],apiId:item.apiId},caseId:item.caseId,scope:item.scope})">{{ item.caseName }}</button><template v-else>{{ item.caseName }}</template><small v-if="item.dataDriven"> · {{ label('dataDriven') }}</small></td>
        </tr></tbody>
      </table></div>
      <p v-for="item in collection.skipped" :key="JSON.stringify([item.folderIds,item.apiId])">{{ label('skippedCase', {name: item.apiName}) }}</p>
      <small v-if="collection.cases.some(item => item.dataDriven)">{{ label('rowsAfterRun') }}</small>
    </section>
    <label v-if="suite" class="draft-option"><input v-model="allowDraft" type="checkbox" /><span>{{ t('testing.allowDraft') }}</span></label>
    <RunWorkflowInputs launch v-if="workflow" :key="workflow.id" :workflow="workflow" @edit="savedOnly = false" @change="(value, valid) => { inputs = value; inputsValid = valid; }" />
    <section v-if="pendingOrigin" class="target-confirm">
      <p>{{ t('stress.targetConfirmation', {origin: pendingOrigin}) }}</p>
      <p>{{ t('stress.targetConfirmationRisk') }}</p>
      <div class="confirm-actions">
        <button type="button" class="confirm-primary" :disabled="busy || !!reason || !form?.selectionVisible" @click="start(true)">{{ t('stress.confirmOnce') }}</button>
        <button type="button" class="confirm-secondary" @click="stress.denyPlanTarget()">{{ t('stress.denyTarget') }}</button>
      </div>
    </section>
    <template #actions>
      <button v-if="suite && previewError" type="button" class="launch-secondary" data-testid="suite-preview-retry" :disabled="busy || loading || reading" @click="refresh++">{{ t("quality.scope") }}</button>
      <button v-if="lastResult" type="button" class="launch-secondary" data-testid="launch-share-result" @click="emit('collaboration', lastResult)">{{ t("collaboration.publishToProject") }}</button>
      <button v-if="debugHistoryId" type="button" class="launch-secondary" data-testid="launch-open-debug" @click="emit('open-debug-record', debugHistoryId)">{{ label("inspect") }}</button>
      <button v-if="archive" type="button" class="launch-secondary" data-testid="launch-open-record" @click="emit('records', archive)">{{ label('inspect') }}</button>
    </template>
  </RunLaunchForm>
</template>

<style scoped>
.launch-facts { margin: 0; }
.case-preview {
  border: 1px solid var(--border);
  border-radius: var(--radius-md, 8px);
  background: var(--bg);
  overflow: hidden;
}
.case-preview header {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px 10px;
  align-items: baseline;
  padding: 8px 10px;
  border-bottom: 1px solid var(--divider);
  background: var(--subtle);
}
.case-preview h4 { margin: 0; font-size: 12.5px; font-weight: 600; color: var(--text-secondary); }
.case-preview header span { font-size: 12px; color: var(--text-muted); font-variant-numeric: tabular-nums; }
.case-preview p { color: var(--text-muted); margin: 8px 10px; overflow-wrap: anywhere; font-size: 12.5px; }
.case-scroll { max-height: 240px; overflow: auto; }
.case-scroll table { width: 100%; border-collapse: collapse; }
.case-scroll th, .case-scroll td {
  border-bottom: 1px solid var(--divider);
  text-align: start;
  padding: 5px 10px;
  overflow-wrap: anywhere;
  font-size: 12.5px;
}
.case-scroll th {
  position: sticky;
  top: 0;
  background: var(--workbench-form-table-head);
  white-space: nowrap;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
}
.case-scroll tbody tr:hover td { background: var(--hover); }
.case-scroll tr:last-child td { border-bottom: 0; }
.case-link {font:inherit; border:none; padding:0; background:transparent; color:var(--accent); cursor:pointer;}
.case-preview small { color: var(--text-muted); font-size: 12px; }
.draft-option {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--text-secondary);
  cursor: pointer;
}
.draft-option input { accent-color: var(--accent); }
/* 压测目标二次确认：警告色卡片 + 唯一主操作 */
.target-confirm {
  padding: 10px 12px;
  border: 1px solid var(--warn-border);
  border-radius: var(--radius-md, 8px);
  background: var(--warn-weak);
}
.target-confirm p { margin: 0 0 6px; font-size: 12.5px; overflow-wrap: anywhere; }
.confirm-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.confirm-primary {
  min-height: 30px;
  padding: 4px 12px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm, 6px);
  background: var(--accent);
  color: var(--on-accent);
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color var(--dur-fast, 110ms) var(--ease-std, ease);
}
.confirm-primary:hover:not(:disabled) { background: var(--accent-hover); }
.confirm-primary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.confirm-primary:disabled { opacity: .5; cursor: not-allowed; }
.confirm-secondary,
.launch-secondary {
  min-height: 30px;
  padding: 4px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm, 6px);
  background: var(--control-bg);
  color: var(--text);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
  box-shadow: var(--shadow-xs);
  transition: background-color var(--dur-fast, 110ms) var(--ease-std, ease), border-color var(--dur-fast, 110ms) var(--ease-std, ease), color var(--dur-fast, 110ms) var(--ease-std, ease);
}
.confirm-secondary:hover,
.launch-secondary:hover { border-color: var(--accent-border); background: var(--accent-weak); color: var(--accent); }
.confirm-secondary:focus-visible,
.launch-secondary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
</style>

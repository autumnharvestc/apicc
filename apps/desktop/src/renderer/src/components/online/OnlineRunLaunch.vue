<script setup lang="ts">
import { displayCollections } from "../../../../shared/directoryOrder.js";
import RunElapsed from "../RunElapsed.vue";
import { debugVerdict } from "../../execution/debugVerdict.js";
import PlanScope from "../PlanScope.vue";
import WorkflowScope from "../WorkflowScope.vue";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { planEdits } from "../../stores/onlinePlanDrafts.js";
import { useWorkbenchPosition } from "../../stores/workbenchPosition.js";
import { resolveExecutionEnvironment, selectEffectiveCases } from "@apitern/core/domain/execution-selection";
import { StressPlanSchema } from "@apitern/core/schema";
import type { ApiAsset, ContractCollection, ContractFolder, JsonValue } from "@apitern/core";
import type { ApiLocator } from "../../../../shared/locations.js";
import type { OnlineExecutionStore } from "../../stores/onlineExecution.js";
import type { createOnlineProjectAdapter } from "../../stores/onlineProjectAdapter.js";
import { useCaseDrafts, workflowCaseTargets } from "../../execution/savedCaseGuard.js";
import SuiteSavedVersion from "../SuiteSavedVersion.vue";
import { onlineExecutionLocationIssue } from "../../onlineExecutionLocation.js";
import { onlineSessionErrorKey } from "../../i18n/index.js";
import { launchError, useLaunchMessages } from "../../execution/launchMessages.js";
import OnlineStressPreview from "./OnlineStressPreview.vue";
import OnlineSuiteFiles from "./OnlineSuiteFiles.vue";
import { useOnlineSuiteFiles } from "../../execution/onlineSuiteFiles.js";
import { previewOnlineSuite, runOnlineCase, runOnlineStress, runOnlineSuite, runOnlineWorkflow, type LaunchKind } from "../../execution/launch.js";
import { caseRoute, caseDataRows } from "../../../../shared/testing.js";
import RunLaunchForm from "../RunLaunchForm.vue";
import RunWorkflowInputs from "../RunWorkflowInputs.vue";

const props = defineProps<{ execution: OnlineExecutionStore; adapter: ReturnType<typeof createOnlineProjectAdapter>; readOnly?: boolean; dirtyStressPlanId?: string | null; reportError: (error: unknown) => void }>();
const emit = defineEmits<{ records: [runId: string] }>();
const { t, te } = useI18n();
const label = useLaunchMessages();
const kinds = ["case", "suite", "workflow", "stress"] as const;
const position = useWorkbenchPosition(() => scopeKey.value);
const kind = computed<LaunchKind>({ get: () => position.value.launchTarget?.kind ?? "case", set: kind => { position.value.launchSearch = ""; position.value.launchTarget = { kind, id: "" }; } });
const selected = computed({ get: () => position.value.launchTarget?.id ?? "", set: id => { position.value.launchTarget = { kind: kind.value, id }; } });
const allowDraft = ref(false);
const stressPreview = ref<InstanceType<typeof OnlineStressPreview>>();
const inputs = ref<Record<string, JsonValue>>(), validInputs = ref(false);
const busy = ref(false), launched = ref(""), notice = ref("");
let selectionEpoch = 0;
const project = computed(() => props.execution.confirmedProject());
const scopeKey = computed(() => JSON.stringify(props.execution.context));
const version = computed(() => props.execution.view?.assets.version);
const assets = computed(() => {
  const context = props.execution.context;
  if (!project.value || !context) return [];
  const entries: Array<{ locator: ApiLocator; asset: ApiAsset; modulePath: string }> = [];
  for (const collection of displayCollections(project.value)) {
    const visit = (container: ContractCollection | ContractFolder, folderIds: string[], names: string[]) => {
      for (const folder of container.folders) visit(folder, [...folderIds, folder.id], [...names, folder.name]);
      for (const asset of container.apis) entries.push({ asset, modulePath: names.join(" / "), locator: {
        workspaceId: context.scope.workspaceId, groupId: context.scope.groupId, projectId: project.value!.id, collectionId: collection.id, folderIds, apiId: asset.contract.id,
      } });
    };
    visit(collection, [], [collection.name]);
  }
  return entries;
});
const cases = computed(() => assets.value.flatMap(({ locator, asset, modulePath }) => asset.cases.map(testCase => ({
  id: JSON.stringify([locator, testCase.id, testCase.scope]), label: testCase.name,
  detail: [asset.contract.metadata.name, testCase.scope === "base" ? undefined : testCase.scope].filter(Boolean).join(" · "),
  locator, asset, testCase, modulePath, dataRows: caseDataRows(project.value!,testCase), caseId:testCase.id, scope:testCase.scope,
  route: { moduleId: locator.collectionId, apiId: locator.apiId, apiName: asset.contract.metadata.name, variant: testCase.scope,
    ...caseRoute(testCase.requestOverride ?? asset.contract.request) },
}))));
const form = ref<InstanceType<typeof RunLaunchForm>>();
const choices = computed(() => {
  if (kind.value === "case") return cases.value;
  if (kind.value === "suite") return (project.value?.suites ?? []).map(item => ({ id: item.id, label: item.name }));
  if (kind.value === "workflow") return (project.value?.workflows ?? []).map(item => ({ id: item.id, label: item.name }));
  return (project.value?.stressPlans ?? []).map(item => ({ id: item.id, label: item.name }));
});
const testCase = computed(() => kind.value === "case" ? cases.value.find(item => item.id === selected.value) : undefined);
const suite = computed(() => kind.value === "suite" ? project.value?.suites?.find(item => item.id === selected.value) : undefined);
const workflow = computed(() => kind.value === "workflow" ? project.value?.workflows.find(item => item.id === selected.value) : undefined);
const plan = computed(() => kind.value === "stress" ? project.value?.stressPlans?.find(item => item.id === selected.value)?.plan : undefined);
function planChain(id:string) {
  try {return project.value ? resolveExecutionEnvironment(project.value,id,environmentId.value).chain : [];}
  catch {return [];}
}
const suiteEnvironment = computed(() => props.execution.environmentId ?? suite.value?.environmentId);
const environmentId = computed(() => plan.value?.environmentId ?? suiteEnvironment.value);
const environment = computed(() => project.value?.environments.find(item => item.id === environmentId.value));
const dataset = computed(() => project.value?.datasets?.find(item => item.id === suite.value?.datasetId));
const agent = computed(() => {
  const location = props.execution.location;
  return location.kind === "agent" ? props.execution.agents?.agents.find(item => item.id === location.agentId) : undefined;
});
const suitePreview = computed(() => {
  if (!suite.value || !project.value) return null;
  const value = project.value;
  try {
    const resolved = previewOnlineSuite(value, assets.value.map(item => item.asset), version.value!, suite.value.id, allowDraft.value, props.execution.environmentId);
    const drivers=resolved.entries.flatMap(row=>row.cases).flatMap(({locator})=>{
      const chosen=cases.value.find(c=>c.locator.collectionId===locator.collectionId && c.locator.apiId===locator.apiId && c.caseId===locator.caseId && c.scope===locator.scope);
      return chosen?.testCase.dataDriver ? [chosen.testCase.dataDriver] : [];
    });
    return { plan: resolved, count: resolved.entries.length, drivers:drivers.length, planned:resolved.scale.needsFileRows ? undefined : resolved.scale.plannedExecutions, error: "" };
  } catch (error) { return { count: null, error: String(error).includes("suite-execution-limit") ? t("quality.suiteLimit") : String(error).includes("suite-data-unavailable") ? t("quality.emptySource") : launchError(error, label) }; }
});
const savedOnly = ref(false);
const files = useOnlineSuiteFiles(() => suitePreview.value?.plan, () => props.execution, () => { savedOnly.value = false; });
const { scope: fileScope, reviewed: filesReviewed, checking: checkingFiles } = files;
// Selecting a target opens its initial preview. Material edits alone never approve a new file.
watch([scopeKey, kind, selected], files.review, { immediate: true, flush: "sync" });
const workflowCatalog = computed(() => {
  const view = props.adapter.testing.view;
  if (workflow.value && view && view.context.root === props.adapter.editorRoot()
    && view.context.revision === version.value && view.context.project.projectId === project.value?.id) return view;
});
const caseTargets = computed(() => {
  const row = testCase.value;
  if (row) return [{ ...row.locator, caseId: row.caseId, scope: row.scope }];
  if (workflowCatalog.value && workflow.value) return workflowCaseTargets(workflowCatalog.value, workflow.value.id, environmentId.value);
  return suitePreview.value?.plan?.selections.map(item => item.locator);
});
const caseDrafts = useCaseDrafts(savedOnly, () => {
  const adapter = props.adapter, targets = caseTargets.value;
  if (!targets || !version.value || !project.value || !props.execution.context) return;
  const locator = { ...props.execution.context.scope, projectId: project.value.id };
  return { editor: adapter.editor, cases: adapter.cases, targets,
    context: { root: adapter.editorRoot(), project: locator, revision: version.value } };
});
watch([scopeKey,kind,selected,allowDraft,version,
  ()=>props.execution.hasProjectUpdates,()=>props.execution.environmentId,
  ()=>JSON.stringify(props.execution.location)],()=>{savedOnly.value=false;},{flush:"sync"});
const saveRequired = computed(() => {
  const { adapter, execution } = props;
  if (testCase.value) return false;
  if (suite.value && adapter.testing.otherDrafts?.().some(row=>row.kind==="suite" && row.asset.id===suite.value?.id)) return true;
  if (workflow.value && execution.context && adapter.workflowDesign.shelved?.(adapter.editorRoot(),adapter.locator()).some(row=>row.locator.workflowId===workflow.value?.id)) return true;
  return execution.dirty || !!suite.value && adapter.testing.suite?.id === suite.value.id && adapter.testing.dirty
    || !!workflow.value && adapter.workflowDesign.workflowId === workflow.value.id && (adapter.workflowDesign.dirty || adapter.workflowDesign.saving);
});
const blocked = computed(() => {
  const e = props.execution;
  if (!project.value || e.projectAccessLost || !e.visible) return label("unavailable");
  if (!selected.value) return "";
  if (e.hasProjectUpdates) return label("preview-changed");
  if (!choices.value.some(item => item.id === selected.value)) return label("target-unavailable");
  if (props.readOnly) return label("read-only");
  if (environmentId.value && !environment.value) return label("environment-unavailable");
  if (e.location.kind === "agent") {
    const issue = onlineExecutionLocationIssue(e);
    if (issue) return te(issue) ? t(issue) : issue.split(".").at(-1)!;
    if (!agent.value?.runtime) return label("agent-offline");
    const task = kind.value === "case" ? "debug" : kind.value;
    if (!agent.value.runtime.capabilities.includes(`task:${task}`) || task === "stress" && !agent.value.runtime.capabilities.includes("stress:local-workers-v1")) return label("agent-capability");
  }
  if (saveRequired.value) return label("save-before-running");
  if (caseDrafts.value.length && !savedOnly.value) return label("case-choice");
  if (workflow.value?.status === "draft") return label("workflow-draft");
  if (workflow.value && !caseTargets.value) return label("workflow-cases-unavailable");
  if (testCase.value) {
    try {
      const { locator, asset, testCase: chosen } = testCase.value;
      const chain = resolveExecutionEnvironment(project.value, locator.collectionId, e.environmentId).chain;
      if (selectEffectiveCases(asset.cases, chain, chosen.id)[0]?.scope !== chosen.scope) return label("scope-unavailable");
    } catch (error) { return launchError(error, label); }
  }
  if (suitePreview.value?.error) return suitePreview.value.error;
  if (plan.value) {
    const parked = planEdits(position.value).get(selected.value);
    if (selected.value === props.dirtyStressPlanId || parked && !parked.autoFill) return label("save-before-running");
    if (!StressPlanSchema.safeParse(plan.value).success) return label("invalid-stress");
  }
  return "";
});
const reason = computed(() => blocked.value || (plan.value && !stressPreview.value?.confirmed ? t("onlineStress.confirmationRequired") : ""));
watch(() => form.value?.selectionVisible, visible => { if (!visible) stressPreview.value?.reset(); });
watch(scopeKey, () => { launched.value = ""; busy.value = false; notice.value = ""; }, { flush: "sync" });
watch([scopeKey, kind, selected], () => { props.execution.invalidateStressConfirmation(); inputs.value = undefined; validInputs.value = false; allowDraft.value = false; }, { immediate: true, flush: "sync" });
watch([scopeKey, kind, selected, () => props.execution.environmentId, environmentId, () => props.execution.location.kind,
  () => props.execution.location.kind === "agent" ? props.execution.location.agentId : undefined], () => {
  selectionEpoch++; launched.value = ""; notice.value = "";
}, { flush: "sync" });
watch(version, (next, previous) => {
  if (selected.value && previous && next !== previous) notice.value = label("preview-changed");
});

let mounted = true;
onBeforeUnmount(() => { mounted = false; props.execution.invalidateStressConfirmation(); });

function failure(error: unknown) {
  const text = launchError(error, label);
  if (/(?:^|Error: )local-run-cancelled$/.test(text)) return t('runRecords.cancelledLocal');
  if (text === 'stress-confirmation-required') return t('onlineStress.originsRequired');
  const session = onlineSessionErrorKey(text);
  const code = text.match(/(?:^|Error: )([a-z][a-z-]+)(?:$|:)/)?.[1];
  const key = code && `onlineExecution.reasons.${code}`;
  return session ? t(session) : key && te(key) ? t(key) : text;
}
async function start() {
  const e = props.execution;
  if (!form.value?.selectionVisible || busy.value || e.running || reason.value || files.blocked.value || !selected.value || (workflow.value && !validInputs.value)) return;
  const scope = scopeKey.value, location = e.location.kind;
  const sameProject = () => mounted && scope === scopeKey.value;
  const epoch = selectionEpoch;
  const stillSelected = () => sameProject() && selectionEpoch === epoch;
  busy.value = true;
  notice.value = ""; launched.value = "";
  try {
    const previous = e.resultSelection;
    let pending: Promise<void>;
    if (testCase.value) {
      const { locator, testCase: chosen } = testCase.value;
      savedOnly.value = false;
      pending = runOnlineCase(e, locator, { caseId: chosen.id, scope: chosen.scope });
    } else if (suite.value) {
      if (fileScope.value && (!await files.verify() || !stillSelected() || !form.value?.selectionVisible || e.running || reason.value)) return;
      savedOnly.value = false;
      pending = runOnlineSuite(e, suite.value, allowDraft.value);
    } else if (workflow.value && workflowCatalog.value) {
      const choice = { catalog: workflowCatalog.value, environmentId: e.environmentId, savedOnly: savedOnly.value };
      savedOnly.value = false;
      pending = runOnlineWorkflow(e, workflow.value, inputs.value, props.adapter, choice);
    } else if (plan.value) pending = runOnlineStress(e, plan.value, selected.value);
    else return;
    const selection = e.resultSelection;
    const submittedId = selection && selection !== previous && "runId" in selection ? selection.runId : "";
    const reused = !!submittedId && !e.running;
    if (submittedId && stillSelected()) launched.value = submittedId;
    await pending;
    if (stillSelected()) notice.value = reused ? label("prior-submission") : location === "agent" ? label("accepted") : localConclusion(submittedId);
  } catch (error) {
    if (stillSelected()) {
      if (fileScope.value && /attachment-unavailable|preparation-failed/.test(String(error))) {
        files.cancel();
        launched.value = "";
        notice.value = t("quality.filesUnavailable");
        return;
      }
      notice.value = /version_conflict/.test(String(error)) ? label("preview-changed") : failure(error);
    }
  } finally { if (sameProject()) busy.value = false; }
}
const active = computed(()=>props.execution.submissions.find(run=>run.runId===props.execution.activeLocalRunId && run.pending));
function localConclusion(id:string) {
  const out=props.execution.submissions.find(run=>run.runId===id)?.result?.output;
  const verdict = !out ? undefined : out.kind==="debug" ? debugVerdict(out.result) : out.kind==="suite" ? out.result.suite?.verdict :
    out.kind==="workflow" ? out.result.verdict : out.kind==="stress" ? out.result.verdict.status : "failed";
  const suffix = verdict==="aborted" ? "cancelled" :
    verdict==="passed" || verdict==="failed" || verdict==="incomplete" || verdict==="skipped" ? verdict : "";
  return label("finished") + (suffix ? " · "+t("runImprovements."+suffix) : "");
}
async function cancel() {
  const epoch = selectionEpoch;
  try { await props.execution.cancelLocal(); }
  catch (error) { if (mounted && selectionEpoch === epoch) notice.value = failure(error); }
}
</script>

<template>
  <div v-if="active" class="active-launch" role="status" data-testid="active-run">
    <strong>{{ active.targetName || label('local') }} · {{ label("local") }}</strong>
    {{ t(active.stopRequested ? "runImprovements.stopping" : "runImprovements.active") }}
    <RunElapsed :start="active.submittedAt" />
    <button class="btn-secondary" @click="emit('records',active.runId)">{{ label("inspect") }}</button>
    <button data-testid="launch-cancel" type="button" class="btn-secondary" :disabled="active.stopRequested" @click="cancel">{{ label("cancel") }}</button>
  </div>
  <RunLaunchForm ref="form" :choice="testCase" v-model:search="position.launchSearch" v-model:kind="kind" v-model:selected="selected" :kinds="kinds" :choices="choices" :reason="blocked"
    :notice="notice" :busy="!!launched && (busy || execution.running)" :disabled="busy || execution.running || !!reason || files.blocked.value || !!workflow && !validInputs" @launch="start">
    <SuiteSavedVersion v-if="caseDrafts.length && execution.view" v-model="savedOnly" :affected="caseDrafts"
      :revision="execution.view.assets.version" :disabled="busy || execution.running || execution.hasProjectUpdates" source="launch" />
    <dl class="launch-facts">
      <template v-if="testCase"><dt>{{ label("api") }}</dt><dd>{{ testCase.asset.contract.metadata.name }}</dd><dt>{{ t("run.case") }}</dt><dd>{{ testCase.testCase.name }}</dd>
        <template v-if="testCase.dataRows"><dt>{{ label("data") }}</dt><dd>{{ testCase.dataRows === "file" ? label('dataDriven') : t("runImprovements.rows",{n:testCase.dataRows}) }}</dd></template>
      </template>
      <template v-else><dt>{{ label("scope") }}</dt><dd v-if="suite">{{ suitePreview?.count == null ? label("suite") : label("entries", { count: suitePreview.count }) }}<small v-if="suitePreview?.planned != null"> · {{ t('runImprovements.suiteSize',{n:suitePreview.planned},suitePreview.planned) }}</small></dd>
      <dd v-else-if="workflow">{{ label("nodes", { count: workflow.nodes.length }) }}<WorkflowScope :workflow="workflow" :workflows="project?.workflows" /></dd>
      <dd v-else>{{ label(kind) }}</dd></template>
      <dt>{{ label("environment") }}</dt><dd>{{ environment?.name ?? (environmentId ? label("environment-unavailable") : t("onlineExecution.baseEnvironment")) }}<small v-if="environment && (plan?.environmentId || (suite?.environmentId && !execution.environmentId))"> · {{ label("planEnvironment") }}</small></dd>
      <dt>{{ label("location") }}</dt><dd>{{ execution.location.kind === "local" ? label("local") : agent?.name ?? label("agent-offline") }}</dd>
      <template v-if="suite"><dt>{{ label("data") }}</dt><dd>{{ dataset?.name ?? (suitePreview?.drivers ? t("runImprovements.embedded",{n:suitePreview.drivers}) : label("noData")) }}<span v-if="dataset"> · {{t('runImprovements.rows',{n:dataset.rows.length})}}</span></dd></template>
    </dl>
    <OnlineSuiteFiles v-if="fileScope" :rows="fileScope.rows" :issue="fileScope.issue" :reviewed="filesReviewed" :checking="checkingFiles">
      <p v-if="filesReviewed && suitePreview?.plan?.scale.needsFileRows">{{ t("quality.fileRows") }}</p>
      <button v-if="filesReviewed" type="button" class="launch-action" data-testid="launch-suite-cancel" @click="files.cancel">{{ t("testing.cancelPreview") }}</button>
      <button v-else type="button" class="launch-action" data-testid="launch-suite-review" :disabled="busy || !fileScope.ready" @click="files.review">{{ t("quality.reviewAgain") }}</button>
    </OnlineSuiteFiles>
    <label v-if="suite" class="launch-check"><input v-model="allowDraft" type="checkbox" />{{ t("testing.allowDraft") }}</label>
    <RunWorkflowInputs launch v-if="workflow" :key="workflow.id" :workflow="workflow" @edit="savedOnly = false" @change="(values, valid) => { inputs = values; validInputs = valid; }" />
    <PlanScope v-if="plan && StressPlanSchema.safeParse(plan).success" :plan="plan" :workflows="project?.workflows" :cases="cases" :chain="planChain" />
    <fieldset v-if="plan" class="stress-launch">
      <legend>{{ t("onlineStress.confirm") }}</legend>
      <OnlineStressPreview ref="stressPreview" launch :execution="execution" :plan="plan" :plan-id="selected"
        :blocked="!!blocked || !form?.selectionVisible" :busy="busy" @confirmed="notice = ''" />
    </fieldset>
    <template #actions>
      <button v-if="launched && !active" type="button" class="launch-action" @click="emit('records', launched)">{{ label("inspect") }}</button>
    </template>
  </RunLaunchForm>
</template>
<style scoped>
/* —— 本次执行摘要 —— */
.launch-facts{margin:0;column-gap:12px}
.launch-facts .num{font-variant-numeric:tabular-nums}
.launch-check{display:flex;align-items:center;gap:6px;margin-top:12px;color:var(--text-secondary);font-size:var(--font-size-sm)}
.launch-check input{accent-color:var(--accent)}

/* —— 压测确认分组：标签在上、校验错误紧贴字段 —— */
.stress-launch{min-width:0;display:grid;gap:10px;margin:12px 0 0;padding:12px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--subtle)}
.stress-launch legend{padding:0 4px;color:var(--text-muted);font-size:var(--font-size-xs);font-weight:600}
/* —— 按钮：主/次/危险 —— */
.launch-action{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:28px;padding:4px 12px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--control-bg);color:var(--text);font:inherit;font-size:var(--font-size-sm);font-weight:500;cursor:pointer;box-shadow:var(--shadow-xs);transition:background-color var(--dur-fast) var(--ease-std),border-color var(--dur-fast) var(--ease-std),color var(--dur-fast) var(--ease-std)}
.launch-action:hover:not(:disabled){border-color:var(--accent-border);background:var(--accent-weak);color:var(--accent)}
.launch-action:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.launch-action:disabled{cursor:not-allowed;opacity:.5;box-shadow:none}
.launch-action-danger{color:var(--fail);border-color:var(--fail-border);background:var(--fail-weak);box-shadow:none}
.launch-action-danger:hover:not(:disabled){border-color:var(--fail);background:var(--fail-weak);color:var(--fail)}
</style>

<style scoped>
.active-launch { display:flex;align-items:center;gap:10px;padding:6px 14px;background:var(--accent-weak); }
.active-launch strong{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
</style>

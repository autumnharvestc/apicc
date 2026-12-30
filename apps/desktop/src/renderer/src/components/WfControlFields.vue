<script setup lang="ts">
import { computed, ref, inject, type ComputedRef } from "vue";
import type { WorkflowPropertyDraft } from "../stores/workflowDesign.js";
import { useI18n } from "vue-i18n";
import type { JsonValue, WorkflowNode, WorkflowPredicate, WorkflowValue, WorkflowV2 } from "@apitern/core";
import { JsonValueSchema, WorkflowPredicateSchema, WorkflowValueSchema } from "@apitern/core/schema";
import { DeleteOutlined, PlusOutlined } from "@ant-design/icons-vue";

// Recursive structured editors share one vocabulary and never execute expressions.
type Call = Extract<WorkflowNode, { kind: "subflow" }>;
type Definitions = WorkflowV2["inputs"];
const props = withDefaults(defineProps<{
  mode?: "node" | "workflow" | "value" | "predicate" | "values" | "outputs" | "definitions" | "call";
  trail?: Array<string | number | null>;
  node?: WorkflowNode; workflow?: WorkflowV2; value?: WorkflowValue; predicate?: WorkflowPredicate;
  values?: Record<string, WorkflowValue>; outputs?: Record<string, string>; definitions?: Definitions;
  call?: Pick<Call, "workflowId" | "inputs" | "outputs">;
  workflows?: Array<{ id: string; name: string }>; depth?: number;
}>(), { mode: "node", workflows: () => [], depth: 1 });
const emit = defineEmits<{
  node: [value: WorkflowNode]; workflow: [value: WorkflowV2]; value: [value: WorkflowValue]; predicate: [value: WorkflowPredicate];
  values: [value: Record<string, WorkflowValue>]; outputs: [value: Record<string, string>]; definitions: [value: Definitions];
  call: [value: Pick<Call, "workflowId" | "inputs" | "outputs">]; navigate: [id: string];
}>();
const { t } = useI18n();
const error = ref("");
const drafts = inject<ComputedRef<Record<string, WorkflowPropertyDraft>>>("wf-property-drafts", computed(() => ({})));
// The path includes the node and each nested predicate, branch or mapping identity.
// A pending edit stays with its workflow when another node or project is selected.
const nextTrail = (...parts: Array<string | number>) => [...(props.trail ?? [props.node?.id ?? null]), ...parts];
// Match complete path segments. An edit under item 10 must not match item 1.
function hasDraft(...parts: Array<string | number>) {
  const key = JSON.stringify(nextTrail(...parts));
  const prefix = key.slice(0, -1) + ",";
  return Object.keys(drafts.value).some(id => id === key || id.startsWith(prefix));
}
// Removing any preceding row would silently attach an indexed edit to its neighbour.
// Rows after the final pending edit can still be removed.
const lastPendingRow = computed(() => {
  const predicate = props.predicate;
  if (predicate && "items" in predicate) {
    for (let index = predicate.items.length - 1; index >= 0; index--) {
      if (hasDraft("item", index)) return index;
    }
  }
  return -1;
});
function removeCondition(index: number) {
  const predicate = props.predicate;
  if (!predicate || !("items" in predicate) || predicate.items.length <= 1 || index <= lastPendingRow.value) return;
  setPredicate({ ...predicate, items: predicate.items.filter((_, i) => i !== index) } as WorkflowPredicate);
}
function property(value: string | number | undefined, field: string, child?: string) {
  const trail = nextTrail(field, child ?? "");
  const id = JSON.stringify(trail);
  const current = drafts.value[id];
  return {
    value: current?.raw ?? value,
    "data-wf-property": id,
    "aria-invalid": current?.message ? "true" as const : undefined,
    onInput(event: Event) {
      const raw = text(event);
      if (raw === String(value ?? "")) delete drafts.value[id];
      else drafts.value[id] = { nodeId: trail[0] as string | null, raw, field };
    },
    onBlur(event: Event) {
      const pending = drafts.value[id];
      if (pending && !pending.message) event.target?.dispatchEvent(new Event("change"));
    },
  };
}
function commit(event: Event, action: () => void) {
  const input = event.target as HTMLInputElement;
  const id = input.dataset.wfProperty!;
  error.value = "";
  action();
  if (error.value) {
    const trail = JSON.parse(id);
    drafts.value[id] = { nodeId: trail[0], field: trail.at(-2), raw: input.value, message: error.value };
    error.value = "";
  } else delete drafts.value[id];
}
const literal = (): WorkflowValue => ({ kind: "literal", value: null });
const initialPredicate = (): WorkflowPredicate => ({ op: "eq", left: { kind: "ref", source: "vars", path: [] }, right: literal() });
const sources = ["inputs", "vars", "env", "previous", "error", "loop"] as const;
const ops = ["eq", "neq", "lt", "lte", "gt", "gte", "exists", "notExists", "and", "or", "not"] as const;
const choices=inject<ComputedRef<ReturnType<typeof import("../wf/inputs.js").variableChoices>>>("wf-choices",computed(()=>[]));
function chooseValue(event:Event) {
  const el=event.target as HTMLSelectElement;
  const choice=choices.value[el.selectedIndex-1];
  if(choice)emit("value",{kind:"ref",source:choice.source,path:[choice.name]});
  el.selectedIndex=0;
}
function text(event: Event) { return (event.target as HTMLInputElement).value; }
function checked(event: Event) { return (event.target as HTMLInputElement).checked; }
function guard(action: () => void) { try { action(); error.value = ""; } catch (e) { error.value = e instanceof Error && e.name === "Error" ? e.message : t("wf.control.invalidJson"); } }
function json(event: Event, accept: (value: JsonValue) => void) { guard(() => accept(JsonValueSchema.parse(JSON.parse(text(event))))); }
function number(event: Event, accept: (value: number) => void, min: number, max = Number.MAX_SAFE_INTEGER) {
  guard(() => { const raw = text(event); const value = Number(raw); if (!raw || !Number.isInteger(value) || value < min || value > max) throw new Error(t("wf.control.numberRange", { min, max })); accept(value); });
}
function setNode(patch: Partial<WorkflowNode>) { if (props.node) emit("node", { ...props.node, ...patch } as WorkflowNode); }
const policy = computed(() => props.node?.policy ?? {});
function setPolicy(patch: Partial<NonNullable<WorkflowNode["policy"]>>) { setNode({ policy: { ...policy.value, ...patch } }); }
function valueKind(kind: string) { emit("value", kind === "ref" ? { kind: "ref", source: "vars", path: [] } : literal()); }
function path(event: Event) { guard(() => { if (props.value?.kind !== "ref") return; emit("value", WorkflowValueSchema.parse({ ...props.value, path: JSON.parse(text(event)) })); }); }
function predicateOp(op: WorkflowPredicate["op"]) {
  const previous = props.predicate;
  if (op === "and" || op === "or") emit("predicate", { op, items: previous && (previous.op === "and" || previous.op === "or") ? previous.items : [initialPredicate()] });
  else if (op === "not") emit("predicate", { op, item: previous?.op === "not" ? previous.item : initialPredicate() });
  else if (op === "exists" || op === "notExists") emit("predicate", { op, value: previous && "value" in previous ? previous.value : literal() });
  else emit("predicate", { op, left: previous && "left" in previous ? previous.left : literal(), right: previous && "right" in previous ? previous.right : literal() });
}
function setPredicate(value: WorkflowPredicate) { guard(() => emit("predicate", WorkflowPredicateSchema.parse(value))); }
function unique(record: object, stem: string) { let index = 1; while (Object.hasOwn(record, `${stem}${index}`)) index++; return `${stem}${index}`; }
function rename<T>(record: Record<string, T>, old: string, name: string, accept: (value: Record<string, T>) => void) {
  guard(() => { if (!name.trim() || (name !== old && Object.hasOwn(record, name))) throw new Error(t("wf.control.uniqueName")); accept(Object.fromEntries(Object.entries(record).map(([key, value]) => [key === old ? name : key, value]))); });
}
function without<T>(record: Record<string, T>, key: string) { return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key)); }
function setRetry(enabled: boolean) {
  if (props.node?.kind !== "request") return;
  emit("node", { ...props.node, policy: { ...props.node.policy, retry: enabled ? { maxAttempts: 2, retryOn: ["transport"], delayMs: 0, backoff: "fixed", allowRepeatSideEffects: false } : undefined } });
}
function retryPatch(patch: Partial<NonNullable<Extract<WorkflowNode, { kind: "request" }>["policy"]>["retry"]>) {
  if (props.node?.kind !== "request" || !props.node.policy?.retry) return;
  emit("node", { ...props.node, policy: { ...props.node.policy, retry: { ...props.node.policy.retry, ...patch } } });
}
function handler(role: "onError" | "finally", id: string) {
  setPolicy({ [role]: id ? { workflowId: id, timeoutMs: 5000, ...(role === "onError" ? { mode: "propagate" } : {}) } : undefined });
}
function addBranch() { if (props.node?.kind === 'parallel') setNode({ branches: [...props.node.branches, { id: crypto.randomUUID(), workflowId: props.workflows[0]?.id ?? props.node.branches[0]!.workflowId, inputs: {}, outputs: {} }] }); }
function setLimits(patch: Partial<WorkflowV2['limits']>) { if (props.workflow) emit('workflow', { ...props.workflow, limits: { ...props.workflow.limits, ...patch } }); }
function commitLoopCount(event: Event) {
  const loop = props.node;
  if (loop?.kind !== "loop") return;
  commit(event, () => number(event, value => setNode({ count: value }), 0, loop.maxIterations));
}
function setLoopMax(value: number) { if (props.node?.kind !== 'loop') return; if ((props.node.count ?? 0) > value) throw new Error(t('wf.control.countBudget')); setNode({ maxIterations: value }); }
</script>

<template>
  <div class="wf-controls" :data-editor="mode">
    <template v-if="mode === 'value' && value">
      <label class="field">
        <span class="field-label">{{ t('wf.control.source') }}</span>
        <select :value="value.kind" data-testid="wf-value-kind" :disabled="hasDraft()" @change="valueKind(text($event))"><option value="literal">{{ t('wf.control.literal') }}</option><option value="ref">{{ t('wf.control.reference') }}</option></select>
      </label>
      <select v-if="choices.length" data-testid="wf-choices" :disabled="hasDraft()" :aria-label="t('wf.entry.source')" @change="chooseValue">
        <option value="">{{t('wf.entry.source')}}</option>
        <option v-for="(choice,index) in choices" :key="index" :value="index">{{choice.owner || t('wf.entry.inputs')}} · {{choice.name}}</option>
      </select>
      <template v-if="value.kind === 'ref'">
        <label class="field">
          <span class="field-label">{{ t('wf.control.source') }}</span>
          <select :value="value.source" data-testid="wf-value-source" @change="emit('value', { ...value, source: text($event) as typeof value.source })"><option v-for="source in sources" :key="source" :value="source">{{ t(`wf.control.sources.${source}`) }}</option></select>
        </label>
        <label class="field">
          <span class="field-label">{{ t('wf.control.path') }}</span>
          <input v-bind="property(JSON.stringify(value.path), 'path')" data-testid="wf-value-path" @change="commit($event, () => path($event))" />
        </label>
      </template>
      <label v-else class="field">
        <span class="field-label">{{ t('wf.control.jsonValue') }}</span>
        <input v-bind="property(JSON.stringify(value.value), 'jsonValue')" data-testid="wf-value-literal" @change="commit($event, () => json($event, value => emit('value', { kind: 'literal', value })))" />
      </label>
    </template>
    <template v-else-if="mode === 'predicate' && predicate">
      <label class="field">
        <span class="field-label">{{ t('wf.control.operator') }}</span>
        <select :value="predicate.op" data-testid="wf-predicate-op" :disabled="hasDraft()" @change="predicateOp(text($event) as WorkflowPredicate['op'])"><option v-for="op in ops" :key="op" :value="op">{{ t(`wf.control.ops.${op}`) }}</option></select>
      </label>
      <template v-if="'left' in predicate">
        <WfControlFields :trail="nextTrail('left')" mode="value" :value="predicate.left" @value="setPredicate({ ...predicate, left: $event } as WorkflowPredicate)" />
        <WfControlFields :trail="nextTrail('right')" mode="value" :value="predicate.right" @value="setPredicate({ ...predicate, right: $event } as WorkflowPredicate)" />
      </template>
      <WfControlFields :trail="nextTrail('value')" v-else-if="'value' in predicate" mode="value" :value="predicate.value" @value="setPredicate({ ...predicate, value: $event } as WorkflowPredicate)" />
      <WfControlFields :trail="nextTrail('not')" v-else-if="predicate.op === 'not' && depth < 32" mode="predicate" :predicate="predicate.item" :depth="depth + 1" @predicate="setPredicate({ op: 'not', item: $event })" />
      <template v-else-if="'items' in predicate && depth < 32">
        <fieldset v-for="(item, index) in predicate.items" :key="index" class="row">
          <div class="row-head">
            <span class="row-index">{{ index + 1 }}</span>
            <button type="button" class="row-action danger" data-testid="wf-condition-delete"
              :disabled="predicate.items.length === 1 || index <= lastPendingRow"
              :title="t(index <= lastPendingRow ? 'wf.control.correctInputs' : 'common.delete')"
              :aria-label="t('common.delete')" @click="removeCondition(index)"><DeleteOutlined aria-hidden="true" /></button>
          </div>
          <WfControlFields :trail="nextTrail('item', index)" mode="predicate" :predicate="item" :depth="depth + 1" @predicate="setPredicate({ ...predicate, items: predicate.items.map((p, i) => i === index ? $event : p) } as WorkflowPredicate)" />
        </fieldset>
        <button type="button" class="row-add" @click="setPredicate({ ...predicate, items: [...predicate.items, initialPredicate()] } as WorkflowPredicate)"><PlusOutlined aria-hidden="true" /> {{ t('wf.control.addCondition') }}</button>
      </template>
    </template>
    <template v-else-if="mode === 'values'">
      <fieldset v-for="(item, key) in values" :key="key" class="row">
        <div class="row-head">
          <label class="field field-grow">
            <span class="field-label">{{ t('wf.control.name') }}</span>
            <input v-bind="property(key, 'name', String(key))" data-testid="wf-map-name" :disabled="hasDraft('mapping', String(key))" @change="commit($event, () => rename(values ?? {}, String(key), text($event), value => emit('values', value)))" />
          </label>
          <button type="button" class="row-action danger" :title="t('common.delete')" :aria-label="t('common.delete')" :disabled="hasDraft('name',String(key)) || hasDraft('mapping',String(key))" @click="emit('values', without(values ?? {}, String(key)))"><DeleteOutlined aria-hidden="true" /></button>
        </div>
        <WfControlFields :trail="nextTrail('mapping', String(key))" mode="value" :value="item" @value="emit('values', { ...values, [key]: $event })" />
      </fieldset>
      <p v-if="!Object.keys(values ?? {}).length" class="empty-hint">{{ t('desktopPresentation.empty') }}</p>
      <button type="button" class="row-add" data-testid="wf-map-add" @click="emit('values', { ...values, [unique(values ?? {}, 'value')]: literal() })"><PlusOutlined aria-hidden="true" /> {{ t('wf.control.addMapping') }}</button>
    </template>
    <template v-else-if="mode === 'outputs'">
      <fieldset v-for="(target, key) in outputs" :key="key" class="row">
        <div class="row-head">
          <label class="field field-grow">
            <span class="field-label">{{ t('wf.control.outputName') }}</span>
            <input v-bind="property(key, 'outputName', String(key))" :disabled="hasDraft('targetVariable', String(key))" @change="commit($event, () => rename(outputs ?? {}, String(key), text($event), value => emit('outputs', value)))" />
          </label>
          <button type="button" class="row-action danger" :title="t('common.delete')" :aria-label="t('common.delete')" :disabled="hasDraft('outputName',String(key)) || hasDraft('targetVariable',String(key))" @click="emit('outputs', without(outputs ?? {}, String(key)))"><DeleteOutlined aria-hidden="true" /></button>
        </div>
        <label class="field">
          <span class="field-label">{{ t('wf.control.targetVariable') }}</span>
          <input v-bind="property(target, 'targetVariable', String(key))" data-testid="wf-output-target" @change="commit($event, () => guard(() => { if (!text($event)) throw new Error(t('wf.control.uniqueName')); emit('outputs', { ...outputs, [key]: text($event) }); }))" />
        </label>
      </fieldset>
      <p v-if="!Object.keys(outputs ?? {}).length" class="empty-hint">{{ t('desktopPresentation.empty') }}</p>
      <button type="button" class="row-add" data-testid="wf-output-add" @click="emit('outputs', { ...outputs, [unique(outputs ?? {}, 'output')]: unique(Object.fromEntries(Object.values(outputs ?? {}).map(value => [value, true])), 'variable') })"><PlusOutlined aria-hidden="true" /> {{ t('wf.control.addMapping') }}</button>
    </template>
    <template v-else-if="mode === 'definitions'">
      <fieldset v-for="(definition, key) in definitions" :key="key" class="row">
        <div class="row-head">
          <label class="field field-grow">
            <span class="field-label">{{ t('wf.control.name') }}</span>
            <input v-bind="property(key, 'name', String(key))" :disabled="hasDraft('default', String(key))" @change="commit($event, () => rename(definitions ?? {}, String(key), text($event), value => emit('definitions', value)))" />
          </label>
          <button type="button" class="row-action danger" :title="t('common.delete')" :aria-label="t('common.delete')" :disabled="hasDraft('name',String(key)) || hasDraft('default',String(key))" @click="emit('definitions', without(definitions ?? {}, String(key)))"><DeleteOutlined aria-hidden="true" /></button>
        </div>
        <label class="check"><input type="checkbox" :checked="definition.required" @change="emit('definitions', { ...definitions, [key]: { ...definition, required: checked($event) } })" /><span>{{ t('wf.control.required') }}</span></label>
        <label class="field">
          <span class="field-label">{{ t('wf.control.default') }}</span>
          <input v-bind="property(definition.default === undefined ? '' : JSON.stringify(definition.default), 'default', String(key))" @change="commit($event, () => text($event) === '' ? emit('definitions', { ...definitions, [key]: { required: definition.required } }) : json($event, value => emit('definitions', { ...definitions, [key]: { ...definition, default: value } })))" />
        </label>
      </fieldset>
      <p v-if="!Object.keys(definitions ?? {}).length" class="empty-hint">{{ t('desktopPresentation.empty') }}</p>
      <button type="button" class="row-add" data-testid="wf-input-add" @click="emit('definitions', { ...definitions, [unique(definitions ?? {}, 'input')]: { required: false } })"><PlusOutlined aria-hidden="true" /> {{ t('wf.control.addInput') }}</button>
    </template>
    <template v-else-if="mode === 'call' && call">
      <label class="field">
        <span class="field-label">{{ t('wf.control.workflow') }}</span>
        <select :value="call.workflowId" data-testid="wf-call-workflow" @change="emit('call', { ...call, workflowId: text($event) })"><option v-if="!workflows.some(w => w.id === call!.workflowId)" :value="call.workflowId">{{ call.workflowId }}</option><option v-for="item in workflows" :key="item.id" :value="item.id">{{ item.name }}</option></select>
      </label>
      <button type="button" class="link-action" data-testid="wf-reference-open" @click="emit('navigate', call.workflowId)">{{ t('wf.control.openReference') }}</button>
      <h4 class="group-title">{{ t('wf.control.inputMappings') }}</h4><WfControlFields :trail="nextTrail('callInputs')" mode="values" :values="call.inputs" @values="emit('call', { ...call, inputs: $event })" />
      <h4 class="group-title">{{ t('wf.control.outputMappings') }}</h4><WfControlFields :trail="nextTrail('callOutputs')" mode="outputs" :outputs="call.outputs" @outputs="emit('call', { ...call, outputs: $event })" />
      <p class="hint">{{ t('wf.control.callIsolation') }}</p>
    </template>
    <template v-else-if="mode === 'workflow' && workflow">
      <h4 class="group-title">{{ t('wf.control.inputs') }}</h4><WfControlFields :trail="nextTrail('inputs')" mode="definitions" :definitions="workflow.inputs" @definitions="emit('workflow', { ...workflow, inputs: $event })" />
      <h4 class="group-title">{{ t('wf.control.outputs') }}</h4><WfControlFields :trail="nextTrail('outputs')" mode="values" :values="workflow.outputs" @values="emit('workflow', { ...workflow, outputs: $event })" />
      <label class="field">
        <span class="field-label">{{ t('wf.control.concurrency') }}</span>
        <input type="number" min="1" max="32" v-bind="property(workflow.limits.maxConcurrency, 'concurrency')" @change="commit($event, () => number($event, value => setLimits({ maxConcurrency: value }), 1, 32))" />
      </label>
      <label class="field">
        <span class="field-label">{{ t('wf.control.rootTimeout') }}</span>
        <input type="number" min="1" max="3600000" v-bind="property(workflow.limits.timeoutMs, 'rootTimeout')" @change="commit($event, () => number($event, value => setLimits({ timeoutMs: value }), 1, 3600000))" />
      </label>
    </template>
    <template v-else-if="node">
      <WfControlFields :trail="nextTrail('assignments')" v-if="node.kind === 'assign'" mode="values" :values="node.assignments" @values="setNode({ assignments: $event })" />
      <label v-if="node.kind === 'delay'" class="field">
        <span class="field-label">{{ t('wf.control.delay') }}</span>
        <input type="number" min="0" v-bind="property(node.delayMs, 'delay')" data-testid="wf-delay" @change="commit($event, () => number($event, value => setNode({ delayMs: value }), 0))" />
      </label>
      <WfControlFields :trail="nextTrail('predicate')" v-if="node.kind === 'assert' || node.kind === 'condition'" mode="predicate" :predicate="node.predicate" @predicate="setNode({ predicate: $event })" />
      <template v-if="node.kind === 'subflow' || node.kind === 'loop'">
        <WfControlFields :trail="nextTrail('call')" mode="call" :call="node" :workflows="workflows" @call="setNode($event)" @navigate="emit('navigate', $event)" />
      </template>
      <template v-if="node.kind === 'loop'">
        <label class="field">
          <span class="field-label">{{ t('wf.control.loopMode') }}</span>
          <select :value="node.count === undefined ? 'while' : 'count'" data-testid="wf-loop-mode" :disabled="hasDraft('while') || hasDraft('count')" @change="setNode(text($event) === 'count' ? { count: 1, while: undefined } : { count: undefined, while: initialPredicate() })"><option value="count">{{ t('wf.control.count') }}</option><option value="while">{{ t('wf.control.while') }}</option></select>
        </label>
        <label v-if="node.count !== undefined" class="field">
          <span class="field-label">{{ t('wf.control.count') }}</span>
          <input type="number" min="0" :max="node.maxIterations" v-bind="property(node.count, 'count')" data-testid="wf-loop-count" @change="commitLoopCount($event)" />
        </label>
        <WfControlFields :trail="nextTrail('while')" v-else mode="predicate" :predicate="node.while" @predicate="setNode({ while: $event })" />
        <label class="field">
          <span class="field-label">{{ t('wf.control.maxIterations') }}</span>
          <input type="number" min="1" max="10000" v-bind="property(node.maxIterations, 'maxIterations')" data-testid="wf-loop-max" @change="commit($event, () => number($event, setLoopMax, 1, 10000))" />
        </label>
        <label class="check"><input type="checkbox" :checked="!!node.until" data-testid="wf-until-enable" :disabled="hasDraft('until')" @change="setNode({ until: checked($event) ? initialPredicate() : undefined })" /><span>{{ t('wf.control.until') }}</span></label>
        <WfControlFields :trail="nextTrail('until')" v-if="node.until" mode="predicate" :predicate="node.until" @predicate="setNode({ until: $event })" />
        <p class="hint">{{ t('wf.control.loopHint') }}</p>
      </template>
      <template v-if="node.kind === 'parallel'">
        <label class="field">
          <span class="field-label">{{ t('wf.control.join') }}</span>
          <select :value="node.join" data-testid="wf-join" @change="setNode({ join: text($event) as 'all' | 'any-success' })"><option value="all">{{ t('wf.control.all') }}</option><option value="any-success">{{ t('wf.control.anySuccess') }}</option></select>
        </label>
        <p class="hint">{{ t('wf.control.parallelHint') }}</p>
        <fieldset v-for="(branch, index) in node.branches" :key="branch.id" class="row"><legend>{{ t('wf.control.branch', { n: index + 1 }) }}</legend>
          <WfControlFields :trail="nextTrail('branch', branch.id)" mode="call" :call="branch" :workflows="workflows" @call="setNode({ branches: node.branches.map((b, i) => i === index ? { ...b, ...$event } : b) })" @navigate="emit('navigate', $event)" />
          <button type="button" class="row-action danger self-end" :disabled="node.branches.length <= 2 || hasDraft('branch',branch.id)" :title="t('common.delete')" :aria-label="t('common.delete')" @click="setNode({ branches: node.branches.filter((_, i) => i !== index) })"><DeleteOutlined aria-hidden="true" /> {{ t('common.delete') }}</button>
        </fieldset>
        <button type="button" class="row-add" data-testid="wf-branch-add" @click="addBranch"><PlusOutlined aria-hidden="true" /> {{ t('wf.control.addBranch') }}</button>
      </template>
      <details class="wf-policy"><summary>{{ t('wf.control.policy') }}</summary>
      <label class="field">
        <span class="field-label">{{ t('wf.control.nodeTimeout') }}</span>
        <input type="number" min="1" max="3600000" v-bind="property(policy.timeoutMs ?? '', 'nodeTimeout')" data-testid="wf-node-timeout" @change="commit($event, () => text($event) === '' ? setPolicy({ timeoutMs: undefined }) : number($event, value => setPolicy({ timeoutMs: value }), 1, 3600000))" />
      </label>
      <template v-if="node.kind === 'request'">
        <label class="check"><input type="checkbox" :checked="!!node.policy?.retry" data-testid="wf-retry-enable" :disabled="hasDraft('maxAttempts') || hasDraft('retryDelay')" @change="setRetry(checked($event))" /><span>{{ t('wf.control.retry') }}</span></label>
        <template v-if="node.policy?.retry">
          <label class="field">
            <span class="field-label">{{ t('wf.control.maxAttempts') }}</span>
            <input type="number" min="1" max="5" v-bind="property(node.policy.retry.maxAttempts, 'maxAttempts')" data-testid="wf-retry-attempts" @change="commit($event, () => number($event, value => retryPatch({ maxAttempts: value }), 1, 5))" />
          </label>
          <div class="check-group">
            <label v-for="kind in (['transport', 'http', 'assertion', 'extraction'] as const)" :key="kind" class="check"><input type="checkbox" :checked="node.policy.retry.retryOn.includes(kind)" @change="retryPatch({ retryOn: checked($event) ? [...node.policy.retry.retryOn, kind] : node.policy.retry.retryOn.filter(k => k !== kind) })" /><span>{{ t(`wf.control.retryKinds.${kind}`) }}</span></label>
          </div>
          <label class="field">
            <span class="field-label">{{ t('wf.control.retryDelay') }}</span>
            <input type="number" min="0" max="30000" v-bind="property(node.policy.retry.delayMs, 'retryDelay')" @change="commit($event, () => number($event, value => retryPatch({ delayMs: value }), 0, 30000))" />
          </label>
          <label class="field">
            <span class="field-label">{{ t('wf.control.backoff') }}</span>
            <select :value="node.policy.retry.backoff" @change="retryPatch({ backoff: text($event) as 'fixed' | 'exponential' })"><option value="fixed">{{ t('wf.control.fixed') }}</option><option value="exponential">{{ t('wf.control.exponential') }}</option></select>
          </label>
          <label class="check"><input type="checkbox" :checked="node.policy.retry.allowRepeatSideEffects" data-testid="wf-retry-side-effects" @change="retryPatch({ allowRepeatSideEffects: checked($event) })" /><span>{{ t('wf.control.allowSideEffects') }}</span></label>
          <p class="hint" data-testid="wf-retry-hint">{{ t('wf.control.retryHint') }}</p>
        </template>
      </template>
      <fieldset v-for="role in (['onError', 'finally'] as const)" :key="role" class="row"><legend>{{ t(`wf.control.${role}`) }}</legend>
        <label class="field">
          <span class="field-label">{{ t('wf.control.workflow') }}</span>
          <select :value="policy[role]?.workflowId ?? ''" :data-testid="`wf-${role}-workflow`" :disabled="hasDraft('handlerTimeout',role)" @change="handler(role, text($event))"><option value="">{{ t('wf.control.none') }}</option><option v-if="policy[role] && !workflows.some(w => w.id === policy[role]?.workflowId)" :value="policy[role]?.workflowId">{{ policy[role]?.workflowId }}</option><option v-for="item in workflows" :key="item.id" :value="item.id">{{ item.name }}</option></select>
        </label>
        <template v-if="policy[role]">
          <button type="button" class="link-action" @click="emit('navigate', policy[role]!.workflowId)">{{ t('wf.control.openReference') }}</button>
          <label class="field">
            <span class="field-label">{{ t('wf.control.handlerTimeout') }}</span>
            <input type="number" min="1" max="30000" v-bind="property(policy[role]?.timeoutMs, 'handlerTimeout', role)" @change="commit($event, () => number($event, value => setPolicy({ [role]: { ...policy[role], timeoutMs: value } }), 1, 30000))" />
          </label>
          <label v-if="role === 'onError'" class="field">
            <span class="field-label">{{ t('wf.control.errorMode') }}</span>
            <select :value="policy.onError?.mode" data-testid="wf-error-mode" @change="setPolicy({ onError: { ...policy.onError!, mode: text($event) as 'propagate' | 'recover' } })"><option value="propagate">{{ t('wf.control.propagate') }}</option><option value="recover">{{ t('wf.control.recover') }}</option></select>
          </label>
        </template>
      </fieldset>
      </details>
    </template>
    <p v-if="error" role="alert" data-testid="wf-field-error" class="field-error">{{ error }}</p>
  </div>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.wf-controls { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.field { display: flex; flex-direction: column; gap: 4px; min-width: 0; font-size: 12px; }
.field-label { color: var(--text-secondary); font-size: 11px; font-weight: 600; overflow-wrap: anywhere; }
.field > input:not([type=checkbox]), .field > select { width: 100%; }
.check { display: inline-flex; align-items: center; gap: 6px; min-height: 22px; font-size: 12px; color: var(--text); cursor: pointer; }
.check input[type=checkbox] { width: auto; flex: none; }
.check-group { display: flex; flex-wrap: wrap; gap: 4px 12px; }
.row {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--subtle);
}
.row-head { display: flex; align-items: flex-end; gap: 8px; min-width: 0; }
.field-grow { flex: 1; min-width: 0; }
.row-index {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  border-radius: var(--radius-full);
  background: var(--bg);
  color: var(--text-muted);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.wf-controls .row-action {
  opacity: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  flex: none;
  min-width: 28px;
  min-height: 28px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  box-shadow: none;
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std), border-color var(--dur-fast) var(--ease-std),
    opacity var(--dur-fast) var(--ease-std);
}
.wf-controls .row:hover .row-action,
.wf-controls .row:focus-within .row-action { opacity: 1; }
.wf-controls .row:hover .row-action:disabled,
.wf-controls .row:focus-within .row-action:disabled { opacity: .5; }
@media (hover: none) { .wf-controls .row-action { opacity: 1; } }
.wf-controls .row-action:hover:not(:disabled) { background: var(--fail-weak); border-color: var(--fail-border); color: var(--fail); }
.wf-controls .row-action:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.wf-controls .row-action:disabled { opacity: .5; cursor: not-allowed; }
.self-end { align-self: flex-end; }
.wf-controls .row-add {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  min-height: 30px;
  padding: 4px 10px;
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-md);
  background: transparent;
  box-shadow: none;
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
  transition: border-color var(--dur-fast) var(--ease-std), background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std);
}
.wf-controls .row-add:hover:not(:disabled) { border-color: var(--accent-border); background: var(--accent-weak); color: var(--accent); }
.wf-controls .row-add:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.wf-controls .link-action {
  align-self: flex-start;
  min-height: 24px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg);
  box-shadow: none;
  color: var(--accent);
  font-size: 12px;
  cursor: pointer;
  transition: border-color var(--dur-fast) var(--ease-std), background-color var(--dur-fast) var(--ease-std);
}
.wf-controls .link-action:hover:not(:disabled) { border-color: var(--accent-border); background: var(--accent-weak); }
.wf-controls .link-action:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.empty-hint {
  margin: 0;
  padding: 8px 10px;
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-sm);
  color: var(--text-subtle);
  font-size: 12px;
  text-align: center;
}
.group-title {
  margin: 4px 0 0;
  padding-top: 10px;
  border-top: 1px solid var(--divider);
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
}
.hint {
  margin: 0;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--subtle);
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.field-error {
  margin: 0;
  padding: 6px 10px;
  border: 1px solid var(--fail-border);
  border-radius: var(--radius-sm);
  background: var(--fail-weak);
  color: var(--fail);
  font-size: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
</style>

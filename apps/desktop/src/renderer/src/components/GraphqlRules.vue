<script setup lang="ts">
import { computed, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { graphqlOperationKey, inferGraphqlVariables, type RequestBody, type SchemaNode } from "@apitern/core/schema";
import { useRuleDrafts, type RuleControls, type RuleEvents } from "./bodyRuleDrafts.js";
import BodyRulesPreview from "./BodyRulesPreview.vue";
import SchemaEditor from "./SchemaEditor.vue";
import { selectGraphqlOperation } from "../lib/requestBody.js";

const props = defineProps<RuleControls & { body: RequestBody }>();
const emit = defineEmits<RuleEvents>();
const { raw, scope, clear, pending, forward } = useRuleDrafts(props, emit);
const { locale } = useI18n();
const zh = computed(() => locale.value.startsWith("zh"));
const body = computed(() => props.body.kind === "graphql" ? props.body : undefined);
const operation = computed(() => body.value && graphqlOperationKey(body.value));
const operationScope = computed(() => scope.value + ".variableSchemas.");
const prefix = computed(() => operationScope.value + (operation.value || "$anonymous"));
const inactive = computed(() => {
  const names = new Set<string>();
  for (const key of Object.keys(raw.value)) {
    if (!key.startsWith(operationScope.value)) continue;
    const name = key.slice(operationScope.value.length).split(".")[0];
    if (name && (operation.value === undefined || operationScope.value + name !== prefix.value)) names.add(name);
  }
  return Array.from(names, name => {
    const operationName = name === "$anonymous" ? "" : name;
    return {
      operationName,
      scope: operationScope.value + name,
      available: !!body.value && graphqlOperationKey({ ...body.value, operationName }) === operationName,
    };
  });
});
function resume(name: string) {
  if (props.readOnly || !body.value || !inactive.value.some(item => item.operationName === name && item.available)) return;
  selectGraphqlOperation(body.value, name);
}
const schema = computed(() => {
  const schemas = body.value?.variableSchemas, name = operation.value;
  return schemas && name !== undefined && Object.hasOwn(schemas, name) ? schemas[name] : undefined;
});
const preview = shallowRef<ReturnType<typeof inferGraphqlVariables>>();
watch([body, schema, scope, () => body.value?.query, () => body.value?.variables, () => body.value?.operationName, () => props.readOnly],
  () => { preview.value = undefined; }, { flush: "sync" });
function update(value?: SchemaNode) {
  const target = body.value, name = operation.value;
  if (props.readOnly || !target || name === undefined) return;
  const schemas = { ...target.variableSchemas };
  if (value) Object.defineProperty(schemas, name, { value, enumerable: true, writable: true, configurable: true });
  else delete schemas[name];
  if (Object.keys(schemas).length) target.variableSchemas = schemas;
  else delete target.variableSchemas;
}
function apply() {
  if (props.readOnly || !preview.value?.schema || pending(prefix.value)) return;
  clear(prefix.value);
  update(preview.value.schema);
  preview.value = undefined;
}
</script>

<template>
  <section v-if="body" class="graphql-rules">
    <div v-for="item in inactive" :key="item.scope" class="pending" data-testid="graphql-pending" role="alert">
      <span>{{ item.operationName || (zh ? '匿名操作' : 'Anonymous operation') }} · {{ zh ? '变量约束有未应用的修改' : 'Pending variable rule edits' }}</span>
      <template v-if="!readOnly">
        <button v-if="item.available" type="button" data-testid="graphql-return" @click="resume(item.operationName)">{{ zh ? '返回操作' : 'Return to operation' }}</button>
        <button type="button" data-testid="graphql-discard" @click="clear(item.scope)">{{ zh ? '放弃此操作的未应用修改' : 'Discard pending edits for this operation' }}</button>
      </template>
    </div>
    <span v-if="operation === undefined" role="alert">{{ zh ? '请检查查询语法，多操作查询需指定唯一的操作名。' : 'Check the query syntax and choose a unique operation name.' }}</span>
    <template v-else>
      <header>
        <strong>{{ zh ? '变量约束' : 'Variable rules' }}</strong>
        <code>{{ operation || (zh ? '匿名操作' : 'Anonymous operation') }}</code>
        <button v-if="!readOnly && !preview" type="button" data-testid="graphql-infer" :disabled="pending(prefix)" @click="preview = inferGraphqlVariables(body)">
          {{ zh ? '从操作推断' : 'Infer from operation' }}
        </button>
      </header>
      <BodyRulesPreview v-if="preview && !readOnly" :result="preview" :replacing="!!schema" :disabled="pending(prefix)" @apply="apply" @cancel="preview = undefined" />
      <SchemaEditor :view-model="viewModel" v-else :key="prefix" :model-value="schema" :models="models" :removable="true" :read-only="readOnly"
        :draft-scope="prefix" :drafts="raw" @update:model-value="update" v-on="forward" />
    </template>
  </section>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.graphql-rules { display: grid; gap: 6px; min-width: 0; grid-template-columns: minmax(0,1fr); }
.pending { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; overflow-wrap: anywhere; }
header { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
code { font-family: var(--font-mono); overflow-wrap: anywhere; }
[role="alert"] { color: var(--fail); }
</style>

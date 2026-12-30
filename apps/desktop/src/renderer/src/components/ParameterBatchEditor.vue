<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Button as AButton, Checkbox as ACheckbox, Modal as AModal, Textarea as ATextarea } from "ant-design-vue";
import { useI18n } from "vue-i18n";
import type { ParameterBinding } from "@apitern/core";
import { parameterText, planParameterBatch, type ParameterBatch } from "../lib/parameterBatch.js";

const props = defineProps<{
  location: "query" | "header" | "path" | "cookie";
  bindings: ParameterBinding[];
  validate?: (batch: ParameterBatch) => string;
  disabled: boolean;
}>();
const emit = defineEmits<{ apply: [batch: ParameterBatch] }>();
const { t } = useI18n();
const header = computed(() => props.location === "header");
const title = computed(() => t("parameterBatch.title", { location: t(`contract.location.${props.location}`) }));
const open = ref(false);
const text = ref("");
const confirmDelete = ref(false);
const stale = ref(false);
const plan = computed(() => planParameterBatch(props.bindings, header.value, text.value));
const bindingError = computed(() => "errorLine" in plan.value ? "" : props.validate?.(plan.value));
const canApply = computed(() => open.value && !bindingError.value && !props.disabled && !stale.value && !("errorLine" in plan.value)
  && (!plan.value.removed.length || confirmDelete.value));

function start() {
  if (props.disabled) return;
  text.value = parameterText(props.bindings, header.value);
  stale.value = false;
  confirmDelete.value = false;
  open.value = true;
}
function close() {
  open.value = false;
  text.value = "";
}
watch(() => open.value ? props.bindings : null, (current, previous) => {
  if (!current || !previous) return;
  if (current !== previous) close();
  else stale.value = true;
}, { deep: true, flush: "sync" });
watch(text, () => { confirmDelete.value = false; }, { flush: "sync" });
function apply() {
  const batch = plan.value;
  if (!canApply.value || "errorLine" in batch) return;
  close();
  emit("apply", batch);
}
</script>

<template>
  <a-button class="bulk-trigger" type="link" size="small" :data-testid="`bulk-edit-${location}`" :disabled="disabled"
    :aria-label="title" @click="start">{{ t("parameterBatch.edit") }}</a-button>
  <a-modal v-if="open" :open="open" :title="title" :mask-closable="false" @cancel="close">
    <div class="bulk-form">
      <p>{{ t(header ? "parameterBatch.headers" : "parameterBatch.fields") }}</p>
      <a-textarea v-model:value="text" class="bulk-text" data-testid="bulk-text" :aria-label="title" :rows="8"
        :spellcheck="false" :placeholder="header ? 'Accept: application/json' : 'tag=one\ntag=two'" />
      <p v-if="stale" class="bulk-warning" role="alert">{{ t("parameterBatch.stale") }}</p>
      <p v-else-if="'errorLine' in plan" class="bulk-warning" role="alert">{{ t("parameterBatch.invalid", { line: plan.errorLine }) }}</p>
      <p v-else-if="bindingError" class="bulk-warning" role="alert" data-testid="bulk-binding-error">{{ bindingError }}</p>
      <template v-else>
        <p role="status">{{ t("parameterBatch.summary", { count: plan.rows.length, added: plan.added }) }}</p>
        <p v-if="plan.retained" data-testid="bulk-retained">{{ t("parameterBatch.retained", { count: plan.retained }) }}</p>
        <a-checkbox v-if="plan.removed.length" v-model:checked="confirmDelete" data-testid="bulk-confirm-delete">
          {{ t("parameterBatch.remove", { count: plan.removed.length, names: plan.removed.map(row => row.name).join(", ") }) }}
        </a-checkbox>
      </template>
    </div>
    <template #footer>
      <a-button data-testid="bulk-cancel" @click="close">{{ t("common.cancel") }}</a-button>
      <a-button type="primary" data-testid="bulk-apply" :disabled="!canApply" @click="apply">{{ t("parameterBatch.apply") }}</a-button>
    </template>
  </a-modal>
</template>

<style scoped>
.bulk-trigger { flex: none; align-self: flex-end; }
.bulk-form { display: grid; gap: 8px; max-height: 60vh; overflow: auto; overflow-wrap: anywhere; }
.bulk-form p { margin: 0; color: var(--text-secondary); }
.bulk-form .bulk-warning { color: var(--fail); }
.bulk-text { font-family: var(--font-mono); }
</style>

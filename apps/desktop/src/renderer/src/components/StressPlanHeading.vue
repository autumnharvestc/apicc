<script setup lang="ts">
import { EditOutlined } from "@ant-design/icons-vue";
import { computed } from "vue";
import { useI18n } from "vue-i18n";
const props = defineProps<{
  online?: boolean;
  dirty: boolean;
  saving: boolean;
  disabled: boolean;
  readOnly?: boolean;
  canSave: boolean;
}>();
const name = defineModel<string>({ required: true });
const emit = defineEmits<{ save: []; cancel: [] }>();
const { t } = useI18n();
const prefix = computed(() => props.online ? "online-stress-" : "stress-plan-");
</script>

<template>
  <header class="plan-head">
    <label>
      <input :aria-label="t('stress.workbench.name')" v-model="name" :placeholder="t('stress.workbench.new')" :disabled="readOnly || disabled" maxlength="200" :data-testid="prefix + 'name'" /><EditOutlined v-if="!readOnly && !disabled" />
    </label>

      <span class="saved-state" role="status" :data-tone="dirty ? 'dirty' : undefined">
        {{ t(saving ? 'localStressDraft.saving' : dirty ? 'localStressDraft.unsaved' : 'localStressDraft.saved') }}
      </span>
    <div class="actions">
      <button v-if="dirty" :disabled="disabled || saving" :data-testid="prefix + 'cancel'" @click="emit('cancel')">{{ t('common.cancel') }}</button>
      <button class="btn-primary" :disabled="readOnly || disabled || saving || !dirty || !name.trim() || !canSave"
        :data-testid="prefix + 'save'" @click="emit('save')">{{ t("stress.workbench.save") }}</button>
    </div>
  </header>
</template>

<style scoped src="../styles/online-controls.css"></style>
<style scoped src="../styles/testing-assets.css"></style>
<style scoped>
.plan-head { display:flex;align-items:center;gap:9px;flex-wrap:wrap;min-width:0; }
label{display:flex;align-items:center;gap:6px;color:var(--text-muted);cursor:text;min-width:110px;max-width:52%}
.plan-head input{field-sizing:content;min-width:100px;max-width:100%;height:32px;min-height:32px;color:var(--text);border:1px solid transparent;background:transparent;box-shadow:none;font-size:18px;line-height:1.25;font-weight:650;padding:0 3px;text-overflow:ellipsis}
.plan-head input:hover,.plan-head input:focus{border-color:var(--accent-border);background:var(--control-bg)}
.actions{display:flex;margin-left:auto;gap:8px}
.actions button{padding:4px 14px;min-height:32px;font-size:13px;border-radius:6px;white-space:nowrap}
.btn-primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); font-weight: 600; }
.btn-primary:hover:not(:disabled) { background: var(--accent-hover); border-color: var(--accent-hover); color: var(--on-accent); }
.btn-primary:disabled { opacity: .5; }
</style>

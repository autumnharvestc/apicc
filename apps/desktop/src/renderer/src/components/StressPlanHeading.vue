<script setup lang="ts">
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
      {{ t("stress.workbench.name") }}
      <input v-model="name" :placeholder="t('stress.workbench.new')" :disabled="readOnly || disabled" maxlength="200" :data-testid="prefix + 'name'" />
    </label>
    <div class="actions">
      <span class="saved-state" role="status" :data-tone="dirty ? 'dirty' : undefined">
        {{ t(saving ? 'localStressDraft.saving' : dirty ? 'localStressDraft.unsaved' : 'localStressDraft.saved') }}
      </span>
      <button class="btn-primary" :disabled="readOnly || disabled || saving || !dirty || !name.trim() || !canSave"
        :data-testid="prefix + 'save'" @click="emit('save')">{{ t("stress.workbench.save") }}</button>
      <button v-if="dirty" :disabled="disabled || saving" :data-testid="prefix + 'cancel'" @click="emit('cancel')">{{ t("localStressDraft.cancel") }}</button>
    </div>
  </header>
</template>

<style scoped src="../styles/online-controls.css"></style>
<style scoped src="../styles/testing-assets.css"></style>
<style scoped>
.plan-head { display: flex; align-items: flex-end; gap: 8px 12px; flex-wrap: wrap; }
label { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: min(200px, 100%); font-size: var(--font-size-sm); color: var(--text-muted); }
input { min-width: 0; height: 30px; color: var(--text); }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.btn-primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); font-weight: 600; }
.btn-primary:hover:not(:disabled) { background: var(--accent-hover); border-color: var(--accent-hover); color: var(--on-accent); }
.btn-primary:disabled { opacity: .5; }
</style>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { BindingAction, SyncBindingImpact } from '../../../../shared/synchronization.js';
import type { createSynchronizationStore } from '../../stores/synchronization.js';
const props = defineProps<{
  store: ReturnType<typeof createSynchronizationStore>; modules: { id: string; name: string }[];
  disabled: boolean; epoch: number; sourceLabel: string;
}>();
const { locale, t } = useI18n();
const tr = (zh: string, en: string) => locale.value === 'en' ? en : zh;
const alternatives = computed(() => props.modules.filter(m => m.id !== props.store.selectedSource?.moduleId));
const target = ref('');
const actions = computed(() => ({
  pause: tr('暂停来源', 'Pause source'), resume: tr('恢复来源', 'Resume source'),
  detach: tr('解除绑定', 'Detach source'), move: tr('更换模块', 'Change module'),
}));
const preview = ref<{ action: BindingAction; impact: SyncBindingImpact }>();
const panel = ref<HTMLElement>();
let origin: HTMLElement | undefined;
let request = 0;
const loading = ref(false);
function cancel(restore = true) {
  const open = !!preview.value || loading.value;
  request++; loading.value = false; preview.value = undefined;
  if (open && restore) void nextTick(() => origin?.focus());
  return open;
}
watch([() => props.epoch, () => props.disabled, target], () => cancel(false), { flush: 'sync' });
watch(() => props.store.sourceId, () => { target.value = ''; });
defineExpose({ cancel });
function report(error: unknown) {
  props.store.error = error instanceof Error && /^SYNC_\w+$/.test(error.message) ? error.message : 'SYNC_REQUEST_FAILED';
}
async function inspect(action: BindingAction, event: MouseEvent) {
  if (props.disabled) return;
  origin = event.currentTarget as HTMLElement;
  const owner = ++request;
  loading.value = true; preview.value = undefined;
  try {
    const impact = await props.store.bindingImpact();
    if (request !== owner) return;
    preview.value = { action, impact };
    await nextTick(); panel.value?.focus();
  } catch (error) { if (request === owner) report(error); }
  finally { if (request === owner) loading.value = false; }
}
async function commit() {
  if (!preview.value || props.disabled) return;
  const { action, impact } = preview.value;
  cancel();
  try { await props.store.changeBinding(impact, action, action === 'move' ? target.value : undefined); }
  catch (error) { if (props.store.sourceId === impact.sourceId) report(error); }
}
</script>
<template>
  <div class="sync-bindings">
    <div class="sync-card-actions">
      <button v-if="store.selectedSource?.paused" type="button" data-testid="sync-resume" :disabled="disabled || loading" @click="inspect('resume', $event)">{{ actions.resume }}</button>
      <button v-else type="button" data-testid="sync-pause" :disabled="disabled || loading" @click="inspect('pause', $event)">{{ actions.pause }}</button>
      <button type="button" data-testid="sync-detach" :disabled="disabled || loading" @click="inspect('detach', $event)">{{ actions.detach }}</button>
      <select v-model="target" data-testid="sync-move-module" :disabled="disabled || !alternatives.length" :aria-label="actions.move">
        <option value="">{{ tr('选择其他模块', 'Choose another module') }}</option>
        <option v-for="item in alternatives" :key="item.id" :value="item.id">{{ item.name }}</option>
      </select>
      <button type="button" data-testid="sync-move" :disabled="disabled || loading || !alternatives.some(m => m.id === target)" @click="inspect('move', $event)">{{ actions.move }}</button>
    </div>
    <section v-if="preview" ref="panel" tabindex="-1" data-testid="sync-binding-review" class="sync-confirm">
      <h4>{{ actions[preview.action] }} · {{ sourceLabel }} <template v-if="preview.action === 'move'">→ {{ alternatives.find(m => m.id === target)?.name }}</template></h4>
      <p>{{ tr('独占映射 ', 'Exclusive mappings ') }}{{ preview.impact.exclusiveMappings }} · {{ t('sync.history') }} {{ preview.impact.historyCount }} · {{ tr('排队或运行中 ', 'Queued or running ') }}{{ preview.impact.activeChecks }}</p>
      <ul><li v-for="key in preview.impact.apiKeys" :key="key">{{ key }}</li></ul>
      <p>{{ tr('已导入资产和历史保留。旧检查结果将失效。', 'Imported assets and history remain. Pending results become invalid.') }}</p>
      <p v-if="preview.action === 'pause'">{{ tr('暂停后不能发起新检查。', 'New checks stop until resumed.') }}</p>
      <p v-if="preview.action === 'resume'">{{ tr('恢复后可手动检查，不会自动应用。', 'Manual checks resume. Changes are never applied automatically.') }}</p>
      <p v-if="preview.action === 'move' || preview.action === 'detach'">{{ tr('解除原映射后，旧历史仅供查看。新绑定需要重新检查。', 'Old mappings are released. History becomes read-only. A new binding requires a fresh check.') }}</p>
      <p v-if="preview.impact.scheduleEnabled">{{ tr('计划检查将停止，恢复前需重新授权。', 'Scheduled checks stop and require reauthorization.') }}</p>
      <button type="button" class="is-danger" data-testid="sync-binding-confirm" :disabled="disabled" @click="commit">{{ tr('确认', 'Confirm ') }}{{ actions[preview.action] }}</button>
      <button type="button" data-testid="sync-binding-cancel" @click="cancel()">{{ t('common.cancel') }}</button>
    </section>
  </div>
</template>

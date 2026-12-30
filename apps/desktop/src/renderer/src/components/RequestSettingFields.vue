<script setup lang="ts">
import { computed, inject } from "vue";
import { useI18n } from "vue-i18n";
import { previewContainerSettings, resolveRequestSettings, type ContainerPreviewRow, type RequestSettingsOverride } from "@apitern/core/schema";
import { settingsKey } from "../stores/containerSettings.js";
const props = defineProps<{
  target: { requestSettings?: RequestSettingsOverride };
  rows: ContainerPreviewRow[];
  parentPath: string;
  disabled?: boolean;
}>();
const { t, locale } = useI18n();
const say = (cn: string, en: string) => locale.value === "zh-CN" ? cn : en;
type Key = keyof RequestSettingsOverride;
const { project } = inject(settingsKey)!;
// The on-screen effective value already includes this layer. Resolve the parent independently
// so the Inherit option describes the result of clearing this field, including false and zero.
const inherited = computed(() => {
  const [collectionId, ...folderIds] = props.parentPath.split("/");
  if (!collectionId || !project.value) return new Map(Object.entries(resolveRequestSettings()).map(([key, value]) => [key, String(value)]));
  const parent = previewContainerSettings({ project: project.value, collectionId, folderIds });
  return new Map(parent.filter(row => row.kind === "requestSettings").map(row => [row.key, row.value]));
});
const fields = computed(() => props.rows.filter(row => row.kind === "requestSettings")
  .map(row => ({ key: row.key as Key, value: inherited.value.get(row.key) })));
function update(key: Key, event: Event) {
  if (props.disabled) return;
  const raw = (event.target as HTMLInputElement).value;
  const settings = { ...props.target.requestSettings };
  if (!raw) delete settings[key];
  else if (key === "followRedirects") settings[key] = raw === "true";
  else settings[key] = Number(raw);
  if (Object.keys(settings).length) props.target.requestSettings = settings;
  else delete props.target.requestSettings;
}
</script>
<template>
  <div class="fields">
    <label v-for="field in fields" :key="field.key">
      {{ t('debugLoop.' + field.key) }}
      <select v-if="field.key === 'followRedirects'" :value="String(target.requestSettings?.followRedirects ?? '')"
        :data-source-field="'requestSettings:' + field.key" :disabled="disabled" @change="update(field.key, $event)">
        <option value="">{{ say('继承', 'Inherit') }} · {{ field.value === 'true' ? say('开启','On') : say('关闭','Off') }}</option>
        <option value="true">{{ say('开启','On') }}</option>
        <option value="false">{{ say('关闭','Off') }}</option>
      </select>
      <input v-else type="number" step="1" :min="field.key === 'maxRedirects' ? 0 : 1"
        :max="field.key === 'maxRedirects' ? 10 : field.key === 'responseLimitBytes' ? 134217728 : field.key === 'uploadLimitBytes' ? 1073741824 : undefined"
        :value="target.requestSettings?.[field.key] ?? ''" :disabled="disabled" :data-source-field="'requestSettings:' + field.key"
        :placeholder="say('继承', 'Inherit') + ' · ' + field.value" @input="update(field.key, $event)" />
    </label>
  </div>
</template>
<style scoped>
.fields { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,210px),1fr)); gap: 14px 18px; }
label { display: grid; gap: 6px; font-size: 12px; color: var(--text-muted); }
input,select { min-width: 0; width: 100%; box-sizing: border-box; padding: 6px 8px; background: var(--bg); border-radius: var(--radius-sm); border: 1px solid var(--border-strong); font: inherit; color: var(--text); }
</style>

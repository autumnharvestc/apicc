<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { inject } from "vue";
import type { ApiLocator } from "../../../shared/locations.js";
import type { OpenTestUsage } from "../../../shared/testing.js";
import type { OpenLaunchTarget } from "../execution/launch.js";
const props = defineProps<{
  modelValue: boolean; disabled: boolean; source: "launch" | "test" | "workflow"; revision: string;
  affected: readonly { name: string; caseId: string; scope: string; path: string; locator: ApiLocator }[];
}>();
const emit = defineEmits<{ "update:modelValue": [boolean] }>();
const { t } = useI18n();
const open = props.source === "test" ? inject<OpenTestUsage | undefined>("openTestUsage", undefined)
  : inject<OpenLaunchTarget | undefined>("openLaunchTarget", undefined);
function locate({ locator, caseId, scope }: typeof props.affected[number]) {
  emit("update:modelValue", false);
  void open?.("case", caseId, { locator, caseId, scope });
}
</script>

<template>
  <div class="suite-saved-version">
    <strong>{{ t('testing.unsaved') }} · {{ t('testingUi.resolvedCases') }}</strong>
    <ul>
      <li v-for="item in affected" :key="item.path" :title="item.path">
        <button v-if="open" type="button" :disabled="disabled" data-testid="suite-draft-target" @click="locate(item)">{{ item.name }}</button>
        <template v-else>{{ item.name }}</template> · {{ item.scope === 'base' ? t('testWorkbench.baseCase') : item.scope }}
      </li>
    </ul>
    <label :title="revision">
      <input type="checkbox" :data-testid="source === 'workflow' ? 'wf-saved-only' : source === 'launch' ? 'launch-saved-only' : 'suite-saved-only'" :checked="modelValue" :disabled="disabled"
        @change="emit('update:modelValue', ($event.target as HTMLInputElement).checked)" />
      {{ t('runImprovements.useSavedVersion', { revision: revision.length > 24 ? revision.slice(0, 12) : revision }) }}
    </label>
  </div>
</template>

<style scoped>
.suite-saved-version { min-width:0; margin:8px 0; padding:8px 12px; background:var(--warn-weak); border-radius:var(--radius-sm); font-size:var(--font-size-sm); overflow-wrap:anywhere; }
ul { max-height:8em; overflow:auto; margin:4px 0 8px; padding-inline-start:18px; }
label { display:flex; align-items:center; gap:6px; }
input { flex:none; }
button { max-width:100%; padding:0; border:0; background:transparent; color:var(--accent); font:inherit; text-align:start; overflow-wrap:anywhere; text-decoration:underline; cursor:pointer; }
</style>

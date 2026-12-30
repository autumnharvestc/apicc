<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { Button as AButton, Modal as AModal } from "ant-design-vue";
import { useI18n } from "vue-i18n";
import type { ApiAsset } from "@apitern/core";
import { ApiAssetSchema } from "@apitern/core/schema";
import { sameProjectSaveValue as same } from "@apitern/core/collaboration/project-save";
import type { ApiccApi } from "../../../shared/types.js";
import type { InterruptedSave, RecoveryScope } from "../../../shared/saveRecovery.js";
import { apiConflictReview } from "../stores/apiConflictReview.js";
import { jsonCopy } from "../stores/diskDrafts.js";
import DraftConflictReview from "./DraftConflictReview.vue";

const props = defineProps<{
  api: Pick<ApiccApi, "apiSaveRecovery">;
  scope: RecoveryScope;
  editor: { api: ApiAsset | null; snapshot: string };
  dirty: () => boolean;
  cases: boolean;
}>();
const { t } = useI18n();
const records = shallowRef<InterruptedSave[]>([]);
const checking = ref(false), failed = ref(false);
const applied = ref(""), confirming = ref("");
let generation = 0;
const visible = computed(() => records.value.filter(record => props.cases === (typeof record.unit === "object")));
const active = computed(() => visible.value[0]);
function clean(item: InterruptedSave) {
  return item === active.value && !checking.value && !props.dirty() && same(props.editor.api, item.latest)
    && !!props.editor.snapshot && same(JSON.parse(props.editor.snapshot), item.latest);
}
async function read(forget?: string) {
  const request = ++generation;
  confirming.value = "";
  failed.value = false;
  checking.value = true;
  records.value = [];
  try {
    const result = await props.api.apiSaveRecovery({ scope: jsonCopy(props.scope), ...(forget && { forget }) });
    if (generation === request) records.value = result;
  } catch {
    if (generation === request) failed.value = true;
  } finally {
    if (generation === request) checking.value = false;
  }
}
watch([() => JSON.stringify(props.scope), () => props.editor.snapshot, () => props.cases], () => {
  applied.value = "";
  void read();
}, { immediate: true });
onBeforeUnmount(() => { ++generation; records.value = []; });

function review() {
  const item = active.value;
  if (!item || !clean(item)) return;
  const { unit, baseline, submitted, latest } = item;
  return apiConflictReview({
    scope: unit, baseline, draft: submitted, latest, dependency: true,
    commit(next) {
      if (!clean(item) || !props.editor.api) return false;
      // Restore only the selected write unit, never another draft or a save.
      const target = jsonCopy(props.editor.api);
      if (unit === "request") target.contract.request = next.contract.request;
      else if (unit === "api") {
        target.contract = next.contract;
        target.documentation = next.documentation;
      } else {
        const selected = (entry: ApiAsset["cases"][number]) => entry.id === unit.caseId && entry.scope === unit.scope;
        const value = next.cases.find(selected);
        if (!value) return false;
        const index = target.cases.findIndex(selected);
        if (index < 0) target.cases.push(value);
        else target.cases[index] = value;
      }
      if (!ApiAssetSchema.safeParse(target).success) return false;
      props.editor.api = target;
      applied.value = item.id;
      return true;
    },
  });
}
</script>

<template>
  <div v-if="active || failed" class="interrupted" data-testid="interrupted-save" role="status">
    <template v-if="active">
      <span v-if="active.matched">{{ t("draftConflict.verifiedSave") }}</span>
      <template v-else>
        <span v-if="applied === active.id">{{ t("draftConflict.recoveredDraft") }}</span>
        <template v-else-if="clean(active)">
          <span>{{ t("draftConflict.interrupted") }}</span>
          <DraftConflictReview :key="active.id" :review="review" />
        </template>
        <span v-else>{{ t("draftConflict.recoveryBlocked") }}</span>
      </template>
      <a-button v-if="!active.matched" size="small" @click="read()">{{ t("draftConflict.recheck") }}</a-button>
      <a-button size="small" data-testid="interrupted-dismiss" @click="active.matched ? read(active.id) : confirming = active.id">
        {{ t(active.matched ? "draftConflict.dismiss" : "draftConflict.forget") }}
      </a-button>
      <a-modal v-if="confirming === active.id" open :mask-closable="false" :title="t('draftConflict.forget')"
        :ok-text="t('draftConflict.forget')" :cancel-text="t('draftConflict.keep')" @ok="read(active.id)" @cancel="confirming = ''">
        {{ t("draftConflict.confirmForget") }}
      </a-modal>
    </template>
    <template v-else>
      <span>{{ t("draftConflict.recoveryFailed") }}</span>
      <a-button size="small" @click="read()">{{ t("draftConflict.recheck") }}</a-button>
    </template>
  </div>
</template>

<style scoped>
.interrupted { display: flex; align-items: center; gap: 6px 10px; flex-wrap: wrap; padding: 8px 12px; background: var(--subtle); }
.interrupted > span { flex: 1 1 20rem; overflow-wrap: anywhere; }
</style>

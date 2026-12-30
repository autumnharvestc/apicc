<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { Button as AButton, Modal as AModal } from "ant-design-vue";
import { useI18n } from "vue-i18n";
import { reviewEditedContract, type ApiAsset, type ComponentAsset, type ModelAsset } from "@apitern/core/schema";
import { sameProjectSaveValue } from "@apitern/core/collaboration/project-save";
import { assetBodyRevision } from "../lib/requestBody.js";

type Session = { api: ApiAsset | null; snapshot: string; generation?: number; sourceApiRevision?: string;
  sourceProjectRevision?: string; diskEpoch?: number; version?: number };
type Row = ReturnType<typeof reviewEditedContract>[number];
type Group = { row: Row; choices: Row[] };
type Decision = string[] | null;
const props = defineProps<{
  session: () => Session | null | undefined; models?: ModelAsset[]; components?: ComponentAsset[]; disabled: () => boolean; context: () => unknown;
}>();
const { locale } = useI18n();
const tr = (zh: string, en: string) => locale.value === "zh-CN" ? zh : en;
const pending = shallowRef<{ groups: Group[]; stamp: string; session: Session; requestOnly: boolean; editedCases: boolean;
  resolve: (decision: Decision) => void }>();
const picks = ref(new Map<string,string>());
const ids = computed(() => [...picks.value.values()]);
function stamp(session: Session) {
  return JSON.stringify([props.context(), props.disabled(), session.generation, session.sourceApiRevision, session.sourceProjectRevision,
    session.diskEpoch, session.version, session.snapshot, session.api, session.api && assetBodyRevision(session.api), props.models, props.components]);
}
function close(decision: Decision = null) {
  const current = pending.value;
  if (!current) return;
  pending.value = undefined;
  current.resolve(decision);
}
watch(() => pending.value && (props.session() === pending.value.session ? stamp(pending.value.session) : ""),
  value => { if (pending.value && value !== pending.value.stamp) close(); }, { flush: "sync" });
let active = true;
let busy = false;
onBeforeUnmount(() => { active = false; close(); });

function review(session: Session, requestOnly: boolean): Promise<Decision> | undefined {
  const original = JSON.parse(session.snapshot) as ApiAsset;
  const edited = JSON.parse(JSON.stringify(session.api)) as ApiAsset;
  const rows = reviewEditedContract(original, edited, { models: props.models ?? [], components: props.components ?? [] });
  if (!rows.length) return;
  const groups = new Map<string, Group>();
  for (const row of rows) {
    const key = JSON.stringify([row.caseId, row.name, row.field]);
    const group = groups.get(key) ?? { row, choices: [] };
    if (row.replace && row.changeId) group.choices.push(row);
    groups.set(key, group);
  }
  picks.value.clear();
  return new Promise<Decision>(resolve => {
    pending.value = { groups: [...groups.values()], resolve, session, stamp: stamp(session), requestOnly,
      editedCases: !sameProjectSaveValue(original.cases, edited.cases) };
  });
}

/** Start ordinary saves synchronously. Recheck a decision after awaiting it,
 * immediately before handing the IDs to the current editor's write boundary. */
async function beforeSave(submit: (ids: string[]) => Promise<unknown>, requestOnly = false): Promise<boolean> {
  const session = props.session();
  if (!active || busy || !session?.snapshot || !session.api || props.disabled()) return false;
  busy = true;
  try {
    const decision = review(session, requestOnly);
    const version = pending.value?.stamp;
    const ids = decision ? await decision : [];
    if (!ids || !active || props.disabled() || session !== props.session() || decision && version !== stamp(session)) return false;
    await submit(ids);
    return true;
  } finally { busy = false; }
}
function state(value: string) {
  if (value === "invalid") return tr("违反新约束", "Violates the new rule");
  if (value === "above" || value === "below") return tr("紧邻边界外", "Just outside the limit");
  if (value === "valid" || value === "upper" || value === "lower") return tr("合法", "Valid");
  return tr("需复核", "Review required");
}
defineExpose({ beforeSave });
</script>
<template>
  <a-modal v-if="pending" open :mask-closable="false" :width="660"
    :title="tr('契约变更对用例的影响','How this contract change affects cases')" @cancel="close()">
    <section class="review" data-testid="contract-impact">
      <p v-if="pending.requestOnly">{{ tr('仅保存请求会保留所有用例。要一起更新生成用例，请取消并使用接口保存。','Saving just the request keeps all cases. Cancel and save the API to update generated cases too.') }}</p>
      <p v-else-if="pending.editedCases">{{ tr('用例还有其他编辑。本次不替换生成值，请先处理用例草稿。','Cases have separate edits. Resolve those drafts before updating generated values.') }}</p>
      <p v-else>{{ tr('默认保留现有用例。每个生成用例可选择一个替换值，手写内容和断言保留。保存不会运行用例。','Keep existing cases by default. Choose one replacement per generated case. Handwritten work and assertions stay intact. Saving does not run tests.') }}</p>
      <article v-for="({ row, choices }, index) in pending.groups" :key="index">
        <strong>{{ row.name }}</strong>
        <div>{{ row.field }} · {{ row.current === 'upper' || row.current === 'above' ? tr('上界','Upper limit') : tr('下界','Lower limit') }}
          {{ row.boundary!.previous }} → {{ row.boundary!.limit }} · {{ tr('相邻越界值','Adjacent invalid value') }} {{ row.boundary!.adjacent }}</div>
        <span>{{ tr('原用例','Existing input') }} · {{ state(row.next) }}</span>
        <div class="options" v-if="choices.length && !pending.requestOnly && !pending.editedCases">
          <label><input type="radio" :name="'impact-'+row.caseId" :checked="!picks.has(row.caseId)" @change="picks.delete(row.caseId)">{{ tr('保留原值','Keep') }}</label>
          <label v-for="choice in choices" :key="choice.changeId">
            <input type="radio" :name="'impact-'+row.caseId" :data-suggestion="choice.suggestion"
              :checked="picks.get(row.caseId) === choice.changeId" @change="picks.set(row.caseId, choice.changeId!)">
            {{ tr('更新为','Update to') }} {{ choice.suggestion }}
          </label>
        </div>
        <small v-else>{{ tr('保留原用例','Keep existing case') }}</small>
      </article>
      <p v-if="ids.length > 128" role="alert">{{ tr('每次最多更新 128 个用例。','Update at most 128 cases at a time.') }}</p>
    </section>
    <template #footer>
      <a-button data-testid="impact-cancel" @click="close()">{{ tr('取消','Cancel') }}</a-button>
      <a-button type="primary" data-testid="impact-confirm" :disabled="ids.length > 128" @click="close([...ids])">
        {{ ids.length ? tr('保存并更新 ' + ids.length + ' 个用例', 'Save and update ' + ids.length + ' cases')
          : pending.requestOnly ? tr('仅保存请求', 'Save request only') : tr('保存，不替换用例','Save without replacements') }}
      </a-button>
    </template>
  </a-modal>
</template>
<style scoped>
.review { max-height:55vh; overflow:auto; overflow-wrap:anywhere; padding-inline-end:6px; }
.review article { display:grid; gap:5px; padding:10px 0; border-top:1px solid var(--border); }
.review span,.review small { color:var(--text-muted); font-size:var(--font-size-sm); }
.options { display:flex; flex-wrap:wrap; gap:6px 18px; }
.options label { display:flex; align-items:center; gap:5px; cursor:pointer; }
</style>

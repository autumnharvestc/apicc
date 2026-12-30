<script setup lang="ts">
import { computed, ref, shallowRef } from "vue";
import { useI18n } from "vue-i18n";
import { Button as AButton } from "ant-design-vue";
import { adoptContractRows, contractAssertion, planContractTests, type ApiAsset, type ApiTestCase, type ContractPlan, type ContractRow, type JsonValue } from "@apitern/core/schema";
import type { useEditorStore } from "../stores/editor.js";
import type { AiStore } from "../stores/ai.js";
import { assertContractPreview, type ContractPreview } from "../../../shared/contractPreview.js";
import { coverageReview, type CoverageFocus } from "../ai/contractCoverage.js";
import { contractDeltas } from "../ai/contractDifferences.js";

const props = defineProps<{
  editor: ReturnType<typeof useEditorStore>;
  selected?: ApiTestCase | null;
  ai?: AiStore;
  readOnly?: boolean;
  canOperate?: () => boolean;
  reportError?: (error: unknown) => void;
}>();
const emit = defineEmits<{ saved: [item: ApiTestCase] }>();
const { locale } = useI18n();
const tr = (zh: string, en: string) => locale.value === "zh-CN" ? zh : en;
const labels: Record<string, [string,string]> = {
  preserved:["保留原值，未变更此字段","Kept original value"], duplicate:["重复字段，按原顺序保留","Repeated field kept in order"],
  fileMissing:["请绑定可读文件","Bind a readable file"], default:["默认值","Default"], emptyFile:["空文件","Empty file"],
  minBytes:["最小文件大小","Minimum file size"],maxBytes:["最大文件大小","Maximum file size"],
  belowBytes:["文件小于下限","Below minimum size"],aboveBytes:["文件超过上限","Above maximum size"],
  mediaType:["媒体类型不符","Unexpected media type"],extension:["扩展名不符","Unexpected extension"],
  minFiles:["最少文件数","Minimum file count"],maxFiles:["最多文件数","Maximum file count"],
  belowFiles:["文件数量不足","Too few files"],aboveFiles:["文件数量超限","Too many files"],
  sample:["受控小文件样例","Controlled file sample"],mixedFiles:["样例与真实文件不能混用","Cannot combine sample and real files"],
  graphqlChanged:["操作变量或类型已变化，请重新确认变量结构","Variables or types changed. Review the variable schema."],
  uploadRules:["文件约束冲突或超过样例上限","Conflicting file rules or sample limit exceeded"],
  baseline: ["合法基准","Valid sample"], normal: ["正常值","Normal"], minimum: ["下界","Lower bound"], maximum: ["上界","Upper bound"],
  below: ["低于下界","Below minimum"], above: ["高于上界","Above maximum"], negative: ["负数","Negative"], fraction: ["非整数","Fraction"],
  kind: ["类型不符","Wrong type"], additionalProperties: ["包含未允许的字段","Unexpected property"],
  anyOf: ["没有匹配的结构","No matching schema"], oneOf: ["须且仅能匹配一种结构","Exactly one schema must match"],
  type: ["类型不符","Wrong type"], null: ["空值","Null"], missing: ["省略必填项","Omit required value"], required: ["缺少必填项","Required"],
  empty: ["空串","Empty string"], enum: ["枚举","Enum"], outside: ["枚举外","Outside enum"], multipleOf: ["倍数","Multiple"],
  minLength: ["最短字符数","Minimum length"], maxLength: ["最长字符数","Maximum length"], pattern: ["正则模式","Pattern"],
  minItems: ["最少元素数","Minimum items"], maxItems: ["最多元素数","Maximum items"], uniqueItems: ["元素唯一性","Unique items"],
  exclusiveMinimum: ["开区间下界","Exclusive minimum"], exclusiveMaximum: ["开区间上界","Exclusive maximum"],
  transport: ["无法按此媒体类型或位置准确发送","Cannot serialize this media type or location"],
  unsupported: ["规则不支持或约束冲突","Unsupported or conflicting constraints"],
  seed: ["请补充合法示例或约束","Provide a valid example or constraints"],
  invalidSeed: ["已跳过不合规的示例或默认值","Ignored an invalid example or default"],
  protected: ["凭据或模板需手工确认","Check credentials or templates manually"],
  limit: ["已达生成上限","Generation limit reached"], reference: ["引用缺失或循环","Missing or circular reference"],
  wireText: ["文本传输，已跳过不可表达的类型或空值","Text transport skips unrepresentable types or null"],
  body: ["正文","Body"], pathParams: ["路径","Path"], headers: ["请求头","Header"], query: ["查询","Query"], cookies: ["Cookie","Cookie"],
};
function label(key: string) {
  return key.startsWith("sample:") ? tr("示例","Example") + " · " + key.slice(7) : labels[key]?.[locale.value === "zh-CN" ? 0 : 1] ?? key;
}
const field = (path: string) => path.replace(/^[^.[\/]+/, label);
function value(input?: JsonValue): string {
  if (input === undefined) return tr("省略","Omitted");
  if (Array.isArray(input)) return tr(input.length + " 个元素", input.length + " items");
  if (input !== null && typeof input === "object") return tr(Object.keys(input).length + " 个字段", Object.keys(input).length + " fields");
  return typeof input === "string" ? "“" + input + "”" : String(input);
}
const plan = shallowRef<ContractPlan>();
const resources = shallowRef<ContractPreview>();
const outdated = ref(false);
const busy = ref(false);
const error = ref("");
const filter = ref("");
const validity = ref("all");
const picked = ref<number[]>([]);
const choices = ref<Record<number, number[]>>({});
const currentChoices = ref<number[]>([]);
const names = ref<Record<number,string>>({});
const session = computed(() => props.editor.activeKey ? props.editor.sessions[props.editor.activeKey] : undefined);
const revision = ref("");
const fingerprint = ref("");
const basis = computed(() => JSON.stringify([session.value?.sourceApiRevision, props.editor.api?.contract.id, props.editor.api?.cases.map(c => [c.id,c.scope,c.requestOverride,c.parameters])]));
const stale = computed(() => !!plan.value && (outdated.value || fingerprint.value !== basis.value));
const visible = computed(() => (plan.value?.rows ?? []).map((row, index) => ({row, index})).filter(({row}) =>
  (validity.value === "all" || validity.value === (row.valid ? "valid" : "invalid")) &&
  [field(row.field), row.field, label(row.rule), value(row.input)].join(" ").toLowerCase().includes(filter.value.trim().toLowerCase())));
const selectedResponses = (indexes: number[]) => plan.value?.responses.filter((r, index) => r.supported && indexes.includes(index)) ?? [];
const previewName = (row: ContractRow) => field(row.field) + " · " + label(row.rule) + " " + value(row.input).slice(0, 48);
const focus = ref<CoverageFocus>("gaps");
const coverage = computed(() => {
  const rows = plan.value?.rows ?? [];
  return { covered: rows.filter(row => row.duplicate).length, gaps: rows.filter(row => !row.duplicate).length,
    errors: plan.value?.responses.filter(r => /^[45]|^default$/i.test(r.status)).map(r => r.status) ?? [] };
});
async function suggest() {
  const selected = plan.value, source = resources.value;
  if (!selected || !source || !props.ai || stale.value || props.readOnly) return;
  const direction = focus.value;
  const current = () => focus.value === direction && plan.value === selected && !stale.value && !props.readOnly && props.canOperate?.() !== false;
  const request = (JSON.parse(session.value!.snapshot) as ApiAsset).contract.request;
  await props.ai.fetchSuggestions(undefined, undefined, current, {
    savedContractRows: selected.rows,
    review: coverageReview(selected.rows, coverage.value.errors, direction),
    labels: selected.rows.map(row => [previewName(row), row.valid ? tr("符合约束","Valid input") : label(row.reason ?? "unsupported"),
      tr("依据","Based on") + " " + field(row.source),
      tr("变化","Changed") + " " + (request.protocol === "http" && contractDeltas(request, row.request).map(field).join(", ") || tr("无","None"))].join(" · ")),
    validate: async () => {
      if (!current()) return false;
      try { assertContractPreview(source, await props.editor.contractResources()); return current(); }
      catch (e) { if (current()) markStale(e); return false; }
    },
  });
}
const selectedId = ref("");
const currentId = computed(() => JSON.stringify([props.selected?.id,props.selected?.scope]));
function close() {
  plan.value = undefined;
  resources.value = undefined;
  outdated.value = false;
  choices.value = {};
  picked.value = [];
  focus.value = "gaps";
  names.value = {};
  currentChoices.value = [];
  filter.value = "";
  validity.value = "all";
  error.value = "";
}
async function preview() {
  if (busy.value || !session.value || props.canOperate?.() === false) return;
  close();
  busy.value = true;
  try {
    revision.value = session.value.sourceApiRevision;
    fingerprint.value = basis.value;
    selectedId.value = currentId.value;
    const api = JSON.parse(session.value.snapshot) as ApiAsset;
    resources.value = await props.editor.contractResources();
    plan.value = planContractTests(api, resources.value);
    plan.value.rows.forEach((r, i) => { names.value[i] = previewName(r); choices.value[i] = []; });
  } catch (e) {
    error.value = tr("读取契约失败，请刷新后重试。","Could not read the contract. Refresh and retry.");
    props.reportError?.(e);
  } finally { busy.value = false; }
}
function markStale(e: unknown) {
  if (!(e instanceof Error && e.message.includes("contract-stale"))) return false;
  outdated.value = true;
  return true;
}
async function addAssertion() {
  if (busy.value || !resources.value || props.readOnly || !props.selected || currentId.value !== selectedId.value || stale.value || props.canOperate?.() === false) return;
  busy.value = true;
  try {
    assertContractPreview(resources.value, await props.editor.contractResources());
    if (props.readOnly || !props.selected || currentId.value !== selectedId.value || stale.value || props.canOperate?.() === false) return;
    const list = selectedResponses(currentChoices.value);
    if (list.length) props.selected.assertions.push(contractAssertion(list, crypto.randomUUID()));
    close();
  } catch (e) {
    if (!markStale(e)) props.reportError?.(e);
  } finally { busy.value = false; }
}
async function save() {
  if (props.readOnly || stale.value || !plan.value || !resources.value || busy.value || props.canOperate?.() === false) return;
  const rows = plan.value.rows.flatMap((r,i) => picked.value.includes(i)
    ? [{ ...r, choices: selectedResponses(choices.value[i] ?? []), name: names.value[i]?.trim() || previewName(r) }] : []);
  const cases = adoptContractRows(rows, () => crypto.randomUUID());
  if (!cases.length) return;
  const original = session.value;
  busy.value = true;
  error.value = "";
  try {
    await props.editor.appendContractCases(revision.value, cases, resources.value);
    if (original === session.value) { close(); emit("saved", cases[0]!); }
  } catch (e) {
    if (markStale(e)) return;
    error.value = tr("未确认保存结果。请核对权限、版本或冲突后重试，选择已保留。","Save unconfirmed. Check permissions, version or conflicts. Your selection is retained.");
    if (!(e instanceof Error && e.message === "online-save-feedback")) props.reportError?.(e);
  } finally { busy.value = false; }
}
</script>

<template>
  <section class="contract-plan" :aria-label="tr('契约测试','Contract tests')">
    <div class="plan-head">
      <a-button size="small" data-testid="contract-preview" :disabled="busy" @click="preview">
        {{ plan ? tr("重新生成预览","Refresh preview") : tr("从契约生成","Generate from contract") }}
      </a-button>
      <template v-if="plan">
        <span>{{ tr("已保存的定义","Saved definition") }} · {{ picked.length }} / {{ plan.rows.length }}</span>
        <label v-if="ai && !readOnly">{{ tr("补充重点", "Focus") }}
          <select v-model="focus" data-testid="contract-focus" :disabled="busy || stale || ai.suggestLoading">
            <option value="gaps">{{ tr("边界与缺失", "Input gaps") }}</option>
            <option value="relationships">{{ tr("字段组合与业务关系", "Field relationships") }}</option>
            <option value="authentication">{{ tr("鉴权", "Authentication") }}</option>
            <option value="errors">{{ tr("错误响应", "Error responses") }}</option>
          </select>
        </label>
        <a-button v-if="ai" size="small" :disabled="busy || stale || readOnly || ai.suggestLoading" data-testid="contract-ai" @click="suggest().catch(reportError)">
          {{ tr("AI 补充场景…","Suggest with AI…") }}
        </a-button>
        <a-button size="small" :disabled="busy" data-testid="contract-cancel" @click="close">{{ tr("取消","Cancel") }}</a-button>
        <a-button type="primary" size="small" data-testid="contract-save" :disabled="readOnly || stale || busy || !picked.length" @click="save">
          {{ busy ? tr("保存中…","Saving…") : tr("保存所选用例","Save selected cases") }}
        </a-button>
      </template>
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
    <template v-if="plan">
      <p data-testid="contract-coverage"><strong>{{ tr("已有相同请求", "Matching requests") }} {{ coverage.covered }} · {{ tr("待补输入", "Input gaps") }} {{ coverage.gaps }}</strong>
        · {{ tr("契约错误响应", "Error responses") }} {{ coverage.errors.join(" / ") || tr("未声明", "Unspecified") }}
        · {{ tr("鉴权、组合关系和业务预期待确认，输入覆盖不代表断言有效。","Check authentication, input combinations and business expectations. Input coverage does not validate assertions.") }}</p>
      <p v-if="stale" role="alert">{{ tr("接口、用例或引用的模型和组件已变更，请重新生成。","The API, cases or referenced definitions changed. Refresh the preview.") }}</p>
      <p v-if="readOnly">{{ tr("当前为只读模式","Read-only access") }}</p>
      <p>{{ tr("规则只判断输入是否符合契约。未选响应时不添加断言。","Rules check inputs only. Select a response to add an assertion.") }}</p>
      <div v-if="plan.issues.length" class="plan-issues">
        <p v-for="issue in plan.issues" :key="issue">{{ label(issue.split(" · ")[0]!) }} · {{ field(issue.slice(issue.indexOf(" · ") + 3)) }}</p>
      </div>
      <details v-if="selected && plan.responses.length && currentId === selectedId">
        <summary>{{ tr("为当前用例添加响应断言","Add response assertion to current case") }} · {{ selected.name }}</summary>
        <label v-for="(r, n) in plan.responses" :key="n"><input v-model="currentChoices" type="checkbox" :value="n" :disabled="!r.supported || readOnly" />
          {{ r.status }} · {{ r.media || tr('无正文','No body') }} {{ r.description }} {{ r.supported ? '' : tr('无法验证','Unsupported') }}
        </label>
        <a-button size="small" :disabled="stale || busy || readOnly || !currentChoices.length" @click="addAssertion">{{ tr("加入断言草稿","Add to draft") }}</a-button>
      </details>
      <div class="plan-head">
        <input type="search" v-model="filter" data-testid="contract-filter" :placeholder="tr('搜索字段、取值、规则','Find field, value or rule')" :aria-label="tr('筛选候选用例','Filter candidates')" />
        <select v-model="validity" :aria-label="tr('契约判断','Contract validity')">
          <option value="all">{{ tr("全部","All") }}</option><option value="valid">{{ tr("合法","Valid") }}</option><option value="invalid">{{ tr("违反约束","Invalid") }}</option>
        </select>
      </div>
      <p v-if="!visible.length">{{ tr("没有匹配的候选用例","No matching candidates") }}</p>
      <div class="plan-rows">
        <article v-for="{row,index} in visible" :key="index" :data-rule="row.rule">
          <label class="plan-check"><input type="checkbox" v-model="picked" :value="index" :disabled="row.duplicate || busy || readOnly || stale" />
            <strong>{{ field(row.field) }}</strong>
          </label>
          <span>{{ label(row.rule) }} · <code>{{ value(row.input) }}</code></span>
          <span :class="{ violation: !row.valid }">{{ row.valid ? tr('合法','Valid') : tr('违反约束','Invalid') + ' · ' + label(row.reason!) }}</span>
          <span v-if="row.duplicate">{{ tr('已有相同输入','Input already exists') }}</span>
          <div v-if="picked.includes(index)" class="plan-details">
            <label>{{ tr("名称","Name") }} <input type="text" v-model="names[index]" :disabled="busy" /></label>
            <span>{{ tr("契约字段","Contract field") }} · {{ field(row.source) }}</span>
            <fieldset v-if="plan.responses.length">
              <legend>{{ tr("允许的响应与结构校验","Allowed responses and schema checks") }}</legend>
              <label v-for="(r,n) in plan.responses" :key="n">
                <input v-model="choices[index]" type="checkbox" :value="n" :disabled="!r.supported || busy" data-testid="contract-response" />
                {{ r.status }} · {{ r.media || tr('无正文','No body') }} {{ r.description }} {{ r.supported ? '' : tr('无法验证','Unsupported') }}
              </label>
            </fieldset>
            <details v-if="row.request.body.kind === 'json'">
              <summary>{{ tr("请求正文","Request body") }}</summary>
              <textarea readonly :aria-label="tr('请求正文','Request body')" :value="row.request.body.content" />
            </details>
          </div>
        </article>
      </div>
    </template>
  </section>
</template>

<style scoped>
.contract-plan { display:grid; gap:7px; min-width:0; overflow-wrap:anywhere; font-size:13px; }
.plan-head, article, .plan-details, fieldset { display:flex; align-items:center; gap:8px 12px; flex-wrap:wrap; min-width:0; }
.plan-rows, .plan-issues { max-height:min(48vh,440px); overflow:auto; overscroll-behavior:contain; }
.plan-issues { max-height:78px; color:var(--text-muted); }
article { border-top:1px solid var(--border); padding:9px 2px; }
.plan-check { flex:1 1 170px; min-width:0; }
.plan-details { width:100%; padding:6px 14px; background:var(--surface-muted); border-radius:6px; }
fieldset, .plan-details details { flex-basis:100%; }
input:not([type=checkbox]),select,textarea { color:inherit; background:var(--surface); border:1px solid var(--border); border-radius:5px; padding:4px 7px; max-width:100%; }
textarea { display:block; width:100%; min-height:64px; }
.violation,[role=alert] { color:var(--fail); }
p { margin:0; }
summary { cursor:pointer; }
</style>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { Modal as AModal, Button as AButton } from "ant-design-vue";
import { ArrowLeftOutlined, ArrowRightOutlined, CloseOutlined, FileTextOutlined, SafetyOutlined, SyncOutlined, ThunderboltOutlined } from "@ant-design/icons-vue";
import type { Workflow, StressPlan } from "@apitern/core";
import { useI18n } from "vue-i18n";
import { stressKey, type StressChoice } from "../../execution/stressTargets.js";
import { usePlanSession, type PlanSessionProps } from "../../ai/usePlanSession.js";
import { trackPlanReviewChanges } from "../../ai/reviewExit.js";
import { modelSourceLabel } from "../../ai/routing.js";
import AiInvocationModel from "./AiInvocationModel.vue";
import AiFlowReview from "./AiFlowReview.vue";
import AiLoadReview from "./AiLoadReview.vue";
import AiPlanChanges from "./AiPlanChanges.vue";
import "../../styles/ai-planning.css";

const props = defineProps<PlanSessionProps>();
const emit = defineEmits<{ workflow: [flow: Workflow]; stress: [plan: StressPlan] }>();
const { t, te, locale } = useI18n();
const en = computed(() => locale.value.startsWith("en"));
const tr = (zh: string, english: string) => en.value ? english : zh;
const {
  opened, suspended, instruction, chosen, busy, error, limits, model, resolved, hardLimits, task, preview, outbound,
  result, load, inspection, singleCall, retained, rows, unsupported, selectionIssue, allowed, reviewing, details,
  omit, authorized, switching, changed, risky, candidate, open, close, reuse, reset, perform, updateLoad, settings, changeModel,
} = usePlanSession(props, next => {
  if (next.workflow) emit("workflow", next.workflow);
  if (next.stress) emit("stress", next.stress);
});
trackPlanReviewChanges(changed);
const loadReview = ref<InstanceType<typeof AiLoadReview>>();
const flowReview = ref<InstanceType<typeof AiFlowReview>>();
const title = computed(() => props.workflow ? tr("工作流编排", "Workflow design") : tr("压测编排", "Load planning"));
const filter = ref("");
const ambiguousLabels = computed(() => {
  const seen = new Set<string>(), repeat = new Set<string>();
  for (const row of props.targets) {
    if (seen.has(row.label)) repeat.add(row.label);
    seen.add(row.label);
  }
  return repeat;
});
const labelFor = (row: StressChoice) => {
  if (!ambiguousLabels.value.has(row.label)) return row.label;
  const target = row.target;
  return row.label + " · " + (target.kind === "case" ? target.caseId + " / " + target.apiId : target.workflowId);
};
const filtered = computed(() => {
  const words = filter.value.trim().toLowerCase().split(/\s+/);
  return words[0] ? props.targets.filter(row => {
    const text = (row.label+" "+stressKey(row.target)).toLowerCase();
    return words.every(word => text.includes(word));
  }) : props.targets;
});
const action = computed(() => props.workflow ? tr("AI 编排工作流", "AI workflow") : tr("AI 编排压测", "AI traffic plan"));
const name = computed(() => props.workflow?.name || props.planName || tr("新压测计划", "New plan"));
const path = computed(() => (props.workflow ? tr("工作流", "Workflows") : tr("测试 / 压测计划", "Tests / Load plans")) + " / " + name.value);
const names = computed(() => rows.value.map((row, i) => props.plan?.scenarios?.[i]?.name ?? row.label));
const heading = computed(() => load.value ? load.value.mode === "weighted" ? tr("权重分配", "Weighted") : tr("独立负载", "Independent")
  : inspection.value ? tr("新增节点与连线", "Proposed nodes and edges")
  : preview.value ? tr("确认外发", "Confirm request") : tr("编排范围", "Scope"));
const add = computed(() => candidate.value.approved?.workflow?.nodes.slice(props.workflow?.nodes.length ?? 0));
const blocked = computed(() => candidate.value.blocked);
const problem = (code: string) => {
  switch (code) {
    case "terminal": return tr("请选择有唯一入口、唯一非条件末端的工作流。","Select a workflow with one entry and one non-conditional end.");
    case "tooFew": return tr("至少选择两个已保存目标。可在原编辑器继续手动编排。","Select two or more saved targets, or use the manual editor.");
    case "partition": return tr("分区计划请继续使用原编辑器。","Use the editor to configure partitions.");
    case "phased": return tr("分阶段计划按 Key 编排，请在原编辑器调整。","Use the editor for key-based phases.");
    case "policy": return tr("计划已设置数据策略，请在原编辑器调整。","The plan uses a data policy. Continue in the editor.");
    case "mapped": return tr("准备步骤有输出映射，请在原编辑器调整。","Setup outputs must be edited manually.");
    case "existing": return tr("请保留已有节点并选择可追加的目标。","Keep existing nodes and select a new target.");
    case "disabled": return tr("该用途已停用，请核对用途设置。","This use is disabled. Check its assignment.");
    case "ai-plan-target": return tr("请核对已保存用例或已发布工作流。","Review saved cases and published workflows.");
    case "traffic": return tr("请核对速率、并发、时长和迭代上限。","Review rate, duration, capacity and iteration limits.");
    case "uncertain": return tr("模型无法确认依赖或负载，请修订要求。","Resolve ambiguity in the instructions and generate again.");
    case "missing": return tr("有依赖未解决","Unresolved dependencies");
    case "ai-plan-ambiguous-scope": return tr("不同环境的用例定义不一致，请核对目标。","Case variants differ across environments.");
    case "ai-plan-invalid-output": return tr("没有可用编排，请修订描述后重试。","No valid proposal. Revise the request and retry.");
    case "stale": return tr("项目、位置或外发内容已变化，请重新预览。","The source, location or payload changed. Preview again.");
    case "blocked": case "reference": case "cleanup": return tr("请修订顺序、引用或参数。","Review order, references or parameters.");
  }
  if (code.startsWith("ai-policy")) return tr("在线策略阻止请求，请检查授权和配额。","Check online permissions and quota.");
  if (code.includes("budget")) return tr("超过 AI 预算，请减少目标或缩短描述。","Reduce targets or instructions to fit the budget.");
  const key = "ai.errors." + code;
  if (te(key)) return t(key);
  return tr("无法生成，请核对当前模型、目标及连接。","Cannot generate. Check model, targets and connection.");
};
const warning = computed(() => error.value ? problem(error.value)
  : !result.value && selectionIssue.value && (chosen.value.length>=2 || selectionIssue.value!=="tooFew") ? problem(selectionIssue.value) : "");
const pending = ref<"revise" | "close">();
const timer = ref(0);
let tick: ReturnType<typeof setInterval> | undefined;
watch(busy, value => {
  clearInterval(tick);
  if (value==="generate") {
    const since = Date.now();
    timer.value = 0;
    tick = setInterval(() => timer.value = Math.floor((Date.now()-since)/1000), 1000);
  }
});
onBeforeUnmount(() => clearInterval(tick));
const page = ref<HTMLElement>();
let position = 0, lastFocus: HTMLElement | undefined;
function review() {
  if (!candidate.value.approved || switching.value) return;
  remember(); reviewing.value = true;
}
function remember() {
  position = page.value?.scrollTop ?? 0;
  lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
  void nextTick(() => { if (page.value) page.value.scrollTop = 0; });
}
function resume() {
  void nextTick(() => {
    if (page.value) page.value.scrollTop = position;
    lastFocus?.focus({ preventScroll: true });
  });
}
function back() {
  if (details.value) details.value = false;
  else { reviewing.value = false; authorized.value = false; }
  resume();
}
function confirmLeave() {
  if (pending.value === "close") close();
  else reset();
  pending.value = undefined;
}
function leave(next: "revise" | "close") {
  if (busy.value === "generate") { reset(); return; }
  if (changed.value) { pending.value = next; return; }
  if (next === "close") close();
  else reset();
}
function escape() {
  if (pending.value) { pending.value = undefined; return; }
  if (details.value || reviewing.value) { back(); return; }
  if (loadReview.value?.escape() || flowReview.value?.escape()) return;
  leave("close");
}
function openDetails() { remember(); details.value = true; }
watch(opened, () => { pending.value = undefined; lastFocus = undefined; position = 0; filter.value = ""; });
</script>
<template>
  <a-button size="small" data-testid="ai-model-plan-open" :title="unsupported ? problem(unsupported) : action"
    :disabled="disabled || !!unsupported" @click="open">{{ action }}</a-button>
  <small v-if="unsupported && plan" class="ai-plan-why">{{ problem(unsupported) }}</small>
  <a-modal :open="opened && !suspended" :width="'100%'" :footer="null" :closable="false" wrap-class-name="ai-plan-wrap"
    :mask-closable="false" :mask-style="{ background: 'transparent' }" @cancel="escape">
    <div class="ai-plan" :aria-label="title">
      <div class="plan-header">
        <span class="plan-symbol"><ThunderboltOutlined/></span>
        <div class="plan-heading"><h3>{{ title }}</h3><small :title="name">{{ name }}　·　{{ heading }}</small></div>
        <button v-if="result && !details && !reviewing" type="button" class="text-link" data-testid="ai-plan-details" @click="openDetails"><FileTextOutlined/> {{ tr('生成详情','Generation details') }}</button>
        <small v-if="preview" class="plan-model" :title="preview.destination.modelId">{{ preview.destination.modelId }}</small>
        <button type="button" class="text-link close-plan" :aria-label="tr('关闭','Close')" @click="leave('close')"><CloseOutlined/></button>
      </div>
      <div v-if="pending" role="alert" class="plan-callout warn plan-leave">
        {{ tr('将放弃本次审阅中的修改，原草稿不变。','Edits to this proposal will be discarded. Your original draft is unchanged.') }}
        <button type="button" class="text-link" @click="pending=undefined">{{ tr('继续编辑','Keep editing') }}</button>
        <button type="button" class="text-link" data-testid="ai-confirm-discard" @click="confirmLeave">{{ tr('放弃修改','Discard edits') }}</button>
      </div>
      <main ref="page" :class="{ 'is-flow': inspection && !reviewing && !details }" :inert="pending ? true : undefined">
        <section v-if="busy==='generate'" class="plan-loading" role="status">
          <SyncOutlined spin/> {{ tr('正在生成编排','Generating') }} · {{ timer }} {{ tr('秒','s') }}
        </section>
        <section v-else-if="!preview" class="plan-form">
          <label>{{ tr("业务要求","Business goal") }}
            <textarea v-model="instruction" data-testid="ai-model-plan-instruction" :disabled="!!busy" rows="2" maxlength="4096"
              :placeholder="plan ? tr('例如，浏览和下单按 3 比 1 分配','Browse and buy in a 3:1 ratio') : tr('例如，创建订单后按订单号查询，最后删除','Create, query by order ID, then delete')" />
          </label>
          <AiInvocationModel :ai="ai" :task="task" :disabled="!!busy" :inactive="resolved?.disabled" :model-value="model" :origin="resolved?.source"
            :resolved-id="resolved?.modelProfileId" @update:model-value="changeModel" @settings="settings"/>
          <template v-if="limits && hardLimits">
            <h4>{{ tr("本次限制","Limits for this proposal") }} <small>{{ tr("受计划与执行位置限制","Subject to plan and location limits") }}</small></h4>
            <div class="plan-inputs">
              <label>{{ tr("请求上限 · 次/秒","Request cap · req/s") }}
                <input v-model.number="limits.maxRps" :disabled="!!busy" type="number" min="0" step="any" :max="hardLimits.maxRps" :aria-invalid="limits.maxRps>hardLimits.maxRps || !limits.maxRps"/>
                <small>≤ {{ hardLimits.maxRps }}</small>
              </label>
              <label>{{ tr("并发上限 · VU","Capacity · VU") }}
                <input v-model.number="limits.maxVus" :disabled="!!busy" type="number" min="1" :max="hardLimits.maxVus" :aria-invalid="limits.maxVus>hardLimits.maxVus || !limits.maxVus"/>
                <small>≤ {{ hardLimits.maxVus }}</small>
              </label>
              <label>{{ tr("时长上限 · 秒","Max duration · s") }}
                <input v-model.number="limits.seconds" :disabled="!!busy" type="number" min="1" :max="hardLimits.seconds" :aria-invalid="limits.seconds>hardLimits.seconds || !limits.seconds"/>
                <small>≤ {{ hardLimits.seconds }}</small>
              </label>
              <label>{{ tr("总迭代上限 · 次","Iteration cap") }}
                <input v-model.number="limits.iterations" :disabled="!!busy" type="number" min="1" :max="hardLimits.iterations" :aria-invalid="limits.iterations>hardLimits.iterations || !limits.iterations"/>
                <small>≤ {{ hardLimits.iterations }}</small>
              </label>
            </div>
          </template>
          <div class="plan-row"><h4>{{ tr("允许模型分析的目标","Targets for analysis") }} · {{ chosen.length }} / 16</h4>
            <small>{{ tr('至少选择两个已保存目标','Select at least two saved targets') }}</small>
          </div>
          <input v-if="targets.length>6" v-model="filter" type="search" class="plan-search"
            :placeholder="tr('搜索模块、接口、用例或工作流','Find module, API, case or workflow')"
            :aria-label="tr('筛选可选目标','Filter targets')"/>
          <div class="plan-targets">
            <label v-for="row in filtered" :key="stressKey(row.target)">
              <input v-model="chosen" type="checkbox" data-testid="ai-model-plan-target" :value="stressKey(row.target)"
                :disabled="!!busy || retained.includes(stressKey(row.target)) || (chosen.length>=16 && !chosen.includes(stressKey(row.target)))" />
              <span>{{ labelFor(row) }}</span><small v-if="reuse(row)">{{ tr('已有节点 · 复用','Existing · reuse') }}</small>
              <small v-else-if="retained.includes(stressKey(row.target))">{{ tr('保留','Retained') }}</small>
              <small v-else-if="row.target.kind==='workflow'">{{ tr('工作流','Workflow') }}</small>
            </label>
            <div v-if="!filtered.length" class="plan-callout">{{ tr('没有匹配的目标','No matching targets') }}</div>
          </div>
        </section>
        <section v-if="preview && outbound && (!result || details) && busy!=='generate'" class="plan-form">
          <h4>{{ details ? tr("生成详情","Generation details") : tr("确认外发","Confirm outbound data") }}</h4>
          <AiInvocationModel v-if="!details" :ai="ai" :task="task" :disabled="!!busy" :model-value="model" :origin="preview.destination.modelSource"
            :resolved-id="preview.destination.modelProfileId" @update:model-value="changeModel" @settings="settings"/>
          <div class="plan-callout">
            <template v-if="details">{{ modelSourceLabel(preview.destination.modelSource,en) }} · </template>
            {{ preview.destination.modelId }} · {{ preview.outbound?.target || preview.destination.baseUrl }} · {{ preview.bytes }} B
          </div>
          <p>{{ outbound.instruction }}</p>
          <p v-if="limits">{{ limits.maxRps }} {{ tr('请求/秒','req/s') }} · {{ limits.maxVus }} VU · {{ limits.seconds }} s · {{ limits.iterations }} {{ tr('次迭代','iterations') }}</p>
          <div v-if="load" class="plan-callout">{{ tr("模型依据与假设","Model assumptions") }} · {{ load.assumption }}</div>
          <div class="plan-table">
            <table><thead><tr><th>{{ tr("目标","Target") }}</th><th>{{ tr("输入","Inputs") }}</th><th>{{ tr("提取","Extractions") }}</th></tr></thead>
              <tbody><tr v-for="(fact,i) in outbound.facts" :key="fact.ref">
                <th>{{ fact.ref }} · {{ fact.method }} · {{ fact.name }} <small v-if="fact.retained">{{ tr("已有节点","Existing") }}</small>
                  <small v-if="rows[i] && ambiguousLabels.has(rows[i]!.label)" class="local-ref">{{ tr('仅本地核对','Local reference') }} · {{ labelFor(rows[i]!) }}</small>
                </th>
                <td>{{ fact.inputs.join(", ") || "—" }} <small v-if="fact.blockedInput">{{ tr('需手动核对','Needs review') }}</small></td>
                <td>{{ fact.outputs.map(x => x.name + (x.required ? tr("（必需）", " (required)") : tr("（可选）"," (optional)"))).join(", ") || "—" }}</td>
              </tr></tbody>
            </table>
          </div>
          <details><summary>{{ tr("外发原文","Outbound payload") }}</summary><code>{{ preview.outbound?.content }}</code></details>
          <small>{{ tr("不含请求正文、认证或脚本。请检查描述与名称中有无隐私信息。","No request bodies, authentication or scripts. Check instructions and names for private data.") }}</small>
        </section>
        <template v-if="result">
          <div v-show="!reviewing && !details" :class="{ 'graph-slot': inspection }">
            <AiLoadReview v-if="load && limits" ref="loadReview" :en="en" :limits="limits" :draft="load" :names="names"
              :single-call="singleCall" @pending="switching=$event" @replace="updateLoad" @revise="leave('revise')"/>
            <AiFlowReview v-if="inspection && workflow" ref="flowReview" :flow="workflow" :items="inspection.items" :en="en"
              :omit="omit" @omit="omit=$event" @edit="authorized=false"/>
          </div>
          <AiPlanChanges v-if="reviewing" :en="en" :steps="inspection?.items" :workflow="workflow" :plan="plan"
            :next="candidate.approved?.stress" :choices="rows" :title="path" :omit-cleanup="omit" :risky="risky"
            :estimate="candidate.approved?.iterations" :environment-name="environmentName" v-model="authorized"/>
        </template>
      </main>
      <div class="plan-footer" :inert="pending ? true : undefined">
        <span v-if="warning" class="failed" role="alert">{{ warning }}</span>
        <span v-else-if="blocked && !details" class="failed" role="alert">
          <button v-if="inspection?.items.some(item=>item.issue)" type="button" class="failed text-link" @click="flowReview?.showIssue()">
            {{ problem(blocked) }}
          </button>
          <button v-else-if="loadReview?.hasIssue()" type="button" class="failed text-link" @click="loadReview.showIssue()">
            {{ tr('检查负载限制','Check load limits') }}
          </button>
          <template v-else>{{ problem(['uncertain','traffic','terminal','missing','existing','cleanup'].includes(blocked) ? blocked : 'blocked') }}</template>
        </span>
        <span v-else-if="load && !reviewing && !details && candidate.approved" class="passed"><SafetyOutlined/> {{ tr('限制校验通过','Limits verified') }}</span>
        <span v-else-if="add && !reviewing && !details">{{ tr('新增','Added') }} {{ add.length }} {{ tr('个节点','nodes') }} · {{ add.filter(n=>n.kind==='condition').length }} {{ tr('个条件','conditions') }}</span>
        <button v-if="details || reviewing" type="button" class="text-link" data-testid="ai-plan-back" :disabled="!!busy" @click="back">
          <ArrowLeftOutlined/> {{ details ? tr('返回审阅','Back to review') : tr('继续编辑','Continue editing') }}
        </button>
        <div class="plan-actions">
          <a-button v-if="busy==='generate'" data-testid="ai-model-plan-stop" @click="reset">{{ tr('停止生成','Stop') }}</a-button>
          <template v-else-if="!details">
            <a-button v-if="!result || reviewing" data-testid="ai-model-plan-cancel" @click="leave('close')">{{ tr("取消","Cancel") }}</a-button>
            <a-button v-if="preview && !reviewing" type="text" :disabled="!!busy" @click="leave('revise')"><SyncOutlined/>{{ tr("修订要求","Revise") }}</a-button>
            <a-button v-if="!preview" type="primary" data-testid="ai-model-plan-preview" :loading="!!busy" :disabled="!allowed" @click="perform('preview')">{{ tr("预览外发","Preview") }}</a-button>
            <a-button v-else-if="!result" type="primary" data-testid="ai-model-plan-generate" :loading="!!busy" :disabled="!allowed" @click="perform('generate')">{{ tr("确认发送并生成","Send and generate") }}</a-button>
            <a-button v-else-if="!reviewing" type="primary" data-testid="ai-model-plan-review" :disabled="!candidate.approved || switching" @click="review">{{ tr('核对变更','Review changes') }}<ArrowRightOutlined/></a-button>
            <a-button v-else type="primary" data-testid="ai-model-plan-adopt" :loading="!!busy" :disabled="!candidate.approved || (risky && !authorized)" @click="perform('adopt')">
              {{ plan ? tr("更新压测草稿","Update load draft") : tr("更新工作流草稿","Update workflow draft") }}
            </a-button>
          </template>
        </div>
      </div>
    </div>
  </a-modal>
</template>

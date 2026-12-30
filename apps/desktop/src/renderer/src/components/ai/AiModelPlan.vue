<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { Modal as AModal, Button as AButton } from "ant-design-vue";
import { useI18n } from "vue-i18n";
import type { Workflow, StressPlan } from "@apitern/core";
import type { AiStore } from "../../stores/ai.js";
import type { ProjectLocator } from "../../../../shared/locations.js";
import type { AiContextPreviewDto, AiPrepareInput } from "../../../../shared/ai/contract.js";
import { PlanningSchema, planSelection, type AiPlanResult, type PlanFact, type PlanLimits } from "../../../../shared/ai/plan.js";
import { stressKey, type StressChoice } from "../../execution/stressTargets.js";
import { copy } from "../../execution/scenarioLoad.js";
import { compilePlan, defaultLimits } from "../../ai/planCompiler.js";

const props = defineProps<{ ai: AiStore; project?: ProjectLocator | null; workflow?: Workflow; plan?: StressPlan;
  vuLimit?: number; targets: StressChoice[]; disabled: boolean }>();
const emit = defineEmits<{ workflow: [flow: Workflow]; stress: [plan: StressPlan] }>();
const { locale } = useI18n();
const tr = (zh: string, en: string) => locale.value.startsWith("zh") ? zh : en;
const tooFew = computed(() => props.targets.length < 2 ? tr("至少需要两个可用目标", "At least two eligible targets required") : undefined);
const title = computed(() => props.workflow ? tr("AI 编排工作流", "AI workflow") : tr("AI 编排压测", "AI traffic plan"));
const format = (n: number) => Number(n.toFixed(2));
const opened = ref(false), instruction = ref(""), chosen = ref<string[]>([]), busy = ref(false), error = ref("");
const limits = ref<PlanLimits>(), result = ref<AiPlanResult>();
const active = computed(() => props.ai.planContext(props.project));
const prepared = shallowRef<{ previewId: string; preview: AiContextPreviewDto; input: AiPrepareInput }>();
const preview = computed(() => prepared.value?.preview);
const outbound = computed(() => preview.value?.outbound && JSON.parse(preview.value.outbound.content) as { facts: PlanFact[]; instruction: string });
const retained = computed(() => props.plan?.scenarios?.map(row => stressKey(row.target)) ?? (props.plan ? [stressKey(props.plan.target)] : []));
const rows = computed(() => chosen.value.map(key => props.targets.find(row => stressKey(row.target) === key)).filter(row => !!row));
const planSpec = computed(() => PlanningSchema.safeParse({
  kind: props.workflow ? "workflow" : "stress", ...(props.plan ? { limits: limits.value } : {}),
  targets: rows.value.map(({ target }) => target.kind === "case" ? target : { kind: target.kind, workflowId: target.workflowId }),
}));
const steps = computed(() => result.value && "steps" in result.value.draft ? result.value.draft.steps : undefined);
const load = computed(() => result.value && "mode" in result.value.draft ? result.value.draft : undefined);
const weights = computed(() => load.value?.targets.reduce((n, item) => n + Number(item.weight), 0) ?? 0);
const computedDraft = computed(() => {
  if (!result.value || props.disabled) return;
  try {
    return { approved: compilePlan(result.value, rows.value, { workflow: props.workflow, plan: props.plan, limits: limits.value, vuLimit: props.vuLimit }) };
  } catch (issue) { return { blocked: issue instanceof Error ? issue.message : "reference" }; }
});
function label(id: string) {
  const row = result.value?.facts.find(item => item.ref === id);
  return row ? row.ref + " · " + row.name : id;
}
function problem(code: string) {
  if (code === "terminal") return tr("请选择有唯一末端的工作流。", "Choose a workflow with one terminal node.");
  if (code === "ai-plan-target") return tr("目标不可用，请核对已保存用例或已发布工作流。", "Review saved cases and published workflows.");
  if (code === "traffic") return tr("请修订速率、并发、时长和迭代上限。各场景的峰值之和不得超限。", "Review rates, capacity, duration and iterations. Combined peaks must fit.");
  if (code === "uncertain") return tr("模型未确认依赖或负载。请补充要求，重新生成。", "Resolve ambiguity in the instructions and generate again.");
  if (code === "missing") return tr("每步仅支持一个已核实的路径或查询变量。请检查来源是否缺失、被覆盖或来自可选分支。", "Each step supports one proven path or query binding. Check for missing, overwritten or conditional sources.");
  if (code === "ai-plan-ambiguous-scope") return tr("环境覆盖的用例定义不同，请选择一致的目标。", "Case variants differ across environments.");
  if (code === "ai-plan-invalid-output") return tr("模型没有返回可用编排，请修订描述后重试。", "No valid proposal returned. Revise the request and retry.");
  if (code.startsWith("ai-policy")) return tr("在线策略阻止请求，请检查授权和配额。", "Check online permissions and quota.");
  if (code.includes("budget")) return tr("超过 AI 预算，请减少目标或缩短描述。", "Reduce targets or instructions to fit the AI budget.");
  if (code === "stale") return tr("项目或外发内容已变化，请重新预览。", "Source or preview changed. Prepare again.");
  if (code === "blocked") return tr("请核对顺序、引用与负载参数，修订后再采纳。", "Review order, references and load settings before adoption.");
  return tr("请核对目标和设置中的 AI 用例建议模型。", "Review targets and the case suggestion model in settings.") + " (" + code + ")";
}

let serial = 0, operationId = "";
function reset() {
  serial++;
  if (operationId) void props.ai.planCancel(operationId).catch(() => {});
  operationId = "";
  busy.value = false; error.value = ""; prepared.value = undefined; result.value = undefined;
}
function close() { reset(); opened.value = false; instruction.value = ""; chosen.value = []; }
function open() {
  if (props.disabled) return;
  reset();
  chosen.value = [...retained.value];
  limits.value = props.plan ? defaultLimits(props.plan, props.vuLimit) : undefined;
  opened.value = true;
}
watch(() => [props.workflow, props.plan, props.targets, props.disabled, props.vuLimit, active.value?.stamp], () => {
  if (opened.value) close();
}, { deep: true });
onBeforeUnmount(close);
async function perform(action: "preview" | "generate" | "adopt") {
  if (props.disabled || !opened.value || busy.value || !planSpec.value.success || !instruction.value.trim()) return;
  const stamp = active.value?.stamp, source = active.value?.source, id = ++serial;
  if (!source) { error.value = problem("stale"); return; }
  const current = () => serial === id && opened.value && !props.disabled && stamp === active.value?.stamp;
  busy.value = true; error.value = "";
  try {
    if (action === "preview") {
      const planning = planSpec.value.data;
      const input = copy({ selection: planSelection(source, planning), bodySelection: [], planning, instruction: instruction.value });
      const answer = await props.ai.planPreview(input);
      if (!answer.preview.outbound) throw Error("stale");
      if (current()) prepared.value = { ...answer, input };
      return;
    }
    const request = prepared.value;
    if (!request) return;
    if (action === "generate") {
      operationId = crypto.randomUUID();
      const answer = await props.ai.planGenerate({ operationId, previewId: request.previewId, selection: copy(request.input.selection) });
      if (!current()) return;
      if (answer.bindingId !== request.preview.source.bindingId || !answer.plan) throw Error("stale");
      result.value = copy(answer.plan);
      return;
    }
    const proposal = computedDraft.value?.approved;
    if (!proposal) return;
    // Re-read the saved snapshot and online policy. This does not invoke the provider.
    const fresh = await props.ai.planPreview(copy(request.input));
    if (!current()) return;
    const before = request.preview, after = fresh.preview;
    if (before.source.definitionRevision !== after.source.definitionRevision || before.source.projectId !== after.source.projectId
      || before.source.projectVersion !== after.source.projectVersion || before.source.editRevision !== after.source.editRevision
      || JSON.stringify(before.outbound) !== JSON.stringify(after.outbound) || JSON.stringify(before.destination) !== JSON.stringify(after.destination))
      throw Error("stale");
    if (proposal.workflow) emit("workflow", proposal.workflow);
    if (proposal.stress) emit("stress", proposal.stress);
    close();
  } catch (issue) {
    if (!current()) return;
    reset();
    error.value = problem(issue instanceof Error && issue.message === "stale" ? "stale" : props.ai.planError(issue));
  } finally { if (id === serial) { busy.value = false; operationId = ""; } }
}
const allowed = computed(() => !!instruction.value.trim() && planSpec.value.success && rows.value.length === chosen.value.length
  && (limits.value?.maxRps ?? 0) <= (props.plan?.maxRps ?? Infinity) && (limits.value?.maxVus ?? 0) <= (props.vuLimit ?? 1000));
</script>
<template>
  <a-button size="small" data-testid="ai-model-plan-open" :title="tooFew" :disabled="disabled || !!tooFew" @click="open">{{ title }}</a-button>
  <a-modal :open="opened" :title="title" :width="810" :mask-closable="false" @cancel="close">
    <div class="plan-body">
      <template v-if="!preview">
        <label>{{ tr("业务要求","Business goal") }}
          <textarea v-model="instruction" data-testid="ai-model-plan-instruction" :disabled="busy" rows="2" maxlength="4096"
            :placeholder="plan ? tr('例如，浏览和下单按 3 比 1 分配','For example, browse and buy in a 3:1 ratio') : tr('例如，创建订单后按订单号查询，最后删除','Create an order, query it by ID, then delete it')" />
        </label>
        <div v-if="limits" class="fields">
          <label>{{ tr("速率上限","Max requests/s") }} <input v-model.number="limits.maxRps" :disabled="busy" type="number" min="0" :max="plan?.maxRps"/> RPS</label>
          <label>{{ tr("并发上限","Capacity") }} <input v-model.number="limits.maxVus" :disabled="busy" type="number" min="1" :max="vuLimit"/> VU</label>
          <label>{{ tr("时长上限","Max duration") }} <input v-model.number="limits.seconds" :disabled="busy" type="number" min="1"/> s</label>
          <label>{{ tr("总迭代上限","Iterations") }} <input v-model.number="limits.iterations" :disabled="busy" type="number" min="1"/></label>
        </div>
        <h4>{{ tr("允许模型分析的目标","Targets for analysis") }} · {{ chosen.length }} / 16</h4>
        <div class="options">
          <label v-for="row in targets" :key="stressKey(row.target)">
            <input v-model="chosen" type="checkbox" data-testid="ai-model-plan-target" :value="stressKey(row.target)"
              :disabled="busy || retained.includes(stressKey(row.target)) || (chosen.length >= 16 && !chosen.includes(stressKey(row.target)))" />
            {{ row.label }} <small>{{ row.target.kind === 'case' ? row.target.apiId.slice(-8) : row.target.workflowId.slice(-8) }}</small>
          </label>
        </div>
        <p v-if="chosen.length < 2">{{ tr("至少选两项，使用保存的定义。","Choose at least two saved targets.") }}</p>
        <p v-else-if="instruction.trim() && !allowed">{{ tr("请核对目标及流量限制。","Review targets and traffic limits.") }}</p>
      </template>
      <template v-else-if="outbound && !result">
        <h4>{{ tr("确认外发","Confirm outbound data") }}</h4>
        <p>{{ preview.destination.modelId }} · {{ preview.outbound?.target || preview.destination.baseUrl }} · {{ preview.bytes }} B</p>
        <p>{{ outbound.instruction }}</p>
        <p v-if="limits">{{ limits.maxRps }} RPS · {{ limits.maxVus }} VU · {{ limits.seconds }} s · {{ limits.iterations }} {{ tr("次迭代","iterations") }}</p>
        <ol>
          <li v-for="fact in outbound.facts" :key="fact.ref">
            <strong>{{ fact.ref }} · {{ fact.method }}</strong> {{ fact.name }}
            <div v-if="fact.inputs.length">{{ tr("变量","Inputs") }} · {{ fact.inputs.join(", ") }}</div>
            <div v-if="fact.outputs.length">{{ tr("提取","Extractions") }} · {{ fact.outputs.map(x => x.name + (x.required ? tr("（必需）", " (required)") : tr("（可选）", " (optional)"))).join(", ") }}</div>
          </li>
        </ol>
        <details><summary>{{ tr("外发原文","Outbound payload") }}</summary><code>{{ preview.outbound?.content }}</code></details>
        <p>{{ tr("不含请求正文、认证或脚本。请检查描述与名称中有无隐私信息。","No request bodies, authentication or scripts. Check the instructions and names for private data.") }}</p>
      </template>
      <template v-else-if="result">
        <template v-if="steps && workflow">
          <h4>{{ tr("新增编排","Proposed sequence") }}
            <span v-if="computedDraft?.approved?.workflow"> · +{{ computedDraft.approved.workflow.nodes.length - workflow.nodes.length }} {{ tr("节点","nodes") }}
              · +{{ computedDraft.approved.workflow.edges.length - workflow.edges.length }} {{ tr("连线","edges") }}</span></h4>
          <ol>
            <li v-for="(step,i) in steps" :key="i">
              <strong>{{ label(step.target) }}</strong> <span v-if="step.cleanup"> · {{ tr("正常路径清理","Normal-path cleanup") }}</span>
              <div v-if="step.source">{{ step.source }}.{{ step.output }} → {{ step.target }}.{{ step.input }}</div>
              <div v-if="step.when !== 'always'">{{ step.output }} {{ step.when === 'exists' ? tr("存在","exists") : "= " + step.equals }}
                · {{ tr("否则跳至","else") }} {{ steps[i+1]?.target ?? tr("结束","end") }}</div>
              <small class="evidence">{{ step.certainty === 'supported' ? tr("模型依据","Model rationale") : tr("待核实","Uncertain") }} · {{ step.reason }}</small>
            </li>
          </ol>
          <p>{{ tr("按已保存的用例提取并传值。分支跳过仍可进入清理，执行失败或取消会中止后续步骤。","Saved case extractions supply variables. Skipped branches rejoin. Failure or cancellation stops later steps.") }}</p>
        </template>
        <template v-if="load && plan">
          <h4>{{ load.mode === "weighted" ? tr("按权重分配","Weighted traffic") : tr("独立负载","Independent loads") }} ·
            {{ tr("场景","Scenarios") }} {{ retained.length }} → {{ load.targets.length }}</h4>
          <p>{{ load.assumption }}</p>
          <p v-if="limits">{{ tr("允许上限","Limits") }} · {{ limits.maxRps }} RPS · {{ limits.maxVus }} VU · {{ limits.seconds }} s · {{ limits.iterations }} {{ tr("次迭代","iterations") }}</p>
          <p v-if="computedDraft?.approved">{{ plan.maxVus }} → {{ computedDraft.approved.stress?.maxVus }} VU ·
            {{ tr("预计迭代","Estimated iterations") }} {{ computedDraft.approved.iterations }} ·
            {{ tr("测量期预计请求","Estimated measured requests") }} {{ computedDraft.approved.requests ?? tr("取决于数据行与工作流分支","Depends on data and branches") }}</p>
          <label>{{ tr("速率上限","Rate limit") }} <input v-model.number="load.maxRps" :disabled="busy" type="number" min="0"/> RPS</label>
          <ol v-if="load.mode==='weighted'"><li v-for="(item,i) in load.targets" :key="i">{{ label(item.target) }}
            <label>{{ tr("权重","Weight") }}
              <input v-model.number="item.weight" :disabled="busy" type="number" min="1" max="100"/> {{ weights ? format(item.weight * 100 / weights) : 0 }}%</label>
          </li></ol>
          <div class="schedule" v-for="(schedule,i) in load.schedules" :key="i">
            <strong>{{ load.mode==='weighted' ? tr("共享负载","Shared schedule") : label(load.targets[i]?.target ?? '') }}</strong>
            <div class="fields">
              <label>{{ tr("初始速率","Initial rate") }} <input v-model.number="schedule.startRate" :disabled="busy" type="number" min="0"/> /s</label>
              <label>VU <input v-model.number="schedule.maxVus" :disabled="busy" type="number" min="1"/></label>
              <label>{{ tr("迭代上限","Iteration cap") }} <input v-model.number="schedule.iterations" :disabled="busy" type="number" min="1"/></label>
              <label v-if="load.mode==='independent'">{{ tr("延迟","Delay") }} <input v-model.number="schedule.delaySeconds" :disabled="busy" type="number" min="0"/> s</label>
            </div>
            <div v-for="(stage,j) in schedule.stages" :key="j" class="fields">
              <label>{{ tr("阶段","Stage") }} {{ j+1 }} · {{ tr("时长","Duration") }} <input v-model.number="stage.seconds" :disabled="busy" type="number" min="1"/> s</label>
              <label>{{ tr("目标速率","Target rate") }} <input v-model.number="stage.rate" :disabled="busy" type="number" min="0"/> /s</label>
            </div>
          </div>
        </template>
        <p v-if="computedDraft?.blocked" role="alert">{{ problem(['uncertain','traffic','terminal','missing'].includes(computedDraft.blocked) ? computedDraft.blocked : 'blocked') }}</p>
      </template>
      <p v-if="error" role="alert">{{ error }}</p>
    </div>
    <template #footer>
      <a-button data-testid="ai-model-plan-cancel" @click="close">{{ tr("取消","Cancel") }}</a-button>
      <a-button v-if="preview" :disabled="busy" @click="reset">{{ tr("修订要求","Revise") }}</a-button>
      <a-button v-if="!preview" type="primary" data-testid="ai-model-plan-preview" :loading="busy" :disabled="!allowed" @click="perform('preview')">{{ tr("预览外发","Preview") }}</a-button>
      <a-button v-else-if="!result" type="primary" data-testid="ai-model-plan-generate" :loading="busy" @click="perform('generate')">{{ tr("确认生成","Generate") }}</a-button>
      <a-button v-else type="primary" data-testid="ai-model-plan-adopt" :loading="busy" :disabled="!computedDraft?.approved" @click="perform('adopt')">{{ tr("应用到草稿","Apply to draft") }}</a-button>
    </template>
  </a-modal>
</template>
<style scoped>
.plan-body { max-height: 58vh; overflow-y: auto; padding-inline-end: .5rem; overflow-wrap: anywhere; }
.options { max-height: 32vh; overflow-y: auto; }
.options label, .plan-body li, .schedule { display: block; padding: .45rem; border-bottom: 1px solid var(--border-color, #8883); }
.plan-body ol { padding-left: 0; }
.plan-body small { opacity: .82; }
.plan-body .evidence { display: block; font-size: .93em; margin-top: .2rem; }
.plan-body textarea, .plan-body input[type=number] { color: inherit; background: transparent; border: 1px solid var(--border-color, #8887); padding: .32rem; border-radius: .3rem; }
.plan-body input[type=number] { width: 5rem; }
.plan-body textarea { display: block; width: 100%; margin-block: .5rem; }
.fields { display: flex; gap: .7rem; flex-wrap: wrap; padding-block: .3rem; }
.plan-body h4 { margin-block: .7rem; }
.plan-body [role=alert] { color: var(--color-error, #ce3c2d); }
</style>

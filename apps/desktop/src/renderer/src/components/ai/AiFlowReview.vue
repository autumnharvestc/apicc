<script setup lang="ts">
import { computed, nextTick, ref, useId } from "vue";
import { VueFlow } from "@vue-flow/core";
import { WarningOutlined, ArrowLeftOutlined, FileTextOutlined, BranchesOutlined } from "@ant-design/icons-vue";
import type { Workflow } from "@apitern/core";
import { layoutSteps } from "../../wf/steps.js";
import { nodeTitle, type CheckedStep } from "../../ai/planWorkflow.js";

const props = defineProps<{ items: CheckedStep[]; flow: Workflow; en: boolean; omit: boolean }>();
const emit = defineEmits<{ omit: [omit: boolean]; edit: [] }>();
const tr = (zh: string, en: string) => props.en ? en : zh;
const original = ref(false);
const previewId = "ai-plan-" + useId();
const layout = computed(() => props.flow.nodes.some(n => !n.position) ? layoutSteps(props.flow) : props.flow);
const nodes = computed(() => layout.value.nodes.map((node,i) => ({ id: node.id, position: node.position ?? { x: 0, y: i*120 },
  label: node.label || tr("节点 ", "Step ") + (i+1) })));
const edges = computed(() => props.flow.edges.map(e => ({ id: e.id, source: e.from, target: e.to,
  label: e.port === "true" ? tr("是","Yes") : e.port === "false" ? tr("否","No") : undefined })));
const unlisted = computed(() => props.flow.nodes.length - props.items.filter(item => item.retained).length);
const firstIssue = computed(() => props.items.findIndex(item => item.issue));
const index = ref(firstIssue.value >= 0 ? firstIssue.value : Math.max(0, props.items.findIndex(item => item.step.when !== "always")));
const current = computed(() => props.items[index.value]);
const target = computed(() => current.value?.fact?.inputs[0]);
const cleanup = computed(() => props.items.find(item => !item.retained && item.step.cleanup));
const selected = computed(() => current.value?.options.findIndex(o => o.ref === current.value?.step.source && o.name === current.value.step.output) ?? -1);
const route = ref<HTMLElement>();
const sources = ref<HTMLSelectElement>();
const title = (item: CheckedStep) => nodeTitle(item, props.items);
const sourceName = (id: string) => {
  const source = props.items.find(item => item.step.target === id);
  return source ? title(source) : id;
};
function problem(item: CheckedStep) {
  if (item.fact?.blockedInput === "body") return tr("此步骤需要正文变量，请回画布手动配置。","This step needs body variables. Configure it on the canvas.");
  if (item.fact?.blockedInput === "sensitive") return tr("涉及非公开变量，请手动核对。","Review the private input manually.");
  if (item.fact?.blockedInput === "multiple" || (item.fact?.inputs.length ?? 0)>1) return tr("此步有多个变量，请在原编辑器分别核对。","Review multiple inputs in the original editor.");
  if (item.issue === "cleanup") return tr("清理只能放在最后一步。","Only the final step can be cleanup.");
  if (item.issue === "existing") return tr("已有节点不唯一或被改写。请检查原图，修订要求后再生成。","The existing step is ambiguous or changed. Inspect the original flow and revise.");
  if (item.issue === "uncertain") return tr("模型无法证明该依赖，请修订要求。","The dependency is unverified. Revise the request.");
  if (item.issue === "reference") return tr("目标重复或超出选择范围。","The target is duplicated or outside your selection.");
  return item.options.length ? tr("请核对来源、目标和条件。","Review the source, input and condition.")
    : tr("找不到每条路径均可用的上游提取，请核对已有用例和变量。","No upstream extraction is available on every path. Check cases and variables.");
}
function select(i: number) {
  index.value = i;
  void nextTick(() => route.value?.querySelector<HTMLElement>('[data-step="'+i+'"]')?.scrollIntoView?.({ block: "nearest" }));
}
function remap(value: string) {
  const item = current.value, choice = item?.options[Number(value)];
  if (!choice || !item || !target.value) return;
  const step = item.step, changed = step.source !== choice.ref || step.output !== choice.name;
  if (changed) {
    step.when = choice.required ? "always" : "exists";
    step.equals = "";
  }
  step.source = choice.ref;
  step.output = choice.name;
  step.input = target.value;
  // A manually validated mapping supersedes an unproven model binding only
  // where a proven input, output and reaching producer are all available.
  if (item.issue === "missing") step.certainty = "supported";
  emit("edit");
}
function escape() {
  if (!original.value) return false;
  original.value = false;
  return true;
}
function showIssue() {
  original.value = false;
  if (firstIssue.value >= 0) select(firstIssue.value);
}
defineExpose({ escape, showIssue });
</script>
<template>
  <div class="ai-flow" data-testid="ai-flow-review">
    <div class="diagram">
      <div class="legend">
        <span>{{ tr('保留','Retained') }}</span><span>{{ tr('新增','New') }}</span>
        <button v-if="flow.nodes.length" class="text-link" type="button" data-testid="ai-original-flow" @click="original=!original">
          <ArrowLeftOutlined v-if="original"/> {{ original ? tr('返回建议','Back to proposal') : tr('查看原图','Original graph') }}
        </button>
      </div>
      <VueFlow v-if="original" :id="previewId" :nodes="nodes" :edges="edges" :nodes-draggable="false" :nodes-connectable="false"
        :edges-updatable="false" :elements-selectable="false" :delete-key-code="null" fit-view-on-init />
      <div v-show="!original" class="steps" ref="route">
        <button v-if="unlisted>0" type="button" class="text-link orig" @click="original=true">
          {{ tr('保留原图中的其他节点','Other retained nodes') }} · {{ unlisted }}
        </button>
        <div v-for="(item,i) in items" :key="i" class="step" :class="{ omitted: omit && item.step.cleanup }">
          <div v-if="i || unlisted>0" class="join">
            <span v-if="item.step.input">{{ item.step.output || tr('未绑定','Unbound') }}</span>
          </div>
          <template v-if="item.step.when!=='always'">
            <div class="condition"><BranchesOutlined/> {{ item.step.output }} {{ item.step.when==='equals' ? '= '+item.step.equals : tr('存在？','exists?') }}</div>
            <div class="guard"><span>{{ tr('是','Yes') }}</span><span>{{ tr('否','No') }}</span></div>
          </template>
          <div class="node-branch" :class="{ conditional: item.step.when!=='always' }">
          <button type="button" :data-step="i" :aria-pressed="index===i" :class="{ issue: item.issue }" @click="select(i)">
            <div><b>{{ title(item) }}</b>
              <small v-if="item.issue" class="attention">{{ tr('需核对','Check') }}</small>
              <small v-else-if="item.retained">{{ tr('已有节点','Existing') }}</small>
              <small v-else-if="item.step.cleanup && omit">{{ tr('已排除','Excluded') }}</small>
              <small v-else-if="item.step.when!=='always'" class="conditional">{{ tr('条件执行','Conditional') }}</small>
              <small v-else class="added">{{ tr('新增','New') }}</small>
            </div>
            <span>{{ item.fact?.method }} {{ item.choice?.review?.path }}</span>
          </button>
          <span v-if="item.step.when!=='always'" class="skip-path">{{ tr('跳过此步','Skip this step') }}</span>
          </div>
        </div>
      </div>
    </div>
    <div class="node-info" v-if="current">
      <div class="plan-row"><h4>{{ tr('节点详情','Step details') }}</h4><small>{{ tr('第 ','Step ') }}{{ index+1 }}{{ en?'':' 步' }}</small></div>
      <h3>{{ title(current) }}</h3>
      <p>{{ current.fact?.method }} {{ current.choice?.review?.path }}</p>
      <div v-if="current.retained" class="plan-callout">{{ tr('复用画布上的节点，不重复添加。','Uses the existing node without adding another request.') }}</div>
      <template v-else-if="target || current.step.source">
        <h4>{{ tr('变量传递','Bindings') }}</h4>
        <dl>
          <dt>{{ tr('来源','Source') }}</dt><dd>
            <select ref="sources" data-testid="ai-flow-source" :aria-label="tr('选择上游输出','Choose source')" :value="selected"
              :disabled="!current.options.length" @change="remap(($event.target as HTMLSelectElement).value)">
              <option :value="-1" disabled>{{ tr('选择上游输出','Choose source') }}</option>
              <option v-for="(option,i) in current.options" :key="i" :value="i">
                {{ sourceName(option.ref) }} · {{ option.name }} {{ option.required ? '' : tr('（可选）','(optional)') }}
              </option>
            </select>
          </dd>
          <dt>{{ tr('目标','Target') }}</dt><dd>{{ current.fact?.inputKind==='query' ? tr('查询参数','Query') : tr('路径参数','Path') }} {{ target }}</dd>
          <dt>{{ tr('传值方式','Binding') }}</dt>
          <dd>{{ selected < 0 ? tr('待补充','Missing') : current.step.output===target ? tr('引用运行变量','Run variable') : current.step.output+' → '+target }}</dd>
        </dl>
        <template v-if="selected>=0">
          <h4>{{ tr('条件分支','Condition') }}</h4>
          <select :value="current.step.when" :aria-label="tr('条件','Condition')" data-testid="ai-flow-condition" @change="
            current.step.when=($event.target as HTMLSelectElement).value as 'always' | 'exists' | 'equals'; current.step.equals=''; emit('edit')">
            <option value="always" :disabled="!current.options[selected]?.required">{{ tr('始终执行','Always') }}</option>
            <option value="exists">{{ current.step.output }} {{ tr('存在时执行','exists') }}</option>
            <option value="equals">{{ current.step.output }} {{ tr('等于指定值时执行','equals') }}</option>
          </select>
          <input v-if="current.step.when==='equals'" v-model="current.step.equals" maxlength="128" :aria-label="tr('比较值','Expected value')" @input="emit('edit')"/>
          <p v-if="current.step.when!=='always'">{{ tr('否则跳至','Otherwise') }} {{ items[index+1] && !(omit && items[index+1]?.step.cleanup) ? title(items[index+1]!) : tr('结束','End') }}</p>
        </template>
      </template>
      <template v-if="current.fact?.outputs.length">
        <h4>{{ tr('响应提取','Response extractions') }}</h4>
        <p v-for="field in current.fact.outputs" :key="field.name">
          {{ current.choice?.review?.fields[field.name] ? current.choice.review.fields[field.name]+' → ' : '' }}{{ field.name }}
          <small>{{ field.required ? tr('必需','Required') : tr('可选','Optional') }}</small>
        </p>
      </template>
      <div class="plan-callout"><FileTextOutlined/> {{ current.step.reason }}</div>
      <div v-if="current.issue" class="plan-callout error" role="alert">
        <WarningOutlined/> {{ problem(current) }}
        <button v-if="current.options.length" type="button" class="text-link" @click="sources?.focus()">{{ tr('检查映射','Review mapping') }}</button>
      </div>
      <template v-if="cleanup">
        <div class="plan-callout warn"><WarningOutlined/> {{ tr('清理仅在正常路径执行。失败或取消后可能残留测试数据。','Cleanup runs on the normal path only. A failed or cancelled run can leave test data.') }}</div>
        <label><input type="checkbox" data-testid="ai-flow-cleanup" :checked="!omit" @change="emit('omit', !($event.target as HTMLInputElement).checked)" />
          {{ tr('加入末尾清理步骤','Include final cleanup') }} · {{ cleanup.fact?.method }} {{ cleanup.choice?.review?.path || title(cleanup) }}</label>
      </template>
    </div>
  </div>
</template>
<style scoped>
.ai-flow{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(300px,1fr);height:100%;min-height:0;overflow:hidden}
.diagram{display:flex;flex-direction:column;min-width:0;min-height:0;overflow:hidden;background:radial-gradient(var(--border) .8px,transparent 1px) 0 0 / 16px 16px,var(--panel)}
.legend{display:flex;align-items:center;justify-content:center;gap:20px;font-size:12px;padding:12px 6px;color:var(--text-secondary)}
.legend span:before{content:"";display:inline-block;margin-right:5px;border:1px solid var(--border-strong);width:7px;height:7px;background:var(--raised)}
.legend span+span:before{border-color:var(--pass);background:var(--pass-weak)}
.steps{overflow:auto;min-height:0;flex:1;padding:0 16px 20px}
.step{display:flex;flex-direction:column;align-items:center;position:relative}
.step.omitted{opacity:.58}
.step button,.orig{width:min(300px,92%);border:1px solid var(--border-strong);border-radius:8px;background:var(--raised);box-shadow:var(--shadow-sm);cursor:pointer;color:var(--text);padding:10px 14px;text-align:left;font:inherit}
.orig{display:block;margin:auto}
.step button div{display:flex;gap:6px;align-items:center;justify-content:space-between;margin-bottom:4px}
.step button span{font-size:12px;color:var(--text-secondary)}
.step button[aria-pressed=true]{border-color:var(--accent);box-shadow:0 0 0 2px var(--accent-border)}
.step button.issue{border-color:var(--warn)}
.step small{white-space:nowrap;background:var(--subtle);padding:1px 6px;border-radius:4px}
.step .added{background:var(--pass-weak);color:var(--pass)}
.step .attention{background:var(--warn-weak);color:var(--warn)}
.step small.conditional,.condition{background:var(--accent-weak);color:var(--accent)}
.condition{border:1px solid var(--accent-border);padding:7px 16px;border-radius:8px}
.node-branch{display:flex;width:100%;justify-content:center;position:relative}
.node-branch.conditional{max-width:480px;gap:12px;align-items:center;justify-content:space-between;margin-bottom:17px}
.node-branch.conditional button{width:65%}
.node-branch.conditional:before,.node-branch.conditional:after{content:"";position:absolute;z-index:0;left:33%;right:15%;height:14px;border:1px solid var(--text-muted);border-radius:6px;pointer-events:none}
.node-branch.conditional:before{top:-14px;border-bottom:none;border-bottom-left-radius:0;border-bottom-right-radius:0}
.node-branch.conditional:after{bottom:-17px;height:17px;border-top:none;border-top-left-radius:0;border-top-right-radius:0}
.skip-path{width:30%;border:1px dashed var(--border-strong);background:var(--raised);color:var(--text-muted);border-radius:6px;padding:8px 5px;text-align:center;align-self:stretch;display:grid;place-content:center}
.join{height:31px;width:1px;background:var(--text-muted);display:flex;align-items:center;position:relative}
.join:after{content:"";position:absolute;bottom:2px;left:-3px;width:6px;height:6px;border-bottom:1px solid var(--text-muted);border-right:1px solid var(--text-muted);transform:rotate(45deg)}
.join span{font-size:11px;color:var(--text-muted);padding-inline-start:8px;white-space:nowrap}
.guard{position:relative;display:flex;justify-content:space-between;width:min(480px,100%);font-size:11px;color:var(--text-muted);padding-block:2px 14px}
.guard:before{content:"";position:absolute;left:50%;top:0;bottom:14px;border-inline-start:1px solid var(--text-muted)}
.guard span{text-align:center;width:65%}.guard span+span{width:30%}
.node-info{border-inline-start:1px solid var(--border);padding:16px 20px;overflow:auto;min-height:0;display:flex;flex-direction:column;gap:12px;align-items:stretch}
.node-info h3,.node-info p,.node-info dl,.node-info dd{margin:0}
.node-info h3{font-size:17px;margin-bottom:-8px}
.node-info h4:not(:first-child){padding-top:12px;border-top:1px solid var(--border)}
.node-info dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px 20px;align-items:center}
.node-info dt{color:var(--text-secondary)}
.node-info label{display:flex;align-items:center;gap:6px}
.node-info select{width:100%}
@media(max-width:740px){.ai-flow{display:block;overflow:auto}.steps{max-height:45vh}.node-info{border:none;border-top:1px solid var(--border)}}
</style>

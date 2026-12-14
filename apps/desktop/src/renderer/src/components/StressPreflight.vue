<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { StressPreflightResult } from "../../../shared/types.js";

const props = defineProps<{
  result: StressPreflightResult | null;
  workflows?: Array<{ id: string; name: string }>;
  checking: boolean;
  disabled: boolean;
  trial: boolean;
  phased?: boolean;
  pending?: boolean;
  checkOnly?: boolean;
  trialDrainOverride?: boolean;
}>();
defineEmits<{ check: []; trialRun: [] }>();
const { locale } = useI18n();
const trialHint = computed(() => props.phased ? (zh.value
  ? "按阶段试跑完整链路。每个场景 1 个虚拟用户，创建和修改各执行一次，删除处理本次可用的 Key。"
  : "Trial all phases with one VU per scenario. Run each create and update once, then delete available keys if configured.") : zh.value
  ? "试跑按 1 VU、每个所选场景 1 次迭代执行，含准备和清理，可能发送多个请求。"
  : "A trial runs one iteration per selected scenario with one VU, including setup and cleanup. It may send multiple requests.");
const zh = computed(() => locale.value.startsWith("zh"));
const reasons = {
  "key-extract": ["请为创建用例配置同名响应提取", "Configure a response extractor with this name on the create case"],
  "key-reference": ["请在路径、查询参数或请求体中引用该变量，主机地址须固定", "Reference this variable in the path, query or body. Keep it out of the origin."],
  "key-dataset": ["工作流会逐行发送请求，请改用未绑定数据集的用例", "The workflow executes every data row. Select a case without a data source."],
  "key-workflow": ["须用单请求 V2 工作流，创建输出来自响应提取，修改或删除将输入赋给同名变量。关闭重试和异常恢复。", "Use a single-request V2 workflow. Export the extracted value or assign the input to a variable of the same name. Disable retries and recovery."],
  environment: ["环境不存在或不可用", "Environment missing or unavailable"],
  target: ["找不到适用于当前环境的唯一用例，请检查接口和用例", "Check the API and case. No unique case matches this environment."],
  draft: ["请先启用工作流", "Enable the workflow first"],
  empty: ["工作流没有节点", "Workflow has no nodes"],
  workflow: ["工作流不可用，请检查引用、节点和子流程", "Check workflow references, nodes and subflows"],
  inputs: ["请检查工作流必填输入和准备、清理映射", "Check required workflow inputs and lifecycle mappings"],
  dataset: ["数据集不存在或有重复引用", "Dataset missing or ambiguous"],
  allocation: ["请为每个直接压测的用例绑定非空数据源，并与工作流节点分开使用。多机需为每台代理预留至少一行项目数据。", "Bind a nonempty source to every direct case, separate from workflow nodes. Multi-agent runs need at least one project dataset row per agent."],
  protocol: ["主流程、子流程和准备清理流程仅支持 HTTP 请求", "Only HTTP requests are supported, including subflows and lifecycle steps"],
  address: ["请检查接口或环境中的 HTTP(S) 地址", "Check the HTTP(S) address in the API or environment"],
  denied: ["项目策略禁止访问该目标", "Project policy blocks this target"],
  concurrency: ["请求并发上限超过项目限制", "Request concurrency exceeds the project limit"],
  rate: ["请求速率上限超过项目限制", "Request rate exceeds the project limit"],
  invalid: ["请检查项目定义、计划和安全策略", "Check project definitions, plan and safety policy"],
};
function workflowName(id: string) { return props.workflows?.find(item => item.id === id)?.name ?? id; }
</script>

<template>
  <div class="preflight">
    <template v-if="!pending">
      <button type="button" data-testid="stress-preflight" :disabled="checking || disabled" @click="$emit('check')">
        {{ checking ? (zh ? '预检中…' : 'Checking…') : (zh ? '无网络预检' : 'Offline check') }}
      </button>
      <button v-if="!checkOnly" type="button" data-testid="stress-trial" :title="trialHint" :aria-description="trialHint" :disabled="checking || disabled" @click="$emit('trialRun')">{{ zh ? '试跑' : 'Trial' }}</button>
    </template>
    <span v-if="pending" class="hint">{{ trialHint }}</span>
    <span v-if="trialDrainOverride && pending" class="hint">{{ zh ? "单次试跑允许 30 秒排空，正式计划仍为 0 秒。" : "A trial allows 30 s to drain. The saved plan keeps 0 s." }}</span>
    <div v-if="result && !pending" class="result" data-testid="stress-preflight-result" role="status">
      <strong v-if="trial">{{ zh ? '试跑 · ' : 'Trial · ' }}</strong>
      <template v-if="result.ok">
        <strong>{{ zh ? '静态检查通过' : 'Static check passed' }}</strong>
        <template v-if="!checkOnly">
        · {{ zh ? '上限' : 'Limit' }} {{ result.maxVus }} VU · {{ zh ? '请求并发上限' : 'Request concurrency limit' }} {{ result.maxRequestConcurrency }}
        · {{ result.maxRps === null ? (zh ? '未设置请求速率上限' : 'No request rate limit') : (zh ? '上限 ' + result.maxRps + ' 请求/秒' : 'Limit ' + result.maxRps + ' requests/s') }}
        </template>
        <div v-if="result.origins.length && !checkOnly">{{ zh ? '静态目标' : 'Static targets' }} · {{ result.origins.join(' · ') || (zh ? '未解析到固定地址' : 'No fixed address resolved') }}</div>
        <span v-if="result.dynamic && !checkOnly">{{ zh ? '模板地址待实际请求时确认。' : 'Template addresses require runtime verification. ' }}</span>

      </template>
      <strong v-else class="failure">
        {{ zh ? '预检未通过' : 'Check failed' }} ·
        <template v-if="result.scenario">{{ result.scenario }} · {{ result.variable }} · </template>
        <template v-if="result.workflowId">{{ workflowName(result.workflowId) }} · </template>
        <template v-if="result.nodeId">{{ zh ? '节点' : 'Node' }} {{ result.nodeId }} · </template>
        {{ reasons[result.reason][zh ? 0 : 1] }}
      </strong>
    </div>
  </div>
</template>

<style scoped>
.preflight { display:contents; font-size:12px; line-height:1.5; }
.hint { flex:1 1 210px;color:var(--text-muted); }
.result { order:2; flex-basis:100%; overflow-wrap:anywhere; background:var(--subtle); padding:8px 10px; border-radius:6px; }
.failure { color:var(--fail); }
button { color:inherit;background:var(--bg);border:1px solid var(--border);border-radius:6px;min-height:28px;padding:3px 10px;cursor:pointer; }
button:hover:not(:disabled) { border-color:var(--accent);color:var(--accent); }
button:disabled { opacity:.5;cursor:not-allowed; }
</style>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { Modal as AModal } from "ant-design-vue";
import type { OnlineExecutionStore } from "../../stores/onlineExecution.js";
import { onlineExecutionLocationIssue } from "../../onlineExecutionLocation.js";

const props = defineProps<{ execution: OnlineExecutionStore; open: boolean }>();
const emit = defineEmits<{ close: [] }>();
const { t, te } = useI18n();
const agent = computed(() => {
  const location = props.execution.location;
  return location.kind === "agent" ? props.execution.agents?.agents.find(item => item.id === location.agentId) : undefined;
});
const issue = computed(() => onlineExecutionLocationIssue(props.execution));
const timeout = computed(() => agent.value?.policy.scriptTimeoutMs ?? props.execution.agents?.policy.scriptTimeoutMs);
const approvalUrl = computed(() => {
  const context = props.execution.context;
  if (!props.execution.agents?.canManageScripts || !context) return null;
  const endpoint = context.serverId.replace(/\/api\/v1$/, "");
  const query = new URLSearchParams({ projectId: context.scope.projectId, section: "execution" });
  if (agent.value) query.set("agentId", agent.value.id);
  return `${endpoint}/workspaces/${encodeURIComponent(context.scope.workspaceId)}/org?${query}`;
});
const toneOf = (value: string | undefined) => {
  if (!value) return "";
  if (["connected","available","applied","passed","released","archived"].includes(value)) return "pass";
  if (["disconnected","revoked","rejected","failed"].includes(value)) return "fail";
  if (["stale","not-accepting","runtime-missing","restart-required","pending","uncertain","timed-out","interrupted","aborted","cancelled"].includes(value)) return "warn";
  if (["running","preparing","queued","started"].includes(value)) return "accent";
  return "";
};
const pillToneClass = (value: string | undefined) => { const tone = toneOf(value); return tone ? "pill-" + tone : ""; };
function status(value: string) { const key = `onlineExecution.states.${value}`; return te(key) ? t(key) : value; }
</script>
<template>
  <a-modal :open="open" :title="t('projectWorkbench.executionDetails')" :footer="null" @cancel="emit('close')">
    <section class="execution-details" data-testid="project-execution-details">
      <p v-if="issue" class="details-issue" role="status">{{ te(issue) ? t(issue) : issue.split('.').at(-1) }}</p>
      <section class="details-block">
        <h4 class="section-title">{{ t('onlineExecution.connection') }}</h4>
        <dl class="details-facts">
          <div><dt>{{ t('onlineExecution.connection') }}</dt><dd><span class="pill" :class="pillToneClass(execution.connection)">{{ status(execution.connection) }}</span></dd></div>
          <div><dt>{{ t('onlineExecution.scriptTimeout') }}</dt><dd class="num">{{ timeout === undefined ? t('onlineExecution.notCollected') : timeout + ' ms' }}</dd></div>
          <div><dt>{{ t('onlineExecution.runtime') }}</dt><dd>{{ agent?.runtime ? 'Node ' + agent.runtime.nodeVersion + ' / V8 ' + agent.runtime.v8Version : execution.location.kind === 'local' ? t('onlineExecution.runtimeCheckedAtStart') : t('onlineExecution.notCollected') }}</dd></div>
          <div v-if="agent"><dt>{{ t('onlineExecution.configuration') }}</dt><dd>{{ status(agent.configuration.status) }} · {{ agent.configuration.appliedConfigVersion }} / {{ agent.configuration.configVersion }}</dd></div>
        </dl>
      </section>
      <section v-if="agent" class="details-block">
        <h4 class="section-title">{{ t('onlineExecution.scripts') }}</h4>
        <p v-if="!agent.scriptsAllowed || agent.scriptGrant.version === '0'" class="details-warning">{{ t('projectWorkbench.noScriptApproval') }}</p>
        <p v-if="agent.scriptGrant.scope === 'project'" class="details-warning">{{ t('onlineExecution.projectTrustRisk') }}</p>
        <details class="details-disclosure" data-testid="agent-script-approval">
          <summary>{{ t('onlineExecution.scripts') }}</summary>
          <p>{{ t('onlineExecution.scriptRisk') }}</p>
          <a v-if="approvalUrl" :href="approvalUrl" target="_blank" rel="noopener noreferrer">{{ t('onlineExecution.approvalEntry') }}</a>
          <p v-else>{{ t('onlineExecution.askAdmin') }}</p>
        </details>
      </section>
      <section v-if="execution.location.kind === 'local' && execution.localPlugins" class="details-block">
        <h4 class="section-title">{{ t('onlineExecution.pluginLoaded') }}</h4>
        <ul class="details-plugins">
          <li v-for="plugin in execution.localPlugins.plugins" :key="plugin.key">
            <span class="plugin-name">{{ plugin.name }}</span>
            <span class="muted num">{{ plugin.version ?? '—' }}</span>
            <span class="pill" :class="plugin.kind === 'loaded' ? 'pill-pass' : 'pill-warn'">{{ plugin.kind === 'loaded' ? t('onlineExecution.pluginLoaded') : plugin.error ?? status(plugin.kind) }}</span>
          </li>
        </ul>
      </section>
    </section>
  </a-modal>
</template>
<style scoped src="../../styles/online-controls.css"></style>
<style scoped>
.execution-details{max-height:65vh;overflow:auto;overflow-wrap:anywhere;color:var(--text)}
.execution-details h4{margin:0 0 8px;font-size:var(--font-size-xs);font-weight:600;letter-spacing:.02em;color:var(--text-muted)}
.details-block{margin-top:14px;padding-top:12px;border-top:1px solid var(--divider)}
.details-block:first-of-type{margin-top:0;padding-top:0;border-top:0}
.details-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:8px;margin:0}
.details-facts>div{min-width:0;background:var(--subtle);border:1px solid var(--border);border-radius:var(--radius-md);padding:8px 10px}
.details-facts dt{color:var(--text-muted);font-size:var(--font-size-xs)}
.details-facts dd{margin:4px 0 0;font-weight:500;overflow-wrap:anywhere}
.details-issue{margin:0 0 12px;padding:8px 11px;border:1px solid var(--info-border);border-left:3px solid var(--info);border-radius:var(--radius-sm);background:var(--info-weak);color:var(--info);font-size:var(--font-size-sm)}
.details-warning{margin:0 0 8px;padding:8px 11px;border:1px solid var(--warn-border);border-left:3px solid var(--warn);border-radius:var(--radius-sm);background:var(--warn-weak);color:var(--warn);font-size:var(--font-size-sm)}
.details-disclosure{margin:8px 0 0;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--subtle);padding:8px 10px}
.details-disclosure>summary{cursor:pointer;color:var(--text-muted);font-size:var(--font-size-sm);font-weight:600}
.details-disclosure>summary:hover{color:var(--text)}
.details-disclosure p{margin:6px 0;font-size:var(--font-size-sm);color:var(--text-secondary)}
.details-disclosure a{color:var(--accent);font-size:var(--font-size-sm)}
.details-plugins{list-style:none;margin:0;padding:0;border:1px solid var(--border);border-radius:var(--radius-md);overflow:hidden}
.details-plugins li{display:flex;align-items:center;gap:8px;padding:5px 10px;border-bottom:1px solid var(--divider);font-size:var(--font-size-sm)}
.details-plugins li:last-child{border-bottom:0}
.plugin-name{font-weight:600}
</style>

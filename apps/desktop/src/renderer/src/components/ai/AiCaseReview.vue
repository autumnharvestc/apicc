<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { EditOutlined, WarningOutlined } from '@ant-design/icons-vue';
import type { AiStore } from '../../stores/ai.js';
import type { AiSuggestedCase } from '@apitern/core';
import { scriptKey } from '../../ai/adoption.js';
import type { CaseIssue } from '../../ai/caseReview.js';
import { caseBindings, caseDisplayParameters, privateCaseKeys } from '../../ai/caseParameters.js';
import AiSuggestionEvidence from './AiSuggestionEvidence.vue';
import AiAssertionDetails from './AiAssertionDetails.vue';
import AiCaseImpact from './AiCaseImpact.vue';
import AiContractChoices from './AiContractChoices.vue';
import AiCaseRequestSummary from './AiCaseRequestSummary.vue';

const props = defineProps<{ai: AiStore; checking: boolean}>();
const {t,locale} = useI18n();
const tr = (zh:string,en:string) => locale.value.startsWith('en') ? en : zh;
const editing=ref(false), focus=ref("");
const rows = computed(()=>props.ai.suggestions ?? []);
const selected=computed(()=>rows.value.filter(c=>props.ai.selectedIds.includes(c.id)));
const excludedByPermission = computed(() => !props.ai.scriptsAllowed &&
  selected.value.some(c => c.preOperations.length || c.postOperations.length));
focus.value = (selected.value[0] ?? rows.value.find(c=>props.ai.caseOverlap?.[c.id]==="rule") ?? rows.value[0])?.id ?? "";
const row = computed(()=>rows.value.find(c=>c.id===focus.value) ?? rows.value[0]);
const issue = computed(()=>row.value && props.ai.caseIssues?.[row.value.id]);
const edited = computed(()=>row.value && props.ai.caseEdits?.[row.value.id]);
const explanation=computed(()=>props.ai.businessResult?.purpose==='case-suggestion'
  ? props.ai.businessResult.explanations?.find(e=>e.caseId===row.value?.id) : undefined);
const outcomes = computed(() => Object.fromEntries(rows.value.map(item => {
  const rules = props.ai.selectedDraft(item).assertions.filter(a => a.op === "eq" && a.match !== "all");
  const status = rules.find(a => a.target === "status")?.expected;
  const code = rules.find(a => a.target === "bodyJson" && /(?:^|\.)code$/.test(a.path ?? ""))?.expected;
  return [item.id, [status && /^[1-5]\d\d$/.test(status) && "HTTP " + status, code].filter(Boolean).join(" · ")];
})));
const pendingDuplicates=computed(()=>rows.value.filter(c=>props.ai.caseOverlap?.[c.id]==="duplicate"));
const override = computed(() => row.value && props.ai.selectedDraft(row.value).requestOverride);
const saved = computed(() => props.ai.reviewRequest?.saved ?? props.ai.reviewApi?.contract.request ?? props.ai.reviewRequest?.current);
const request = computed(() => override.value ?? saved.value);
const bindings = computed(() => caseBindings(request.value));
const privateKeys = computed(() => privateCaseKeys(row.value?.parameters ?? {}, bindings.value));
const displayParameters = computed(() => caseDisplayParameters(row.value?.parameters ?? {}, request.value));
const encodedPath = computed(() => bindings.value.some(binding =>
  (binding.group === "path" || binding.group === "pathParams") &&
  binding.keys.some(key => /[/?#\\%]/.test(row.value?.parameters[key] ?? ""))));
function note(r: AiSuggestedCase) {
  if (props.ai.caseIssues?.[r.id]) return tr('请修正','Invalid');
  const kind=props.ai.caseOverlap?.[r.id];
  if(kind==='duplicate') return tr('已有相同用例','Duplicate');
  if(kind==='rule') return tr('与契约候选重叠','Rule overlap');
  if(kind==='existing')return tr('相同输入','Shared input');
  if(r.preOperations.length || r.postOperations.length)return tr('含可选脚本','Optional scripts');
  return Object.keys(r.parameters).length ? tr('待核对数据','Verify data') : tr('新增','New');
}
function issueText(issue: CaseIssue) {
  const messages = {
    name: tr("请输入 1 至 256 字的用例名称", "Enter a case name with 1–256 characters"),
    parameter: tr("参数值无效，请核对格式、类型和范围", "Check parameter format, type and bounds"),
    status: tr("HTTP 状态码应为 100 至 599 的整数", "Expected an HTTP status between 100 and 599"),
    expected: tr("请核对期望值的格式", "Check the expected value"),
    type: tr("期望值与类型或约束不符", "Expected value violates its type or constraints"),
    duplicate: tr("同一用例中存在重复断言", "Duplicate assertion in the case"),
    conflict: tr("同一用例中的断言相互冲突", "Conflicting assertions in the case"),
    structure: tr("请核对用例和断言的格式", "Check case and assertion format"),
    override: tr("请重新选择可用的契约请求", "Select an available contract request"),
  };
  return [issue.field && issue.field !== "status" ? issue.field : "", messages[issue.kind]].filter(Boolean).join(" · ");
}
const parameterSources = computed(() => {
  const labels = new Map<string, string[]>();
  const names = { path:tr("路径","Path"), pathParams:tr("路径","Path"), query:tr("查询","Query"),
    headers:tr("请求头","Header"), cookies:"Cookie", urlencoded:tr("表单","Form"), multipart:tr("多部分","Multipart"),
    json:"JSON", graphql:tr("GraphQL 变量","GraphQL variables") };
  for (const {group,name,keys} of bindings.value) for (const key of keys) {
    const next = names[group] + (name && name !== key ? " · " + name : "");
    const uses = labels.get(key) ?? [];
    if (!uses.includes(next)) uses.push(next);
    labels.set(key,uses);
  }
  return labels;
});
function reviewScript(event: Event, key: string) {
  if ((event.target as HTMLDetailsElement).open && !props.ai.reviewedScripts.includes(key)) props.ai.reviewedScripts.push(key);
}
const scripts=(c: AiSuggestedCase)=> [
  {key:'preOperations',label:'ai.preOperations',items:c.preOperations},
  {key:'postOperations',label:'ai.postOperations',items:c.postOperations}
] as const;
</script>
<template>
  <div v-if="row" v-show="!checking" class="ar-split">
    <aside class="ar-list">
      <div class="ar-title"><strong>{{tr("建议用例","Suggested cases")}}</strong><small>{{rows.length}}</small></div>
      <div v-for="item in rows" :key="item.id" class="ar-option" :class="{focus:row.id===item.id}" data-testid="ai-suggest-item">
        <input type="checkbox" :checked="ai.selectedIds.includes(item.id)" :disabled="ai.caseOverlap?.[item.id]==='duplicate' && !ai.selectedIds.includes(item.id)"
          data-testid="ai-suggest-check" :aria-label="t('ai.selectCandidate')+': '+item.name" @change="ai.toggleSelect(item.id)" />
        <button type="button" :aria-pressed="row.id===item.id" @click="focus=item.id;editing=false">
          <strong data-testid="ai-suggest-name">{{item.name}}</strong>
          <span v-if="outcomes[item.id]" class="ar-outcome">{{outcomes[item.id]}}</span>
          <span data-testid="ai-suggest-scope" :title="item.scope">{{t('ai.colScope')}}: {{ item.scope==='base' ? t('testWorkbench.baseCase') : item.scope }}</span>
          <span class="ai-suggest-meta">{{t("ai.preOperations")}} {{item.preOperations.length}} · <span data-testid="ai-suggest-assertions">{{ t("ai.colAssertions") }} {{ item.assertions.length }}</span> ·
            <span data-testid="ai-suggest-postoperations">{{ t("ai.colPostOperations") }} {{ item.postOperations.length }}</span></span>
          <small class="ai-capsule" :class="ai.caseIssues?.[item.id] || ai.caseOverlap?.[item.id] || Object.keys(item.parameters).length ? 'is-warn' : 'is-accent'">{{note(item)}}</small>
          <small v-if="ai.caseEdits?.[item.id]">{{tr("已修改","Edited")}}</small>
        </button>
      </div>
      <div v-if="pendingDuplicates.length" class="ai-note is-info">
        {{tr('已有相同用例','Duplicate cases')}} · {{pendingDuplicates.length}}
      </div>
    </aside>
    <article :key="row.id" class="ar-detail case-detail" @input="ai.userEdited=true">
      <div class="ar-title case-title"><strong class="ar-main-title">{{row.name}}</strong>
        <button class="ai-btn-ghost" type="button" data-testid="ai-edit-case" @click="editing=!editing"><EditOutlined/> {{editing ? tr('完成','Done') : tr('编辑','Edit')}}</button>
      </div>
      <p v-if="issue" class="ai-note is-warn" data-testid="ai-case-invalid" role="alert">
        <WarningOutlined /> {{issueText(issue)}}</p>
      <p v-else-if="ai.caseOverlap?.[row.id] || Object.keys(row.parameters).length" class="ai-note is-warn">
        <WarningOutlined /> {{note(row)}} · {{tr('请核对前置条件和实际可用数据','Verify preconditions and data availability')}}</p>
      <AiContractChoices v-if="ai.contractOptions?.length" :ai="ai" :row="row" :hidden-keys="editing ? undefined : privateKeys" />
      <label v-else-if="editing">{{tr('用例名称','Case name')}} <input v-model="row.name" required maxlength="256" :data-testid="'ai-case-name-'+row.id"/></label>
      <div class="ar-title"><strong>{{tr("本用例请求","Case request")}}</strong>
        <small v-if="request">{{"method" in request ? request.method : request.protocol}} {{request.path?.split("?")[0]}}</small>
      </div>
      <AiCaseRequestSummary :ai="ai" :override="override" :parameters="displayParameters" />
      <small v-if="encodedPath">{{tr("路径值含特殊字符，发送时将按路径段编码。","Special characters in path values will be percent-encoded.")}}</small>
      <details v-if="Object.keys(row.parameters).length" :open="editing || undefined">
      <summary>{{ t('ai.parameters') }} · {{Object.keys(row.parameters).length}}</summary>
      <table class="ar-table">
        <thead><tr><th>{{ t('ai.parameters') }}</th><th>{{tr('变量来源','Variable source')}}</th><th>{{tr('用例取值','Case value')}}</th></tr></thead>
        <tbody><tr v-for="(value,key) in row.parameters" :key="key">
          <td>{{key}}</td><td>{{parameterSources.get(key)?.join(" / ") ?? tr('变量','Variable')}}</td>
          <td><input v-if="editing && !ai.contractOptions?.length" v-model="row.parameters[key]" :aria-label="key" maxlength="2048" autocomplete="off"/><template v-else>{{displayParameters[key]}}</template></td>
        </tr></tbody>
      </table>
      </details>
      <strong>{{ t('ai.colAssertions') }} · {{row.assertions.length}}</strong>
      <table v-if="row.assertions.length" class="ar-table">
        <thead><tr><th>{{t('ai.target')}}</th><th>{{t('ai.operator')}}</th><th>{{t('ai.expected')}}</th></tr></thead>
        <tbody><tr v-for="rule in row.assertions" :key="rule.id">
          <td>{{rule.path || rule.headerName || rule.cookieName || t('testPresentation.targets.'+rule.target,rule.target)}}</td>
          <td>{{t('testAssertionOperators.'+rule.op,rule.op)}}</td>
          <td><input v-if="editing && rule.expected!==undefined" v-model="rule.expected" :aria-label="t('ai.expected')"
            :data-testid="'ai-case-expected-'+rule.target"/><template v-else>{{rule.expected ?? '—'}}</template></td>
        </tr></tbody>
      </table>
      <details v-if="row.assertions.length"><summary>{{t('ai.conditions')}}</summary>
        <AiAssertionDetails v-for="assertion in row.assertions" :key="assertion.id" :assertion="assertion"/>
      </details>
      <div v-if="edited || explanation" class="ai-note is-info">
        <strong v-if="edited">{{tr("用户修改 · 请复核新值","Edited by user · Review the new values")}}</strong>
        <component v-if="explanation" :is="edited ? 'details' : 'div'" :data-testid="edited ? 'ai-case-original' : undefined">
          <summary v-if="edited">{{tr("原始理由与依据，仅供参考","Original rationale and evidence for reference")}}</summary>
          {{t('ai.reason')}} · {{explanation.reason}}
          <AiSuggestionEvidence :ids="explanation.evidenceIds" :facts="ai.lastPreview?.evidence"/>
        </component>
      </div>
      <p v-if="row.preOperations.length || row.postOperations.length" class="ai-note is-warn">{{t(ai.scriptsAllowed?'aiReview.scriptRisk':'aiReview.noScripts')}}</p>
      <template v-for="group in scripts(row)" :key="group.key">
        <details v-for="(operation,index) in group.items" :key="operation.id" class="ai-operation"
          @toggle="row && row[group.key][index]===operation && reviewScript($event,scriptKey(row,group.key,index))">
          <summary>{{t(group.label)}} · {{t('ai.script')}} {{index+1}}</summary>
          <pre class="ai-script-source">{{operation.content}}</pre>
          <label v-if="ai.scriptsAllowed && ai.reviewedScripts.includes(scriptKey(row,group.key,index))">
            <input type="checkbox" :data-testid="'ai-include-'+operation.id" v-model="ai.includedScripts" :value="scriptKey(row,group.key,index)" />
            {{t('aiReview.include')}}
          </label>
        </details>
      </template>
      <AiCaseImpact :parameters="row.parameters" :original="row" />
    </article>
  </div>
  <section v-if="checking" class="ar-check">
    <h3>{{tr("核对变更","Review changes")}} · {{tr("单接口用例","API cases")}} / {{ai.reviewApi?.contract.metadata.name}}</h3>
    <p>{{ t('aiReview.draft') }}</p>
    <p v-if="excludedByPermission" class="ai-note is-warn" role="status" data-testid="ai-case-script-unavailable">
      {{ t("aiReview.noScripts") }}
    </p>
    <article v-for="c in selected" :key="c.id">
      <template v-for="draft in [ai.selectedDraft(c)]" :key="draft.id">
        <strong>{{tr('新增','Add')}} · {{draft.name}} · {{draft.scope==='base'?t('testWorkbench.baseCase'):draft.scope}}</strong>
        <span v-if="ai.caseEdits?.[c.id]"> · {{tr("用户修改","Edited by user")}}</span>
        <p v-if="ai.caseIssues?.[c.id]" class="ai-note is-warn">{{issueText(ai.caseIssues[c.id]!)}}</p>
        <p v-else-if="ai.caseOverlap[c.id]" class="ai-note is-warn">{{note(c)}}</p>
        <p v-if="draft.requestOverride">{{tr('采用契约请求覆盖','Apply contract override')}} · {{ai.contractOptions[ai.ruleSelections[c.id]!.index]?.label}}</p>
        <p v-if="draft.requestOverride && ai.ruleSelections[c.id]?.disableAuth" class="ai-note is-warn">
          {{tr("移除鉴权并关闭继承","Remove authentication and disable inheritance")}}
        </p>
        <p v-for="(value,key) in caseDisplayParameters(draft.parameters,draft.requestOverride ?? saved)" :key="key">{{key}} = {{value}}</p>
        <p v-if="!draft.assertions.length">{{tr("不新增断言","No new assertions")}}</p>
        <AiAssertionDetails v-for="rule in draft.assertions" :key="rule.id" :assertion="rule" />
        <p v-if="draft.preOperations.length+draft.postOperations.length" class="ai-note is-warn">{{tr('已选择脚本','Selected scripts')}} · {{draft.preOperations.length+draft.postOperations.length}}</p>
        <AiCaseImpact :parameters="draft.parameters" :original="c" :adopted="draft" />
      </template>
    </article>
  </section>
</template>
<style scoped>
.case-title{display:grid;grid-template-columns:minmax(0,1fr) max-content;align-items:start}
.case-detail{gap:12px}
.case-detail .ar-table th,.case-detail .ar-table td,.case-detail :deep(.inherited .ar-table td){padding:8px 12px}
.case-detail .ai-note.is-warn,.ar-check .ai-note.is-warn{color:var(--warn);border-color:var(--warn-border);background:var(--warn-weak)}
.case-detail details>summary + *{margin-top:8px}
.ar-outcome{font-weight:500}
.ar-list .ar-option button{box-shadow:none}
.ar-list .ar-option strong{max-width:100%;overflow-wrap:anywhere}
.ar-list .ar-option.focus strong{color:var(--accent)}
</style>

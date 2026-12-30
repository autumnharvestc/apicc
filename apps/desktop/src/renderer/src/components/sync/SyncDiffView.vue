<script setup lang="ts">
import { computed, reactive } from 'vue';
import { useI18n } from 'vue-i18n';
import { CheckCircleOutlined, EditOutlined, ExclamationCircleOutlined, InboxOutlined, MinusCircleOutlined, PlusCircleOutlined, WarningOutlined } from '@ant-design/icons-vue';
import { presentSyncCandidate, type SyncCandidateView, type SyncFixedDetail, type SyncFixedDetailRequest, type SyncDecisions } from '@apitern/core/sync/shared';
import { apiRoute, changeLabel, typedTargets, matchesChange, readableReason, shortIdentity } from './presentation.js';
import { schemaDiagnosticText } from '../../schemaDiagnostic.js';
const props = defineProps<{ view: SyncCandidateView; readOnly?: boolean; conflictsOnly?: boolean; moduleName?: string; decisions: SyncDecisions['entries']; search?: string; details?: Record<string, SyncFixedDetail>; detailChangeId?: string; detailBusy?: string[]; detailErrors?: Record<string, string> }>();
const emit = defineEmits<{ decide: [entry: SyncDecisions['entries'][number]]; reader: [changeId: string]; detail: [changeId: string, side: SyncFixedDetailRequest['side']] }>();
const { t, te, locale } = useI18n();
const testFieldNames: Record<string, [string, string]> = {
  body: ["正文", "Body"], pathParams: ["路径", "Path"], query: ["查询", "Query"],
  headers: ["请求头", "Header"], cookies: ["Cookie", "Cookie"],
  minimum: ["下界", "Lower bound"], maximum: ["上界", "Upper bound"], multipleOf: ["倍数", "Multiple"],
  exclusiveMinimum: ["开区间下界", "Exclusive minimum"], exclusiveMaximum: ["开区间上界", "Exclusive maximum"],
  minLength: ["最短字符数", "Minimum length"], maxLength: ["最长字符数", "Maximum length"], pattern: ["正则模式", "Pattern"],
  minItems: ["最少元素数", "Minimum items"], maxItems: ["最多元素数", "Maximum items"], uniqueItems: ["元素唯一性", "Unique items"],
  required: ["必填", "Required"], nullable: ["允许空值", "Nullable"], enum: ["枚举", "Enum"], type: ["类型", "Type"],
  kind: ["结构", "Schema kind"], variants: ["候选结构", "Variants"], unsupported: ["不支持的约束", "Unsupported constraint"],
  additionalProperties: ["允许额外属性", "Allow additional properties"],
};
function testFieldLabel(field: string, keys: string[]) {
  const label = (key: string) => testFieldNames[key]?.[locale.value === "en" ? 1 : 0] ?? key;
  const path = field.replace(/^(?:body|pathParams|query|headers|cookies)(?=\.|\[|$)/, label);
  return path + " · " + keys.map(label).join(locale.value === "en" ? ", " : "、");
}
const testState = (state: string) => {
  const labels: Record<string, [string,string]> = {
    lower: ["下界", "Lower bound"], upper: ["上界","Upper bound"], above: ["紧邻上界外","Just above the upper bound"],
    below: ["紧邻下界外","Just below the lower bound"], optional: ["可省略","Optional"], removed: ["声明缺失","Removed"],
    valid: ["合法","Valid"], invalid: ["违反约束","Invalid"], missing: ["缺少必填项","Missing required value"],
    assertion: ["复核响应断言","Review assertion"], review: ["请人工核对","Manual review"],
  };
  return labels[state]?.[locale.value === "en" ? 1 : 0] ?? state;
};
type Change = SyncCandidateView['candidate']['changes'][number];
const presentation = computed(() => presentSyncCandidate(props.view, locale.value === 'en' ? 'en' : 'zh-CN'));
const matches = computed(() => props.view.candidate.changes.map((change, index) => ({ change, display: changeLabel(change, presentation.value.changes[index]!, locale.value) })).filter(row => matchesChange(row.change, row.display, props.search)
  && (!props.conflictsOnly || conflictsFor(row.change.changeId).length)));
const groups = computed(() => {
  const result = new Map<string, { label: string; rows: typeof matches.value }>();
  for (const row of matches.value) {
    const { change, display } = row;
    const key = change.path.replace(/\/design\.md$/, '/api.yaml');
    if (!result.has(key)) result.set(key, { label: apiRoute(change) || display.name, rows: [] });
    result.get(key)!.rows.push(row);
    if (apiRoute(change)) result.get(key)!.label = apiRoute(change);
  }
  return result;
});
const filters = reactive<Record<string, string>>({});
const existing = (id: string) => {
  const decision = props.decisions.find(d => d.changeId === id);
  return decision?.decision === 'map-existing' ? decision.existingEntityId : '';
};
function targets(change: Change) {
  const term = filters[change.changeId]?.trim().toLowerCase();
  return typedTargets(props.view.candidate, change).filter(row => !term || row.label.toLowerCase().includes(term) || row.id === existing(change.changeId));
}
const sides = ['baseline', 'current', 'source'] as const;
const sideLabel = (side: typeof sides[number]) => t(side === 'baseline' ? 'sync.baseline' : side === 'current' ? 'sync.current' : 'sync.upstream');
const absent = (change: Change, side: typeof sides[number]) => change.summaries[side].kind === 'absent';
const operationTone = (operation: string) => operation === 'add' ? 'is-pass' : operation === 'remove' ? 'is-fail' : 'is-warn';
const diagnostics = computed(() => presentation.value.diagnostics.map((diagnostic, index) => {
  const issue = props.view.candidate.diagnostics[index];
  const reason = issue && schemaDiagnosticText(issue, locale.value);
  return {
    ...diagnostic,
    message: reason ? `${reason} (${diagnostic.code})` : diagnostic.message,
    tone: issue?.severity === 'error' ? 'is-fail' : issue?.severity === 'warning' ? 'is-warn' : 'is-info',
  };
}));
const statusTone = computed(() => !props.view.applicable ? 'is-warn' : props.view.candidate.diagnostics.some(d => d.severity === 'error') ? 'is-fail' : 'is-info');
const conflictsFor = (changeId: string) => props.view.candidate.conflicts.filter(c => c.changeId === changeId);
// The decision selector already states this instruction in the active language.
const genericDecisionMessage = 'Current and source values require an explicit decision.';
const detailKey = (changeId: string, side: string) => `${props.view.candidate.id}:${changeId}:${side}`;
const detailFor = (changeId: string, side: string) => props.details?.[detailKey(changeId, side)];

const selected = (id: string) => props.decisions.find(d => d.changeId === id)?.decision ?? '';
const decisionLabel = (id: string) => selected(id) === 'take-source' ? t('sync.takeSource') : selected(id) === 'keep-current' ? t('sync.keepCurrent') : selected(id) === 'map-existing' ? t('sync.mapExisting') : '';
function decide(id: string, decision: string, target = '') { if (props.readOnly) return; if (decision === 'map-existing') emit('decide', { changeId: id, decision, existingEntityId: target }); else if (decision === 'take-source' || decision === 'keep-current') emit('decide', { changeId: id, decision }); }
const conflictLabel = (reason: string) => t('sync.' + ({ 'both-modified': 'bothModified', 'source-deleted-local-modified': 'sourceDeleted', 'identity-ambiguous': 'ambiguous', 'protected-reference': 'protected', 'unsupported-source': 'unsupported' }[reason] ?? 'conflicts'));
</script>
<template>
  <section data-testid="sync-candidate" aria-live="polite" class="sync-candidate">
    <div class="sync-candidate-head">
      <h3>{{ presentation.title }}</h3>
      <p data-testid="sync-candidate-status" class="sync-pill" :class="statusTone">{{ presentation.status }}</p>
    </div>
    <dl class="sync-summary"><div v-for="item in presentation.summary" :key="item.label"><dt>{{ item.label }}</dt><dd>{{ item.value }}</dd></div></dl>
    <p class="sync-note">{{ t('sync.fixedSummary') }}</p>
    <section v-if="view.candidate.testImpacts?.length" class="sync-test-impacts">
      <h4>{{ locale === "en" ? "Test impact if all source changes are applied" : "采用全部来源变更后的测试影响" }}</h4>
      <p class="sync-note">{{ locale === "en" ? "Keep existing tests by default. Select one value per generated case to update it. New cases have no scripts or assertions." : "默认保留原用例。每个生成用例只能选择一个更新值。另建的边界用例不继承脚本与断言。" }}</p>
      <ul>
        <li v-for="(row,index) in view.candidate.testImpacts" :key="index">
          <strong>{{ row.apiName }} / {{ row.name }}</strong> ·
          <span :title="row.field + ' · ' + row.keys.join(', ')">{{ testFieldLabel(row.field, row.keys) }}</span>
          <span class="sync-pill">{{ testState(row.current) }} → {{ testState(row.next) }}</span>
          <span v-if="row.boundary">{{ row.boundary.previous }} → {{ row.boundary.limit }} · {{ locale === "en" ? "Adjacent invalid value" : "相邻越界值" }} {{ row.boundary.adjacent }}</span>
          <label v-if="row.changeId">
            <input type="checkbox" data-testid="sync-suggest-case" :checked="selected(row.changeId) === 'take-source'"
              :disabled="readOnly || !view.applicable" @change="decide(row.changeId, ($event.target as HTMLInputElement).checked ? 'take-source' : 'keep-current')" />
            {{ row.replace ? (locale === "en" ? "Update generated case to" : "更新生成用例，取值") : (locale === "en" ? "Add a case with" : "新增用例，取值") }} {{ row.suggestion }}
          </label>
        </li>
      </ul>
    </section>
    <ul v-if="diagnostics.length" aria-label="diagnostics" class="sync-diagnostics">
      <li v-for="diagnostic in diagnostics" :key="diagnostic.code + diagnostic.path">
        <span class="sync-pill" :class="diagnostic.tone">{{ diagnostic.severity }}</span>
        <span class="sync-diagnostic-message">{{ diagnostic.message }}</span>
        <span class="sync-mono sync-diagnostic-path">{{ diagnostic.path }}</span>
      </li>
    </ul>
    <div v-if="view.candidate.changes.length && !matches.length" class="sync-empty">
      <InboxOutlined class="sync-empty-icon" />
      <p data-testid="sync-change-empty" role="status">{{ t('sync.noMatchingChanges') }}</p>
    </div>
    <details open v-for="[key, group] in groups" :key="key" class="sync-change-group" data-testid="sync-change-group">
      <summary>{{ moduleName }} · {{ group.label }} · {{ group.rows.length }} {{ locale === 'en' ? 'changes' : '项变更' }}</summary>
    <article v-for="{ change, display } in group.rows" :key="change.changeId" class="sync-change">
      <div class="sync-change-head">
        <h4>{{ display.name }}</h4>
        <span class="sync-pill" :class="operationTone(change.operation)">
          <PlusCircleOutlined v-if="change.operation === 'add'" /><MinusCircleOutlined v-else-if="change.operation === 'remove'" /><EditOutlined v-else />
          {{ display.operation }}
        </span>
        <span class="sync-chip">{{ display.layer }}</span>
        <span class="sync-chip sync-mono">{{ display.field }}</span>
        <span class="sync-decision" :class="selected(change.changeId) ? 'is-decided' : 'is-pending'">
          <CheckCircleOutlined v-if="selected(change.changeId)" /><ExclamationCircleOutlined v-else />
          {{ selected(change.changeId) ? decisionLabel(change.changeId) : t('sync.choose') }}
        </span>
      </div>
      <ul v-if="conflictsFor(change.changeId).length" class="sync-conflicts">
        <li v-for="conflict in conflictsFor(change.changeId)" :key="conflict.reasonCode">
          <WarningOutlined /> <strong>{{ conflictLabel(conflict.reasonCode) }}</strong>
          <span v-if="conflict.message && conflict.message !== genericDecisionMessage" class="sync-conflict-message">{{ conflict.message }}</span>
        </li>
      </ul>
      <table class="sync-three-way">
        <thead><tr><th v-for="side in sides" :key="side" scope="col">{{ sideLabel(side) }}</th></tr></thead>
        <tbody><tr>
          <td v-for="side in sides" :key="side" :class="{ 'is-absent': absent(change, side), 'is-source': side === 'source', 'is-added': side === 'source' && change.operation === 'add', 'is-removed': side === 'source' && change.operation === 'remove' }">
            <span v-if="absent(change, side)" class="sync-side-mark" :title="t('sync.fixedAssetAbsent')"><MinusCircleOutlined /></span>
            <span v-else-if="side === 'source' && change.operation === 'add'" class="sync-side-mark"><PlusCircleOutlined /></span>
            <span v-else-if="side === 'source'" class="sync-side-mark"><EditOutlined /></span>
            <span class="sync-side-value">{{ display[side] }}</span>
          </td>
        </tr></tbody>
      </table>
      <div class="sync-decision-row">
        <label class="sync-field">{{ t('sync.decision') }}
          <select :disabled="readOnly" :value="selected(change.changeId)" :data-change="change.changeId" @change="decide(change.changeId, ($event.target as HTMLSelectElement).value)"><option value="" disabled>{{ t('sync.choose') }}</option><option value="take-source">{{ t('sync.takeSource') }}</option><option value="keep-current">{{ t('sync.keepCurrent') }}</option><option v-if="typedTargets(view.candidate, change).length" value="map-existing">{{ t('sync.mapExisting') }}</option></select>
        </label>
        <template v-if="selected(change.changeId) === 'map-existing'">
          <label class="sync-field">{{ locale === 'en' ? 'Find a target' : '检索映射目标' }}
            <input :disabled="readOnly" v-model="filters[change.changeId]" data-testid="sync-target-search" />
          </label>
          <label class="sync-field">{{ t('sync.mapExisting') }}
            <select :disabled="readOnly" data-testid="sync-target" :value="existing(change.changeId)" @change="decide(change.changeId, 'map-existing', ($event.target as HTMLSelectElement).value)">
              <option value="" disabled>{{ t('sync.choose') }}</option>
              <option v-for="target in targets(change)" :key="target.id" :value="target.id">{{ target.label }}</option>
            </select>
          </label>
        </template>
      </div>
      <details :data-fixed-detail="change.changeId" :open="detailChangeId === change.changeId" class="sync-fixed-documents" @toggle="($event.target as HTMLDetailsElement).open && emit('reader', change.changeId)"><summary>{{ t('sync.fixedDocuments') }}</summary>
        <p class="sync-note">{{ t('sync.fixedDocumentNote') }} <span class="sync-mono">{{ change.path }} · {{ change.fieldPath || '/' }}</span></p>
        <section v-for="side in sides" :key="side"><h5>{{ sideLabel(side) }}</h5>
          <button type="button" :data-detail-side="side" :disabled="!!detailBusy?.length" @click="emit('detail', change.changeId, side)">{{ t('sync.loadFixedDocument') }}</button>
          <p v-if="detailErrors?.[detailKey(change.changeId, side)]" role="alert">{{ readableReason(detailErrors[detailKey(change.changeId, side)]!, t, te, locale) }}</p>
          <template v-if="detailFor(change.changeId, side)"><p v-if="detailFor(change.changeId, side)!.kind === 'absent'">{{ t('sync.fixedAssetAbsent') }}</p><template v-else-if="detailFor(change.changeId, side)!.kind === 'document'">
            <p class="sync-mono">{{ (detailFor(change.changeId, side) as Extract<SyncFixedDetail, { kind: 'document' }>).contentType }} · {{ (detailFor(change.changeId, side) as Extract<SyncFixedDetail, { kind: 'document' }>).bytes.toLocaleString() }} {{ t('sync.bytes') }}</p>
            <pre class="sync-fixed-document" :data-fixed-side="side">{{ (detailFor(change.changeId, side) as Extract<SyncFixedDetail, { kind: 'document' }>).text }}</pre>
            <details><summary>{{ t('sync.advanced') }}</summary><span class="sync-mono sync-break">{{ (detailFor(change.changeId, side) as Extract<SyncFixedDetail, { kind: 'document' }>).sha256 }}</span></details>
          </template></template>
        </section>
      </details>
      <details class="sync-advanced"><summary>{{ t('sync.advanced') }}</summary><dl class="sync-key-values"><dt>{{ t('sync.change') }}</dt><dd class="sync-mono">{{ change.changeId }}</dd><dt>{{ t('sync.filePath') }}</dt><dd class="sync-mono">{{ change.externalKey }} · {{ change.path }} {{ change.fieldPath }}</dd><dt>{{ t('sync.existingId') }}</dt><dd class="sync-mono">{{ change.entityId }}</dd></dl></details>
    </article>
    </details>
    <section v-if="presentation.references.length" class="sync-references"><h4>{{ t('sync.dependencies') }}</h4><ul><li v-for="reference in presentation.references" :key="reference.ownerId + reference.path"><span class="sync-pill is-warn">{{ reference.reason }}</span> <span class="sync-mono">{{ shortIdentity(reference.ownerId) }} → {{ shortIdentity(reference.targetId) }}</span> · <span class="sync-mono">{{ reference.path }}</span><details class="sync-advanced"><summary>{{ t('sync.advanced') }}</summary><span class="sync-mono sync-break">{{ reference.ownerId }} → {{ reference.targetId }}</span></details></li></ul></section>
    <details class="sync-advanced"><summary>{{ t('sync.advanced') }} · <span class="sync-mono">{{ shortIdentity(view.candidate.candidateDigest) }}</span></summary>
      <dl class="sync-key-values"><dt>{{ t('sync.candidateId') }}</dt><dd class="sync-mono">{{ view.candidate.id }}</dd><dt>{{ t('sync.digest') }}</dt><dd class="sync-mono sync-break">{{ view.candidate.candidateDigest }}</dd><dt>{{ t('sync.definition') }}</dt><dd class="sync-mono sync-break">{{ view.candidate.stamp.definitionRevision }}</dd><dt>{{ t('sync.coreIdentity') }}</dt><dd class="sync-mono sync-break">{{ view.candidate.stamp.coreBuildId }}</dd><dt>{{ t('sync.rawDigest') }}</dt><dd class="sync-mono sync-break">{{ view.candidate.upstream.rawSha256 }}</dd><template v-if="view.candidate.upstream.kind === 'git'"><dt>{{ t('sync.commitOid') }}</dt><dd class="sync-mono sync-break">{{ view.candidate.upstream.commitOid }}</dd><dt>{{ t('sync.blobOid') }}</dt><dd class="sync-mono sync-break">{{ view.candidate.upstream.blobOid }}</dd></template></dl>
    </details>
    <p v-if="view.candidate.upstream.kind === 'git'" class="sync-note sync-mono">{{ t('sync.commitOid') }}: {{ shortIdentity(view.candidate.upstream.commitOid) }} · {{ t('sync.blobOid') }}: {{ shortIdentity(view.candidate.upstream.blobOid) }}</p>
  </section>
</template>

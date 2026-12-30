import type { presentSyncCandidate, SyncCandidate, SyncPolicyValues } from '@apitern/core/sync/shared';
type Change = SyncCandidate['changes'][number];
export function apiRoute(change: Change) {
  const key = change.externalKey;
  const match = /^\/apis\/([^/]+)\/([^/]+)/.exec(key);
  if (match) return match[1]!.toUpperCase() + ' ' + match[2]!.replace(/~1/g, '/').replace(/~0/g, '~');
  const legacy = /^(?:api\/)?([a-z]+)[: ](\/.*?)(?:\/response\/.*)?$/i.exec(key);
  return legacy ? legacy[1]!.toUpperCase() + ' ' + legacy[2] : '';
}
export function changeLabel(change: Change, display: ReturnType<typeof presentSyncCandidate>['changes'][number], locale: string) {
  const labels: Record<Change['entityKind'], [string, string]> = {
    module: ['模块', 'Module'], folder: ['目录', 'Folder'], api: ['接口', 'API'], model: ['模型', 'Model'],
    component: ['组件', 'Component'], response: ['响应', 'Response'], parameter: ['参数', 'Parameter'],
    example: ['示例', 'Example'], case: ['用例', 'Case'], 'schema-property': ['属性', 'Property'],
  };
  const title = labels[change.entityKind][locale === 'en' ? 1 : 0];
  const identifier = change.label === change.externalKey || change.label === change.entityId;
  const last = identifier ? change.externalKey.split('/').at(-1)?.replace(/~1/g, '/').replace(/~0/g, '~') : '';
  const name = identifier
    ? [title, last && last !== change.entityId ? last : ''].filter(Boolean).join(' ')
    : display.name;
  const field = display.field.startsWith('/') ? title : display.field;
  return { ...display, name, field };
}
export function typedTargets(candidate: SyncCandidate, change: Change) {
  if (change.operation !== 'add' || !['api','model','component','response','parameter','example'].includes(change.entityKind)) return [];
  const component = change.entityKind === 'component' ? change.path.split('/')[1] : undefined;
  return candidate.mappingTargets?.filter(row => row.kind === change.entityKind && row.componentKind === component) ?? [];
}
export function safeToAccept(candidate: SyncCandidate, change: Change) {
  if (change.operation === 'remove' || /\/(?:name|method|path|operationId|protocol)(?:\/|$)/.test(change.fieldPath)) return false;
  if (change.operation === 'add' && change.summaries.current.kind !== 'absent') return false;
  if (candidate.referenceImpacts.some(row => row.changeId === change.changeId) ||
    candidate.conflicts.some(row => row.changeId === change.changeId) ||
    candidate.diagnostics.some(row => row.severity === 'error' || /identity|ambiguous|mapping/i.test(row.code))) return false;
  return true;
}
export function matchesChange(change: SyncCandidate['changes'][number], display: ReturnType<typeof presentSyncCandidate>['changes'][number], search = '') {
  return [display.name, display.field, display.baseline, display.current, display.source, apiRoute(change), change.externalKey, change.path]
    .join(' ').toLowerCase().includes(search.trim().toLowerCase());
}
export const policyFields: { key: keyof SyncPolicyValues; min: number; max: number; unit: 'milliseconds' | 'bytes' | 'days' | 'count' | 'perSource' | 'layers' }[] = [
  { key: 'connectTimeoutMs', min: 1000, max: 60000, unit: 'milliseconds' }, { key: 'urlDeadlineMs', min: 5000, max: 600000, unit: 'milliseconds' }, { key: 'gitDeadlineMs', min: 10000, max: 1800000, unit: 'milliseconds' }, { key: 'maxAttempts', min: 1, max: 3, unit: 'count' },
  { key: 'maxSourceBytes', min: 65536, max: 16 * 1048576, unit: 'bytes' }, { key: 'maxCompareInputBytes', min: 1048576, max: 64 * 1048576, unit: 'bytes' }, { key: 'maxCompareOutputBytes', min: 262144, max: 32 * 1048576, unit: 'bytes' },
  { key: 'maxNormalizeDepth', min: 16, max: 256, unit: 'layers' }, { key: 'maxNormalizeNodes', min: 1000, max: 1000000, unit: 'count' }, { key: 'gitDiskThresholdBytes', min: 32 * 1048576, max: 2147483648, unit: 'bytes' },
  { key: 'projectConcurrency', min: 1, max: 4, unit: 'count' }, { key: 'hostConcurrency', min: 1, max: 16, unit: 'count' }, { key: 'candidateTtlMs', min: 300000, max: 604800000, unit: 'milliseconds' }, { key: 'historyRetentionDays', min: 1, max: 365, unit: 'days' }, { key: 'historyMaxEntries', min: 1, max: 1000, unit: 'perSource' },
];
export const utcTime = (value: number | string | null | undefined) => value == null ? null : Number.isFinite(new Date(value).getTime()) ? new Date(value).toISOString().replace('T', ' ').replace('Z', ' UTC') : String(value);
export const shortIdentity = (value: string) => value.length > 16 ? value.slice(0, 12) + '…' : value;
export function syncActor(actor: {id:string;name:string}, locale: string) {
  return actor.id === 'local' && actor.name === 'Local user' ? locale === 'en' ? 'Local user' : '本机' : actor.name;
}
export function readableReason(code: string, t: (key: string) => string, te: (key: string) => boolean, locale: string) { const english = locale === 'en';
  const reasons: Record<string, [string, string]> = {
    'authorization-expired': ['授权已过期。更新到期时间后重新授权。', 'Authorization expired. Update the expiration and authorize again.'],
    version_conflict: ['项目已更新，请重新检查当前修订。', 'Project changed. Recheck the current revision.'],
    SYNC_PROTECTED_REFERENCE: ['变更会破坏项目中的引用。请先核对工作流、测试套件、压测计划、Mock 与契约依赖。', 'This change would break project references. Review workflows, test suites, stress plans, mocks and contract dependencies first.'],
    'authorization-changed': ['授权已变化。请确认仍有检查和维护权限后重新授权。', 'Authorization changed. Verify check and management permissions before authorizing again.'],
    SYNC_SCHEDULE_GENERATION_CHANGED: ['计划授权已更新，请刷新后重新核对。', 'Schedule authorization changed. Refresh and review it again.'],
    SYNC_SOURCE_PAUSED: ['来源已暂停，请先恢复。', 'Source is paused. Resume it first.'],
    SYNC_SOURCE_REVISION_CHANGED: ['来源已更新，请刷新后重新核对。', 'Source changed. Refresh and review again.'],
    SYNC_ROLLBACK_STAMP_MISMATCH: ['项目、来源或授权已变化。请重新预览回滚并核对当前修订。','The project, source or authorization changed. Open a new rollback preview to verify the current revision.'],
    SYNC_ROLLBACK_PREVIEW_CHANGED: ['回滚范围已改变，请重新核对。', 'Rollback scope changed. Review it again.'],
  };
  if (reasons[code]) return reasons[code][english ? 1 : 0];
  if (!/^[A-Za-z0-9_-]{1,96}$/.test(code)) return t('sync.unknownReason');
  const key = 'sync.reasons.' + code; return te(key) ? t(key) : `${t('sync.unknownReason')} (${code.slice(0, 96)})`; }

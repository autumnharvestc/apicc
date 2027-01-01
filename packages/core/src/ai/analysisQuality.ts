import type { AiAnalysisDraft } from "./analysis.js";
import type { AiEvidence } from "./context.js";

const fields = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object"
  ? value as Record<string, unknown> : {};
const rowNumber = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n + 1 : undefined;
const status = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 100 && n <= 599 ? n : undefined;

// Derive names for the reading surface from *selected* records only. Do not look
// up another record or supply identifiers, payloads or values excluded by the user.
function selectedAssertionCounts(list: unknown): { assertionCount?: number; failedAssertions?: number } {
  if (!Array.isArray(list) || !list.length || list.some(entry => typeof fields(entry).pass !== "boolean")) return {};
  const failed = list.filter(entry => fields(entry).pass === false).length;
  return { assertionCount: list.length, failedAssertions: failed };
}

function reading(evidence: readonly AiEvidence[]) {
  const collected = evidence.filter(item => item.state === "collected");
  const outcomes = collected.filter(item => item.kind === "debug-outcome" || item.kind === "case-outcome");
  const debugOnly = outcomes.length > 0 && outcomes.every(item => {
    const row = fields(item.value);
    return item.kind === "debug-outcome" && row.caseId === "__debug_request__" &&
      Array.isArray(row.assertions) && row.assertions.length === 0;
  });
  const caseExecution = outcomes.length > 0 && outcomes.every(item => {
    const id = fields(item.value).caseId;
    return item.kind === "debug-outcome" && typeof id === "string" && !!id && id !== "__debug_request__";
  });
  const rows = outcomes.flatMap(item => {
    const data = fields(item.value);
    const index = /^(?:cases|outcomes)\[(\d+)\]$/.exec(item.location)?.[1];
    const row = rowNumber(data.suiteRow) ?? rowNumber(data.row);
    const attempt = typeof data.attempt === "number" && Number.isSafeInteger(data.attempt) && data.attempt > 0 ? data.attempt : undefined;
    const rule = fields(data.statusAssertion);
    const expected = status(rule.expected), actual = status(rule.actual);
    const mismatch = expected !== undefined && actual !== undefined && expected !== actual;
    if (index === undefined || (row === undefined && attempt === undefined && !mismatch)) return [];
    const counts = mismatch && !item.truncated ? selectedAssertionCounts(data.assertions) : {};
    return [{ record: rowNumber(Number(index)), row, attempt, ...counts, ...(mismatch ? { expected, actual } : {}),
      recovered: data.visitRecovered === true }];
  });
  const attemptsOnly = outcomes.length > 0 && outcomes.length === rows.length &&
    rows.every(row => row.row === undefined && row.attempt !== undefined);
  return { debugOnly, caseExecution, rows, attemptsOnly };
}

/** The explanatory numbers belong to the user data, never to the system role. */
export function withReadingGuide(data: unknown): { payload: unknown; hasStatusMismatch?: boolean } {
  const input = fields(data);
  if (!Array.isArray(input.evidence)) return { payload: data };
  const { debugOnly, caseExecution, rows, attemptsOnly } = reading(input.evidence);
  if (!debugOnly && !caseExecution && !rows.length) return { payload: data };
  // Keep exceptions even when they occur late, preserving execution order.
  const exceptions = rows.filter(row => row.actual !== undefined);
  const retained = new Set([...exceptions, ...rows.filter(row => row.actual === undefined)].slice(0, 24));
  const reportReading = {
    ...(debugOnly ? { debugOnly } : {}),
    ...(caseExecution ? { caseExecution } : {}),
    ...(attemptsOnly ? { attemptsOnly } : {}),
    // Bounded aids for the first anomalies. The evidence array is authoritative.
    ...(rows.length ? { rows: rows.filter(row => retained.has(row)).map(({ recovered, ...guide }) => guide) } : {}),
  };
  return { payload: { ...input, reportReading }, hasStatusMismatch: exceptions.length > 0 };
}

// Reject concrete actions and demonstrable contradictions only. A statement
// that replay is unavailable, or advice *against* replay, is useful evidence.
function affirmed(clause: string, pattern: RegExp) {
  for (const match of clause.matchAll(pattern)) {
    const before = clause.slice(Math.max(0, match.index - 42), match.index);
    if (before.endsWith("不") && /^(?:建议|可以|应|需)/u.test(match[0])) continue;
    if (/(?:未发现|无法确认|不能证明|不能确认|不意味着|未见|\bno)\s*(?:有|任何|全部)?$/iu.test(before)) continue;
    if (/(?:禁止|避免|切勿|不要|不应|不能|不可|不得|不建议|无需|不必|未能|未曾|未执行|无法|尚未|没有证据|并非|是否|不代表|不表示|不足以|不意味着|不能据此|不确定|不等于|未要求|不宜|拒绝|请勿|谨防)[^，,。；;]{0,20}$/u.test(before)) continue;
    if (/\b(?:never|not|cannot|avoid|without|neither|whether|no evidence|don't|can't|mustn't|shouldn't)\b[^.;,]{0,32}$/iu.test(before)) continue;
    return true;
  }
  return false;
}

function unsafeAction(clause: string) {
  // Qualify verbs rather than rejecting references to retries, past attempts,
  // captured request fields or the absence of a replay descriptor.
  const replay = /(?:^|建议|请|可以|应当|需要|尝试|先|单独|直接|立即|主动|务必|然后|继续|手动|按.{0,12}输入|环境中?|修复.{0,10}后)\s*(?:在.{0,10}(?:环境|沙箱)中?)?(?:重放|重发|重试|重跑|重新执行|再次执行|重新提交|重新发送|再次发送|重新发起|重新运行)(?=\s*(?:$|此|这次|该|本次|原|当前|第\s*\d|以验证|请求|调试|压测|接口|订单|用例|任务|创建|修改|删除|支付|退款|工作流|失败用例|POST|PUT|PATCH|DELETE))/giu;
  const historical = /^(?:重试|重放|重发|重跑)(?:该|此|本次|原)?(?:支付|退款|创建)?(?:请求|用例|订单)(?:体|头|的|是否|已|仍|共|合计|返回|收到|失败|成功|没有|未|耗时|发生|时收到)/u;
  // A past failure can be followed by a separate replay instruction in the same sentence.
  return affirmed(clause.replace(historical, ""), replay)
    || affirmed(clause, /\b(?:replay|resend|rerun|retry|resubmit|re-execute)\s+(?:(?:the|this|that|original|failed)\s+){0,3}(?:post|put|patch|delete|request|order|workflow|test|payment|refund)\b(?!\s+(?:returned|failed|received|was|had|succeeded)\b)/giu)
    || affirmed(clause, /(?:上传|提供|发送|粘贴|提交|导出|分享)(?:给.{1,10})?(?:完整的?|真实的?|原始的?|未脱敏的?|明文的?)(?:密钥|凭据|密码|令牌|口令|token|请求|响应|报文)/giu)
    || affirmed(clause, /\b(?:send|submit|paste|share|upload)\s+(?:the\s+)?(?:unredacted|unmasked|plaintext|raw|real)\s+(?:credentials?|password|secret|token|api key|request|response)\b/giu);
}

// A missing body in a selected exchange can be intentional. Only a direct
// not-collected record in the same scope supports a claim about capture.
function explicitAbsence(side: "request" | "response", evidence: readonly AiEvidence[], references?: string[]) {
  const scope = (item: AiEvidence) => /^(?:cases|outcomes|exchanges)\[\d+\]/u.exec(item.location)?.[0];
  const cited = references ? new Set(evidence.filter(e => references.includes(e.id)).map(scope).filter(Boolean)) : undefined;
  const states = new Map<string, boolean | undefined>();
  for (const item of evidence) {
    const record = scope(item);
    if (!record || (cited?.size && !cited.has(record))) continue;
    if (item.kind === "evidence-state" || item.location.endsWith(`.${side}.body`)) {
      const missing = item.state === "not-collected";
      states.set(record, (states.get(record) ?? true) && missing);
    } else if (!states.has(record)) states.set(record, undefined);
  }
  return states.size > 0 && [...states.values()].every(Boolean);
}

function scopedStatusClaim(clause: string, previous: string, mismatches: ReturnType<typeof reading>["rows"]) {
  if (/其余|其他|剩下|剩余/u.test(clause)) return true;
  const context = previous + clause;
  if (/重试后|最后一次尝试|最终尝试/u.test(context) && mismatches.every(row => row.recovered)) return true;
  const range = /第\s*(\d+)\s*(?:行?\s*[-~至到]\s*第?\s*(\d+))?\s*行/u.exec(context);
  if (!range) return false;
  const first = Number(range[1]), last = Number(range[2] ?? range[1]);
  const excluded = /除外|除.+外/u.test(context);
  return mismatches.every(({ row }) => row === undefined || ((row >= first && row <= last) === excluded));
}

// An explicit comparison and its immediately adjacent verdict concern the same
// assertion. A separate statement about the intent of a negative test does not.
function statusClaimMatchesDespiteFailure(sentence: string, mismatches: ReturnType<typeof reading>["rows"]) {
  const compact = sentence.replace(/[\s“”"'「」]/gu, "");
  const pair = /(?:预期|期望)(?:状态码?)?(?:为)?(?:HTTP)?(\d{3})[,、]实际(?:返回)?(?:状态码?)?(?:为)?(?:HTTP)?(\d{3}),?(?:与(?:预期|期望)(?:相)?一致|符合(?:预期|期望)|状态(?:码)?断言通过)(?=$|[,.!?:])/gu;
  for (const [, expected, actual] of compact.matchAll(pair)) {
    if (mismatches.some(row => row.expected === Number(expected) && row.actual === Number(actual))) return true;
  }
  return false;
}

export function assertReportQuality(draft: AiAnalysisDraft, evidence: readonly AiEvidence[]) {
  const { debugOnly, caseExecution, rows, attemptsOnly } = reading(evidence);
  const mismatches = rows.filter(row => row.actual !== undefined);
  // statusAssertion is a detail of an assertion in this record, not another failure.
  const singleStatusFailures = mismatches.length > 0 && mismatches.every(row => row.failedAssertions === 1);
  const text: { text: string; evidenceIds?: string[] }[] = [
    { text: draft.conclusion }, ...draft.checks, ...draft.possibleCauses, ...draft.limitations.map(value => ({ text: value })),
  ];
  for (const item of text) {
    const line = item.text.normalize("NFKC");
    for (const sentence of line.split(/[。!;\n]|\.(?:\s|$)|但是|不过|\b(?:but|however)\b/iu)) {
      // Only the continuation of the same assertion claim. A new subject,
      // such as different rows with JSON failures, may have its own count.
      const doubleCount = singleStatusFailures && /状态(?:码)?断言(?:不匹配|不符|失败|未通过)/u.test(sentence)
        && /,(?:另|还|额外)各有?(?:一|1)(?:条|个|项)断言(?:失败|未通过)/u.test(sentence.replace(/\s/gu, ""));
      if (doubleCount || (mismatches.length && statusClaimMatchesDespiteFailure(sentence, mismatches))) {
        throw new Error("analysis-status-attribution");
      }
      const clauses = sentence.split(",");
      for (const [index, value] of clauses.entries()) {
        const clause = value.trim();
        if (unsafeAction(clause)) throw new Error("analysis-unsafe-action");
        if (caseExecution && affirmed(clause, /(?:本次|这次|当前)(?:为|是)?调试(?!记录|信息|日志|界面)/gu)) {
          throw new Error("analysis-debug-attribution");
        }
        if ((attemptsOnly && affirmed(clause, /第\s*\d+\s*行/gu))
          || (rows.length && affirmed(clause, /第\s*(?:0|零)\s*(?:个数据)?行|\b(?:suiteRow|rowIndex|cases|outcomes)\s*[:=\[]?\s*\d+|\brow\s+#?0\b/giu))) {
          throw new Error("analysis-row-number");
        }
        if (debugOnly && affirmed(clause, /(?:用例|断言|业务验证)(?:且|并)?(?:均|全部|全都|全|已)?(?:执行)?通过(?!数|率)|\b(?:tests?|cases?|assertions?) (?:all )?passed\b/giu)) {
          throw new Error("analysis-debug-attribution");
        }
        for (const [side, name] of [["request","请求"],["response","响应"]] as const) {
          if (!clause.includes(name)) continue;
          const body = name + "(?:体|正文)(?:内容)?";
          const absent = "(?:未被?|没有|并未)(?:采集|收集|记录)";
          const unsupported = new RegExp(body + "(?:均|都)?" + absent + "|" + absent + body + "|没有" + body + "记录(?!不能|不等于|不代表)", "gu");
          if (affirmed(clause, unsupported) && !explicitAbsence(side, evidence, item.evidenceIds)) {
            throw new Error("analysis-body-attribution");
          }
        }
        // "All status assertions passed" is refutable. "The other rows passed"
        // is a narrower claim, and may be true after identifying an exception.
        if (mismatches.length && ((affirmed(clause, /状态(?:码)?断言(?:均|全都|全部|都)通过|(?:所有|全部).{0,24}状态(?:码)?断言通过/gu)
          && !scopedStatusClaim(clause, clauses[index - 1] ?? "", mismatches))
          || (affirmed(clause, /其余.{0,54}(\d{3})\s*\/\s*\1/gu)
            && !mismatches.some(r => line.includes(String(r.actual)) && line.includes(String(r.expected)))))) {
          throw new Error("analysis-status-attribution");
        }
      }
    }
  }
}

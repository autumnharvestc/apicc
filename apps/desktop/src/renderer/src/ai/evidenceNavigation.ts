import type { AiEvidence, CaseOutcome, EvidenceIdentity } from '@apicc/core';

function canonical(value: unknown): unknown {
  return Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical((value as Record<string, unknown>)[key])])) : value;
}
/** Core's native case location only selects a prepare-authorised identity, never a renderer node index or AI path. */
export function caseEvidenceIdentity(evidence: AiEvidence, authorised: readonly AiEvidence[], actualCases: readonly CaseOutcome[]): EvidenceIdentity | undefined {
  const stem = /^cases\[\d+\](?=\.|$)/.exec(evidence.location)?.[0];
  if (!stem) return;
  const identity = authorised.find(item => item.kind === 'execution-identity' && item.state === 'collected' && item.location === `${stem}.evidence.identity`)?.value;
  if (!identity || typeof identity !== 'object') return;
  const key = JSON.stringify(canonical(identity));
  return actualCases.find(row => row.evidence?.identity && JSON.stringify(canonical(row.evidence.identity)) === key)?.evidence?.identity;
}
export function debugEvidence(evidence: AiEvidence, report: { exchanges: readonly { order: number }[]; outcomes: readonly unknown[] }) {
  if (evidence.purpose !== "report-analysis" || evidence.state !== "collected") return;
  const exchange = /^exchanges\[(\d+)\](?:\.|$)/.exec(evidence.location);
  if (exchange) {
    const selected = report.exchanges[Number(exchange[1])];
    if (!selected || evidence.kind === "debug-exchange" && evidence.value && typeof evidence.value === "object" &&
      "order" in evidence.value && evidence.value.order !== selected.order) return;
    return { panel: "exchanges" as const, order: selected.order };
  }
  const outcome = /^outcomes\[(\d+)\](?:\.|$)/.exec(evidence.location);
  if (outcome && report.outcomes[Number(outcome[1])]) return { panel: "assertions" as const, index: Number(outcome[1]) };
}

export function stressSection(evidence: AiEvidence) {
  if (evidence.state !== "collected" || evidence.purpose !== "report-analysis") return;
  switch (evidence.kind) {
    case "stress-plan": return "stress-scenario-results";
    case "stress-phases": case "stress-timeline": return "stress-trend";
    case "stress-load": return "stress-load-facts";
    case "stress-iterations": return "stress-iteration-counts";
    case "stress-requests": case "stress-http-exchanges": return "stress-request-counts";
    case "stress-verdict": case "stress-metrics": return "stress-conclusion";
  }
}

export function focusReportTarget(target: HTMLElement) {
  target.tabIndex = -1;
  target.scrollIntoView?.({ block: "center" });
  target.focus({ preventScroll: true });
}

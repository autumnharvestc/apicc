import type { AiEvidence, CaseOutcome, EvidenceIdentity } from '@apitern/core';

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

/** Only the selected program fact can authorize a native report sub-row. */
export function stressRows(evidence: AiEvidence) {
  if (!stressSection(evidence)) return [];
  const value = evidence.value as { scenarios?: unknown; buckets?: unknown } | undefined;
  const rows = evidence.kind === "stress-plan" ? value?.scenarios :
    evidence.kind === "stress-phases" ? value : evidence.kind === "stress-timeline" ? value?.buckets : undefined;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap<{ index:number; kind:"scenario"|"phase"|"bucket"; label:string; value:Record<string,unknown> }>((item: unknown,index) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string,unknown>;
    if(evidence.kind==="stress-plan"){
      if(typeof row.name!=="string" || !row.name) return [];
      return [{ index, kind:"scenario" as const, label:row.name, value:row }];
    }
    if(typeof row.startOffsetMs!=="number" || typeof row.endOffsetMs!=="number") return [];
    return [{index,kind:evidence.kind==="stress-phases"?"phase" as const:"bucket" as const,
      label:Number(row.startOffsetMs.toFixed(2))+"–"+Number(row.endOffsetMs.toFixed(2))+" ms",value:row}];
  });
}

export function focusReportTarget(target: HTMLElement|SVGElement) {
  if (target.tabIndex < 0) target.tabIndex = -1;
  target.scrollIntoView?.({ block: "center" });
  target.focus({ preventScroll: true });
}

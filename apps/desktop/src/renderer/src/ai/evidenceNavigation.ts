import type { AiEvidence, CaseOutcome, EvidenceIdentity } from '@apitern/core';

function canonical(value: unknown): unknown {
  return Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical((value as Record<string, unknown>)[key])])) : value;
}
/** Validate an index in this captured report only. Identical case definitions
 * can run several times, in different rows, branches or attempts. */
export function reportCaseIndex(evidence:AiEvidence, authorised:readonly AiEvidence[], actualCases:readonly CaseOutcome[]):number|undefined {
  if(evidence.purpose!=="report-analysis" || evidence.state!=="collected")return;
  if(!authorised.some(f=>f.id===evidence.id && f.kind===evidence.kind && f.location===evidence.location && f.state==="collected"))return;
  const stem=/^cases\[(\d+)\](?=\.|$)/.exec(evidence.location);
  if(!stem)return;
  const index=Number(stem[1]), row=actualCases[index];
  if(!row || !Number.isSafeInteger(index))return;
  const identity=authorised.find(f=>f.kind==="execution-identity" && f.location===stem[0]+".evidence.identity" && f.state==="collected");
  if(identity) {
    if(!row.evidence?.identity || JSON.stringify(canonical(row.evidence.identity))!==JSON.stringify(canonical(identity.value)))return;
  }
  const outcome=authorised.find(f=>f.kind==="case-outcome" && f.location===stem[0] && f.state==="collected")?.value;
  if(outcome && typeof outcome==="object") {
    const fields=["caseId","apiId","scope","row","suiteRow","entryId","nodeVisitId","invocationId","attempt","passed","skipped"] as const;
    const approved=outcome as Record<string,unknown>;
    if(!approved.apiId || !approved.caseId || fields.some(field=>row[field]!==approved[field]))return;
    return index;
  }
  return identity?index:undefined;
}
/** Core's native case location only selects a prepare-authorised identity, never a renderer node index or AI path. */
export function caseEvidenceIdentity(evidence: AiEvidence, authorised: readonly AiEvidence[], actualCases: readonly CaseOutcome[]): EvidenceIdentity | undefined {
  const index=reportCaseIndex(evidence,authorised,actualCases);
  if(index===undefined || !authorised.some(f=>f.kind==="execution-identity" && f.location==="cases["+index+"].evidence.identity" && f.state==="collected"))return;
  return actualCases[index]?.evidence?.identity;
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
    case "stress-completeness": return "stress-completeness";
    case "stress-case-rows": return "stress-case-counts";
    case "stress-distribution": return "stress-measured-distribution";
    case "stress-thresholds": return "stress-measured-thresholds";
    case "stress-nodes": return "stress-nodes";
    case "stress-lifecycle": return "stress-lifecycle";
    case "stress-legacy": return "stress-summary";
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
  target.dispatchEvent(new CustomEvent("apitern-report-revealed",{bubbles:true}));
}

/** Drawer focus restoration runs after the animation. Retain only the element
 * revealed by this specific click, until that one transition completes. */
export function captureReportFocus(){
  let target:HTMLElement|SVGElement|undefined;
  const lifetime=new AbortController();
  const options={capture:true,signal:lifetime.signal};
  const interrupt=()=>lifetime.abort();
  document.addEventListener('pointerdown',interrupt,options);
  document.addEventListener('keydown',interrupt,options);
  document.addEventListener('apitern-report-revealed',event=>{
    if(event.target instanceof HTMLElement || event.target instanceof SVGElement)target=event.target;
  },options);
  return (restore:boolean)=>{
    const interrupted=lifetime.signal.aborted;
    interrupt();
    if(!restore || interrupted || !target?.isConnected || !target.getClientRects().length || target.closest('[inert]'))return;
    target.classList.add('ai-report-located');
    const element=target;
    target.addEventListener('blur',()=>element.classList.remove('ai-report-located'),{once:true});
    target.focus({preventScroll:true});
  };
}

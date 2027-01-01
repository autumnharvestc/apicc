/** Failure groups must not fall behind a potentially huge timeline during the byte-budget fallback. */
export function reportPriority(kind:string, state:string, failed=false): number | undefined {
  if (state!=="collected") return 6;
  switch (kind) {
    case "logical-summary": case "request-summary": case "workflow-units": case "comparison":
    case "stress-verdict": case "stress-completeness": case "stress-requests": return 0;
    case "stress-scenario": case "stress-endpoint": return failed ? 1 : 3;
    case "stress-metrics": case "stress-distribution": case "stress-thresholds": return 2;
    case "stress-iterations": case "stress-case-rows": case "stress-http-exchanges": case "stress-load": return 3;
  }
}

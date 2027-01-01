import type { AiEvidence } from "@apitern/core";

type Translate = (key: string) => string;
const fields = new Map([
  ["scenarios","reportMetrics.scenarios"], ["endpoints","reportMetrics.endpoints"],
  ["scripts", "outboundItems.scripts"], ["dataset-rows", "outboundItems.datasetRows"],
  ["secrets-attachments-absolute-paths", "outboundItems.restricted"],
  ["requestFacts", "factKinds.requestFacts"], ["trace", "factKinds.trace"], ["completeness", "factKinds.completeness"],
]);
const reasons = new Map([
  ["default-omitted", "outboundReasons.defaultOmitted"], ["not-authorized", "outboundReasons.notAuthorized"],
  ["not-selected", "outboundReasons.notSelected"], ["truncated", "reportLimits.truncated"],
  ["collected", "evidenceStates.collected"], ["omitted", "evidenceStates.omitted"],
  ["not-collected", "evidenceStates.not-collected"], ["legacy", "evidenceStates.legacy"],
  ["legacy-not-collected", "evidenceStates.legacy"],
]);

function locationLabel(path: string, orders: Map<string, number>, t: Translate): string | undefined {
  const field = fields.get(path);
  if (field) return t("ai." + field);
  const id = /:e(\d+)$/.exec(path);
  if (id) return t("ai.evidence") + " #" + id[1];
  const row = /^(outcomes|cases|exchanges|failureEvidence)\[(\d+)\](?:\.evidence)?(?:\.(request|response)\.body)?$/.exec(path);
  if (!row) return;
  const order = orders.get("exchanges[" + row[2] + "]");
  const exchange = row[1] === "exchanges";
  const title = exchange ? (order === undefined ? "exchangeRow" : "exchange") : row[1];
  const number = exchange && order !== undefined ? order : Number(row[2]) + 1;
  const detail = row[3] === "request" ? "outboundItems.requestBody" : row[3] === "response" ? "reportLimits.responseBody" : "factKinds.evidence";
  return t("ai.reportLimits." + title) + " #" + number + " · " + t("ai." + detail);
}

/** Core appends omission and collection codes to the model's free-text notes. */
export function reportLimitations(notes: readonly string[], evidence: readonly AiEvidence[], t: Translate): string[] {
  const orders = new Map<string, number>();
  for (const { kind, location, value } of evidence) {
    if (kind === "debug-exchange" && value && typeof value === "object" && "order" in value && typeof value.order === "number") {
      orders.set(location, value.order);
    }
  }
  return notes.map(note => {
    if (note === "启发式脱敏不能保证发现所有用户自定义秘密。") return t("ai.reportLimits.redaction");
    const code = /^([^\s]+): ([a-z][a-z-]*)(, truncated)?$/.exec(note);
    if (!code) return note;
    const [, path, state, shortened] = code;
    const location = locationLabel(path!, orders, t);
    const reason = reasons.get(state!);
    // Unrecognized paths are codes only when they have a structured location.
    // A hyphen alone is common in ordinary model prose such as "rate-limit: exceeded".
    if (!location && !reason && !/[.\[\]]/.test(path!)) return note;
    const label = location ?? t("ai.reportLimits.other");
    const status = reason ? t("ai." + reason) : t("ai.reportLimits.unknown");
    return label + " · " + status + (shortened ? t("ai.reportLimits.truncatedSuffix") : "");
  });
}

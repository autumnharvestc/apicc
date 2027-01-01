import type { ApiContract, ApiTestCase } from "@apitern/core";
import { safeAiValue } from "@apitern/core/ai/contract-view";
import { isCredentialFieldName } from "@apitern/core/import/schema-mapping";
import { checkRows, generationCatalog, type GenerationField } from "../../../shared/ai/generation.js";

// This projection belongs exclusively to the local review. It is never added to
// the model catalogue, request, persisted extractor or adoption payload.
function matchingExample(field: GenerationField, root: unknown): string | undefined {
  const parts = field.id.split(".").slice(1);
  const leaf = parts.pop();
  if (!leaf || !parts.every(part => /^(?:data|result|response|order|meta|paging|pageInfo)$/.test(part))) return;
  let value = root;
  for (const part of [...parts, leaf]) {
    if (isCredentialFieldName(part) || !value || typeof value !== "object" || Array.isArray(value)) return;
    const property = Object.getOwnPropertyDescriptor(value, part);
    if (!property?.enumerable || !("value" in property)) return;
    value = property.value;
  }
  // Unknown strings, links, business identifiers and free-form data stay hidden.
  // A path must have a known, low-risk meaning as well as an appropriate type.
  switch (field.type) {
    case "boolean":
      if (typeof value !== "boolean" || !/^(?:ok|enabled|success|hasMore)$/.test(leaf)) return;
      break;
    case "integer": case "number":
      if (!/^(?:orderId|page|pageSize|count|qty|quantity|offset|statusCode)$/.test(leaf)
        || typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 9999) return;
      break;
    case "string":
      if (!/^(?:status|state)$/.test(leaf) || typeof value !== "string"
        || !/^(?:OK|PAID|UNPAID|PENDING|CANCELLED|SUCCESS|FAILED)$/.test(value)) return;
      break;
    default: return;
  }
  if (safeAiValue(value, leaf) !== value) return;
  // Apply the catalogue's scalar/range checks without coercing untrusted input.
  const text = String(value);
  try {
    checkRows({ fields: [field], task: { kind: "request" }, columns: [], limit: 1 },
      [{ kind: "valid", cells: [{ field: field.id, value: text }] }]);
    return text;
  } catch { return; }
}

export function extractionExamples(contract?: ApiContract, cases: readonly Pick<ApiTestCase, "extractors">[] = []): ReadonlyMap<string, string> {
  const examples = new Map<string, string>();
  if (!contract) return examples;
  try {
    // A sensitive body selector can cover a whole response (including wildcard
    // and bracket selectors). Never infer safe subpaths from its spelling.
    if (cases.some(item => item.extractors?.some(rule => rule.sensitive &&
      (rule.selector.target === "bodyJson" || rule.selector.target === "bodyText")))) return examples;
    const catalog = generationCatalog(contract, { kind: "extract" }, []);
    for (const field of catalog.fields) {
      // With several response variants we cannot attribute a single value.
      if (field.responses?.length !== 1) continue;
      const [status, type] = field.responses[0]!.split(" · ");
      const response = contract.responses.find(item => item.status === status);
      if (!type || !/^application\/(?:[a-z0-9.+-]+\+)?json$/i.test(type) || response?.kind !== "inline") continue;
      const candidates = response.content[type]?.examples;
      if (candidates?.length !== 1 || candidates[0]?.kind !== "inline") continue;
      const safe = matchingExample(field, candidates[0].value);
      if (safe !== undefined) examples.set(field.id, safe);
    }
  } catch { return new Map(); }
  return examples;
}

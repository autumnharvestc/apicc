import type { ContractRow } from "@apitern/core/schema";

const directions = {
  gaps: "Prioritize missing boundaries, required omissions and values outside enums.",
  relationships: "Choose combinations across distinct fields and explain the business relationship to review.",
  authentication: "Consider missing authentication separately from invalid parameters. Do not provide credentials.",
  errors: "Relate invalid inputs to declared error responses. Do not assume an undocumented status.",
};
export type CoverageFocus = keyof typeof directions;

function family(rule: string) {
  if (/^(missing|required)$/.test(rule)) return "omission";
  if (/^(enum|outside)$/.test(rule)) return "enumeration";
  if (/^(minimum|maximum|below|above|exclusive|negative|fraction|multipleOf|min[A-Z]|max[A-Z])/.test(rule)) return "boundary";
  if (/^(kind|null|type|empty|pattern|uniqueItems|additionalProperties|oneOf|anyOf)$/.test(rule)) return "structure";
  return "sample";
}

// Never include request data, field names, custom sample labels or user-provided text.
// Pairs are hypotheses, not evidence that a combination has or has not been tested.
export function coverageReview(rows: ContractRow[], errors: string[], focus: CoverageFocus) {
  const groups = new Map<string, { fields: Set<string>; matched: number; gap: number }>();
  for (const row of rows) {
    const name = family(row.rule);
    const group = groups.get(name) ?? { fields: new Set<string>(), matched: 0, gap: 0 };
    group.fields.add(row.field);
    if (row.duplicate) group.matched++; else group.gap++;
    groups.set(name, group);
  }
  const entries = [...groups];
  const pairs = entries.flatMap(([key, a], i) => entries.slice(i).flatMap(([other, b]) =>
    new Set([...a.fields, ...b.fields]).size > 1 ? [key + " + " + other] : []));
  const statuses = [...new Set(errors.filter(s => /^(?:[45](?:\d\d|XX)|default)$/i.test(s)))];
  return [
    "Contract review focus: " + focus + ". " + directions[focus],
    "Saved input coverage only: " + (entries.map(([key,g]) => key + " matched " + g.matched + " gap " + g.gap).join(", ") || "no generated inputs"),
    "Candidate combinations to check: " + (pairs.join(", ") || "none inferred"),
    "Declared errors: " + (statuses.join(", ") || "none"),
    "Avoid duplicating existing requests. Explain why each proposed combination matters. Flag unsupported business expectations for review instead of asserting them.",
  ].join("\n");
}

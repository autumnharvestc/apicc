import type { Assertion } from "@apitern/core";

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, item]) => [key, canonical(item)]));
}
const key = (value: unknown) => JSON.stringify(canonical(value));
const numeric = (rule: Assertion) => (rule.target === "status" || rule.target === "responseTime") && rule.match !== "all";
const comparisons = ["lt", "lte", "gt", "gte"];

function selector(rule: Assertion) {
  let path = rule.path;
  // Keep the legacy dotted-path spelling accepted by Core's normalizeSavedAssertionPath.
  if (rule.target === "bodyJson" && rule.match !== "all" && !rule.options && path &&
      ["eq", "neq", "contains", ...comparisons].includes(rule.op) &&
      /^[A-Za-z_][\w$-]*(?:\.[A-Za-z_$][\w$-]*|\[(?:0|[1-9]\d*)\])*$/.test(path)) path = "$." + path;
  return key([rule.target, path, rule.headerName?.toLowerCase(), rule.cookieName, rule.match ?? "first", rule.namespaces ?? {}]);
}
function value(rule: Assertion) {
  const expected = rule.expected;
  if (expected === undefined || expected.includes("{{")) return expected;
  if (comparisons.includes(rule.op) || numeric(rule) && ["eq", "neq"].includes(rule.op)) {
    if (Number.isFinite(Number(expected))) return Number(expected);
  }
  if (["in", "notIn", "deepEqual"].includes(rule.op)) {
    try {
      const json = JSON.parse(expected);
      return rule.op !== "deepEqual" && Array.isArray(json) ? [...new Set(json.map(key))].sort() : json;
    } catch { /* An incomplete edit is never taken as evidence of a conflict. */ }
  }
  return expected;
}
function bounds(rule: Assertion): [number, number, boolean, boolean] | null {
  const n = Number(rule.expected);
  if (!Number.isFinite(n)) return null;
  switch (rule.op) {
    case "eq": return [n, n, true, true];
    case "gt": case "gte": return [n, Infinity, rule.op === "gte", false];
    case "lt": case "lte": return [-Infinity, n, false, rule.op === "lte"];
    default: return null;
  }
}
function excludes(a: Assertion, b: Assertion): boolean {
  if (a.op === "notExists" && b.op !== "notExists") return true;
  if (a.expected === undefined || b.expected === undefined || a.expected.includes("{{") || b.expected.includes("{{")) return false;
  const same = key(value(a)) === key(value(b));
  if (a.op === "eq" && b.op === "neq") return same;
  if (a.op === b.op && ["length", "deepEqual"].includes(a.op)) return !same;
  if (a.op === "eq" && b.op === "eq") return !same && (Number(a.expected) !== Number(b.expected));
  if (a.op === "in" && (b.op === "in" || b.op === "notIn")) {
    const allowed = value(a), other = value(b);
    if (!Array.isArray(allowed) || !Array.isArray(other)) return false;
    const members = new Set(other);
    return !allowed.some(member => members.has(member) === (b.op === "in"));
  }
  if (numeric(a) && a.op === "eq" && (b.op === "in" || b.op === "notIn")) {
    const members = value(b);
    if (Array.isArray(members)) return members.includes(key(value(a))) !== (b.op === "in");
  }
  const left = bounds(a), right = bounds(b);
  return !!left && !!right && (left[1] < right[0] || (left[1] === right[0] && !(left[3] && right[2])));
}

export interface AssertionReview { duplicate: boolean; conflicts: Assertion[]; uncertain: boolean }
export function reviewAssertion(existing: Assertion[], candidate: Assertion): AssertionReview {
  const review: AssertionReview = { duplicate: false, conflicts: [], uncertain: false };
  const target = selector(candidate);
  for (const old of existing) {
    if (target !== selector(old)) continue;
    if (key(old.options ?? {}) !== key(candidate.options ?? {})) { review.uncertain = true; continue; }
    if (old.op === candidate.op && key(value(old)) === key(value(candidate))) review.duplicate = true;
    else if (excludes(old, candidate) || excludes(candidate, old)) review.conflicts.push(old);
    else if (!bounds(old) || !bounds(candidate)) review.uncertain = true;
  }
  return review;
}

/** Recheck the whole selection in order, including conflicts between generated rules. */
export function mergeAssertions(existing: Assertion[], selected: Assertion[], replace: string[]) {
  const remove = new Set<Assertion>(), additions: Assertion[] = [];
  for (const candidate of selected) {
    const review = reviewAssertion(existing, candidate);
    const batch = reviewAssertion(additions, candidate);
    if (review.duplicate || batch.duplicate || batch.conflicts.length) continue;
    if (review.conflicts.length && !replace.includes(candidate.id)) continue;
    for (const old of review.conflicts) remove.add(old);
    additions.push(candidate);
  }
  return { next: [...existing.filter(item => !remove.has(item)), ...additions], count: additions.length };
}

import { expect, it } from "vitest";
import { coverageReview } from "../../../src/renderer/src/ai/contractCoverage.js";
import type { HttpRequest } from "@apitern/core/schema";
import { contractDeltas, withoutAuthentication } from "../../../src/renderer/src/ai/contractDifferences.js";

const request: HttpRequest = { protocol: "http", method: "POST", baseUrl: "", path: "/orders/{id}", pathParams: [], query: [], headers: [], cookies: [],
  auth: { kind: "none" }, body: { kind: "json", content: '{"item":{"count":2}}' } };
it("A11 shows concrete request locations without echoing secrets, including nested body and form changes", () => {
  const changed = JSON.parse(JSON.stringify(request));
  for (const [group, name] of [["pathParams","id"],["query","page"],["headers","x-key"]] as const) {
    changed[group].push({ kind: "inline", name, value: "secret", enabled: true });
  }
  changed.body.content = '{"item":{"count":3}}';
  expect(contractDeltas(request, changed)).toEqual(["pathParams.id", "query.page", "headers.x-key", "body.item.count"]);
  for (const [kind, group] of [["urlencoded","fields"],["multipart","entries"]] as const) {
    const a = JSON.parse(JSON.stringify(request));
    a.body = {kind, [group]: [{ kind: "text", name: "qty", value: "2", enabled: true }]};
    const b = structuredClone(a); b.body[group][0].value = "3";
    expect(contractDeltas(a,b)).toEqual(["body.qty"]);
  }
});
it("A11 explicitly suppresses inherited auth only in the independent draft", () => {
  const result = withoutAuthentication(request);
  expect(result.disableInheritedAuth).toBe(true);
  expect(request.disableInheritedAuth).toBeUndefined();
  expect(contractDeltas(request, result)).toEqual(["auth"]);
});

it("A11 summarizes distinct dimensions, actual gaps and error choices without user values or names", () => {
  const row = { request, input: "secret-value", field: "body.private", source: "body.private", valid: true, duplicate: true, rule: "minimum" };
  const review = coverageReview([row, { ...row, field: "query.secret-key", duplicate: false, rule: "missing" },
    { ...row, rule: "sample:private-name" }], ["422", "default", "secret-response"], "relationships");
  expect(review).toContain("boundary matched 1 gap 0");
  expect(review).toContain("omission matched 0 gap 1");
  expect(review).toContain("boundary + omission");
  expect(review).toContain("422");
  expect(review).not.toMatch(/secret|private/);
  expect(coverageReview([row, { ...row, rule: "missing" }], [], "relationships")).not.toContain("boundary + omission");
});

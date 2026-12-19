import { expect, it } from "vitest";
import type { HttpRequest } from "@apicc/core/schema";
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

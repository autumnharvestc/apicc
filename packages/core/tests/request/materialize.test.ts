import {bindPrivateVariables,privateMarkers} from "../../src/credentials/privateVariables.js";
import { createServer } from "node:http";
import { describe, expect, it } from "vitest";

import { createProjectAssetContext } from "../../src/assets/context.js";
import type {
  ApiAsset,
  ApiContract,
  ApiRequest,
  ComponentAsset,
  HttpRequest,
} from "../../src/contract/model.js";
import type { CredentialBindings } from "../../src/credentials/types.js";
import type { ProjectGlobals } from "../../src/domain/model.js";
import { createHttpClient } from "../../src/http/client.js";
import { executableUrl } from "../../src/http/url.js";
import { parseRequestAddress } from "../../src/request/address.js";
import { materializeRequest } from "../../src/request/materialize.js";
import { resolveRequestSettings } from "../../src/request/settings.js";
import { createVariableResolver } from "../../src/variables/resolver.js";

const contractId = "00000000-0000-4000-8000-000000000101";
const parameterComponentId = "00000000-0000-4000-8000-000000000102";
const parameterBindingId = "00000000-0000-4000-8000-000000000103";

function httpRequest(overrides: Partial<HttpRequest> = {}): HttpRequest {
  return {
    protocol: "http",
    method: "GET",
    baseUrl: "https://example.test/v1",
    path: "users",
    pathParams: [],
    query: [],
    headers: [],
    cookies: [],
    auth: { kind: "none" },
    body: { kind: "none" },
    ...overrides,
  };
}

function contractFor(request: ApiRequest, components: ComponentAsset[] = []): ApiContract {
  return {
    formatVersion: 1,
    id: contractId,
    metadata: { name: "Users", description: "", tags: [], version: "1", status: "draft" },
    request,
    responses: [],
  };
}

function contextFor(contract: ApiContract, components: ComponentAsset[] = []) {
  const asset: ApiAsset = { contract, cases: [], documentation: "" };
  return createProjectAssetContext({ projectId: "00000000-0000-4000-8000-000000000199", assets: [asset], models: [], components });
}

function inputs(options: {
  globals?: Partial<ProjectGlobals>;
  envBaseUrl?: string;
  variables?: Record<string, string>;
  secrets?: Record<string, string>;
} = {}) {
  const credentials: CredentialBindings = {
    versions: {},
    resolve(ref) {
      const value = options.secrets?.[ref.id];
      if (value === undefined) throw new Error("credential unavailable");
      return value;
    },
  };
  return {
    globals: options.globals ?? {},
    envBaseUrl: options.envBaseUrl,
    credentials,
    resolve(template: string) {
      return template.replace(/\{\{\s*([A-Za-z0-9_.$-]+)\s*\}\}/g, (match, key: string) => options.variables?.[key] ?? match);
    },
  };
}

function materialize(request: ApiRequest, options: Parameters<typeof inputs>[0] = {}, components: ComponentAsset[] = []) {
  const contract = contractFor(request, components);
  return materializeRequest(contract, contextFor(contract, components), inputs(options));
}

const parameterSchema = { kind: "scalar", type: "string" } as const;

describe("materializeRequest", () => {
  it.each(["x-ApiTern-Operation", "X-APICC-Protocol"])("rejects a conflicting enterprise header %s", key => {
    const request = httpRequest({ enterprise: { id: "orders.rpc", version: "1.0.0", digest: "0".repeat(64), operation: "find", parameters: {} } });
    expect(() => materialize(request, { globals: { headers: [{ key, value: "replacement", enabled: true }] } }))
      .toThrow(expect.objectContaining({ code: "ENTERPRISE_PROTOCOL_CONFLICT" }));
  });
  it("resolves settings from entry defaults, then case, then explicit invocation values", () => {
    expect(resolveRequestSettings(
      { connectTimeoutMs: 100, headersTimeoutMs: 1200, followRedirects: true },
      { headersTimeoutMs: 1500 },
      { connectTimeoutMs: 600, totalTimeoutMs: 4000 },
    )).toEqual({
      connectTimeoutMs: 100,
      headersTimeoutMs: 1500,
      bodyTimeoutMs: 30_000,
      totalTimeoutMs: 4000,
      followRedirects: true,
      maxRedirects: 10,
      uploadLimitBytes: 64 * 1024 * 1024,
      responseLimitBytes: 32 * 1024 * 1024,
    });
  });

  it.each([
    ["https://example.test/v1", "users"],
    ["https://example.test/v1", "/users"],
    ["https://example.test/v1/", "users"],
    ["https://example.test/v1/", "/users"],
  ])("joins base URL %s and path %s without losing the base path", (baseUrl, path) => {
    expect(materialize(httpRequest({ baseUrl, path })).url).toBe("https://example.test/v1/users");
  });

  it("keeps the base URL path when the request path is empty", () => {
    expect(materialize(httpRequest({ path: "" })).url).toBe("https://example.test/v1");
  });

  it.each(["https:EXAMPLE.test:443/v1", "\thttps:example.test/v1 \n", "HTTPS:\\example.test/v1"])(
    "keeps the canonical HTTP target for an existing special base URL %s", (baseUrl) => {
      const request = httpRequest({ baseUrl, path: "/users" });
      expect(materialize(request).url).toBe("https://example.test/v1/users");
      expect(request.baseUrl).toBe(baseUrl);
      expect(materialize(httpRequest({ baseUrl: "" }), { envBaseUrl: baseUrl }).url).toBe("https://example.test/v1/users");
    },
  );

  it.each([
    "https:example.test/a/../b", "https:\\example.test/%2e./b", "http:example.test?bad",
    "http:user@example.test", "http:exam\tple.test", "https:example.test#bad",
    "https:///missing", "https:example.test\\other", "http:example.test/%zz", "ftp:example.test",
  ])("rejects invalid special base URL %s before URL can discard input", (baseUrl) => {
    expect(() => materialize(httpRequest({ baseUrl }), { envBaseUrl: "https://fallback.test" }))
      .toThrow(expect.objectContaining({ code: "REQUEST_URL_INVALID" }));
  });

  it("materializes a supplied effective case request while leaving the contract default intact", () => {
    const contract = contractFor(httpRequest({ path: "/default" }));
    const effectiveRequest = httpRequest({ path: "/case-only" });

    const result = materializeRequest(contract, contextFor(contract), inputs(), effectiveRequest);

    expect(result.url).toBe("https://example.test/v1/case-only");
    expect(contract.request.path).toBe("/default");
  });

  it("keeps contract query names unique at publication but sends repeated values in order", async () => {
    const received: string[] = [];
    const server = createServer((req, res) => {
      received.push(req.url!);
      res.end("ok");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const client = createHttpClient();
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing test server address.");
      const row = (name: string, value: string, enabled = true) => ({
        kind: "inline" as const, id: crypto.randomUUID(), name, value, enabled,
        schema: parameterSchema, required: false, description: "",
      });
      const contract = contractFor(httpRequest({
        baseUrl: `http://127.0.0.1:${address.port}`, path: "/echo",
        query: [row("tag", "a"), row("blank", ""), row("tag", "ignored", false), row("tag", "b+c"), row("off", "", false)],
      }));
      const context = contextFor(contract);
      expect(context.checkGate("publish", contract.id).diagnostics).toContainEqual(expect.objectContaining({
        code: "ASSET_PARAMETER_NAME_DUPLICATE", path: "contract.request.query[3].name",
      }));
      expect(context.checkGate("execution", contract.id)).toEqual({ ok: true, diagnostics: [] });
      const request = materializeRequest(contract, context, inputs({ globals: { query: [
        { key: "tag", value: "shadowed", enabled: true }, { key: "off", value: "shadowed", enabled: true },
        { key: "global", value: "keep", enabled: true },
      ] } }));
      await client.execute(request, { connectTimeoutMs: 2000, totalTimeoutMs: 3000 });
      expect(received).toEqual(["/echo?global=keep&tag=a&blank=&tag=b%2Bc"]);
    } finally {
      await client.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("blocks materialization when the selected request contains duplicate header names", () => {
    const contract = contractFor(httpRequest());
    const selectedRequest = httpRequest({ headers: [
      { kind: "inline", id: "00000000-0000-4000-8000-000000000110", name: "X-Request", schema: parameterSchema, required: false, enabled: true, description: "", value: "first" },
      { kind: "inline", id: "00000000-0000-4000-8000-000000000111", name: "x-request", schema: parameterSchema, required: false, enabled: true, description: "", value: "second" },
    ] });

    expect(() => materializeRequest(contract, contextFor(contract), inputs(), selectedRequest)).toThrow(expect.objectContaining({
      code: "ASSET_EXECUTION_BLOCKED",
      diagnostics: expect.arrayContaining([expect.objectContaining({
        code: "ASSET_PARAMETER_NAME_DUPLICATE",
        path: "contract.request.headers[1].name",
      })]),
    }));
  });

  it("blocks materialization at the gate when a selected header reference targets a query parameter", () => {
    const contract = contractFor(httpRequest());
    const component: ComponentAsset = {
      formatVersion: 1,
      id: parameterComponentId,
      name: "Query parameter",
      description: "",
      kind: "parameter",
      definition: { location: "query", name: "q", schema: parameterSchema, required: false, description: "" },
    };
    const selectedRequest = httpRequest({ headers: [{
      kind: "componentRef",
      id: parameterBindingId,
      componentId: parameterComponentId,
      expectedKind: "parameter",
      value: "blue",
    }] });

    expect(() => materializeRequest(contract, contextFor(contract, [component]), inputs(), selectedRequest)).toThrow(expect.objectContaining({
      code: "ASSET_EXECUTION_BLOCKED",
      diagnostics: expect.arrayContaining([expect.objectContaining({
        code: "ASSET_PARAMETER_LOCATION_MISMATCH",
        path: "contract.request.headers[0].componentId",
        targetId: parameterComponentId,
      })]),
    }));
  });

  it.each(["https://other.test/users", "//other.test/users", "?page=2", "#section", "users?page=2", "users#section"])(
    "rejects path values that split or replace the request URL: %s",
    (path) => {
      expect(() => materialize(httpRequest({ path }))).toThrow(expect.objectContaining({ code: "REQUEST_URL_INVALID" }));
    },
  );

  it("encodes path values exactly once and requires a concrete path value", () => {
    const withPath = httpRequest({
      path: "/users/{userId}",
      pathParams: [{ kind: "inline", id: parameterBindingId, name: "userId", schema: parameterSchema, required: true, enabled: true, description: "", value: "a/b c%2F" }],
    });
    expect(materialize(withPath).url).toBe("https://example.test/v1/users/a%2Fb%20c%252F");

    const noValue = httpRequest({
      path: "/users/{userId}",
      pathParams: [{ kind: "inline", id: parameterBindingId, name: "userId", schema: { ...parameterSchema, default: "default", examples: ["example"] }, required: true, enabled: true, description: "" }],
    });
    expect(() => materialize(noValue)).toThrow(expect.objectContaining({ code: "REQUEST_PATH_PARAMETER_MISSING" }));
  });

  it("resolves a pasted variable in both positions without activating encoded literal braces", () => {
    const parsed = parseRequestAddress("{{origin}}/echo/{{item}}/%2F/%23/%7B%7Bitem%7D%7D?q={{item}}&literal=%7B%7Bitem%7D%7D&plus=%2B", "http", "full");
    if (!parsed.ok) throw new Error(parsed.error);
    const contract = contractFor(httpRequest({ baseUrl: parsed.baseUrl, path: parsed.path, query: parsed.query }));
    const resolver = createVariableResolver({ layers: [{ origin: "https://test.local", item: "中 /?#&%2F" }] });
    const request = materializeRequest(contract, contextFor(contract), { ...inputs(), resolve: resolver.resolve });
    expect(executableUrl(request)).toBe("https://test.local/echo/%E4%B8%AD%20%2F%3F%23%26%252F/%2F/%23/%7B%7Bitem%7D%7D?q=%E4%B8%AD%20%2F%3F%23%26%252F&literal=%7B%7Bitem%7D%7D&plus=%2B");
  });

  it.each([
    { baseUrl: "https://{{missing}}.test" },
    { path: "/echo/{{missing}}" },
    { path: "/echo/{id}", pathParams: [{ kind: "inline" as const, id: parameterBindingId, name: "id", schema: parameterSchema, required: true, enabled: true, description: "", value: "{{missing}}" }] },
    { query: [{ kind: "inline" as const, id: parameterBindingId, name: "term", schema: parameterSchema, required: false, enabled: true, description: "", value: "left-{{missing}}" }] },
  ])("rejects unresolved debug address variables before sending %j", (fields) => {
    const contract = contractFor(httpRequest(fields));
    expect(() => materializeRequest(contract, contextFor(contract), { ...inputs(), requireResolvedAddress: true }))
      .toThrow(expect.objectContaining({ code: "REQUEST_ADDRESS_UNRESOLVED" }));
  });

  it("retains unresolved variables for existing non-debug callers", () => {
    const result = materialize(httpRequest({ path: "/{{optional}}" }));
    expect(result.url).toBe("https://example.test/v1/%7B%7Boptional%7D%7D");
  });

  it("does not normalize an invalid base, even when introduced by variable resolution", () => {
    for (const host of ["user@host.test", "host.test/%2e%2E", "host.test\\other"]) {
      expect(() => materialize(httpRequest({ baseUrl: "https://{{host}}" }), { variables: { host } })).toThrow();
    }
  });

  it.each(["./users", "../users", "%2e/users", "%2E/users", ".%2e/users", "%2e./users", "%2e%2e/users", "%2E%2E/users"])(
    "I2 - rejects dot segments that URL normalization would remove: %s",
    (path) => {
      expect(() => materialize(httpRequest({ path }))).toThrow(expect.objectContaining({ code: "REQUEST_PATH_DOT_SEGMENT" }));
    },
  );

  it.each([".\t./users", ".\n./users", ".\r./users"])("I2 - rejects URL-stripped control characters in dot segments: %s", (path) => {
    expect(() => materialize(httpRequest({ path }))).toThrow(expect.objectContaining({ code: "REQUEST_PATH_DOT_SEGMENT" }));
  });

  it("I2 - rejects dot segments introduced by variable resolution", () => {
    expect(() => materialize(httpRequest({ path: "{{route}}/users" }), { variables: { route: ".." } })).toThrow(
      expect.objectContaining({ code: "REQUEST_PATH_DOT_SEGMENT" }),
    );
  });

  it("I2 - rejects dot segments introduced by one-time path parameter encoding", () => {
    const request = httpRequest({
      path: "{userId}/users",
      pathParams: [{ kind: "inline", id: parameterBindingId, name: "userId", schema: parameterSchema, required: true, enabled: true, description: "", value: ".." }],
    });
    expect(() => materialize(request)).toThrow(expect.objectContaining({ code: "REQUEST_PATH_DOT_SEGMENT" }));
  });

  it("I2 - preserves ordinary dotted path names", () => {
    expect(materialize(httpRequest({ path: "v1.2/users..bak" })).url).toBe("https://example.test/v1/v1.2/users..bak");
  });

  it("prefers a nonempty literal request base URL over the selected environment fallback", () => {
    const result = materialize(httpRequest({ baseUrl: "https://design.test/api", path: "/users" }), { envBaseUrl: "https://runtime.test/v2/" });
    expect(result.url).toBe("https://design.test/api/users");
  });

  it("prefers a nonempty request base URL after variable resolution", () => {
    const result = materialize(httpRequest({ baseUrl: "{{baseUrl}}", path: "/users" }), {
      envBaseUrl: "https://runtime.test/v2/", variables: { baseUrl: "https://design.test/api" },
    });
    expect(result.url).toBe("https://design.test/api/users");
  });

  it("uses the selected environment fallback when the resolved request base URL is empty", () => {
    const result = materialize(httpRequest({ baseUrl: "{{baseUrl}}", path: "/users" }), {
      envBaseUrl: "https://runtime.test/v2/", variables: { baseUrl: "" },
    });
    expect(result.url).toBe("https://runtime.test/v2/users");
  });

  it("does not fall back from an invalid nonempty request base URL", () => {
    expect(() => materialize(httpRequest({ baseUrl: "not a URL", path: "/users" }), { envBaseUrl: "https://runtime.test/v2/" }))
      .toThrow(expect.objectContaining({ code: "REQUEST_URL_INVALID" }));
  });

  it("uses a selected environment base URL when the contract base URL is explicitly empty", () => {
    const result = materialize(httpRequest({ baseUrl: "", path: "/users" }), { envBaseUrl: "https://runtime.test/v2/" });
    expect(result.url).toBe("https://runtime.test/v2/users");
  });

  it("I1 - merges cookie parameters when there is no explicit Cookie header", () => {
    const result = materialize(httpRequest({
      cookies: [
        { kind: "inline", id: parameterBindingId, name: "sid", schema: parameterSchema, required: false, enabled: true, description: "", value: "local" },
        { kind: "inline", id: "00000000-0000-4000-8000-000000000104", name: "role", schema: parameterSchema, required: false, enabled: true, description: "", value: "admin" },
      ],
    }), {
      globals: { cookies: [{ key: "sid", value: "global", enabled: true }, { key: "theme", value: "dark", enabled: true }] },
    });
    expect(result.headers).toEqual({ Cookie: "sid=local; theme=dark; role=admin" });
  });

  it("I1 - preserves an enabled explicit Cookie header as the complete header", () => {
    const result = materialize(httpRequest({
      cookies: [{ kind: "inline", id: parameterBindingId, name: "sid", schema: parameterSchema, required: false, enabled: true, description: "", value: "local" }],
      headers: [{ kind: "inline", id: "00000000-0000-4000-8000-000000000105", name: "cookie", schema: parameterSchema, required: false, enabled: true, description: "", value: " theme=light ; from-header=one " }],
    }), { globals: { cookies: [{ key: "extra", value: "global", enabled: true }] } });
    expect(result.headers).toEqual({ Cookie: " theme=light ; from-header=one " });
  });

  it("I1 - preserves an inherited explicit Cookie header as the complete header", () => {
    const result = materialize(httpRequest({
      cookies: [{ kind: "inline", id: parameterBindingId, name: "sid", schema: parameterSchema, required: false, enabled: true, description: "", value: "local" }],
    }), { globals: { headers: [{ key: "cOoKiE", value: "z=last; a=first", enabled: true }], cookies: [{ key: "extra", value: "global", enabled: true }] } });
    expect(result.headers).toEqual({ Cookie: "z=last; a=first" });
  });

  it("I1 - treats an enabled empty Cookie header as present", () => {
    const result = materialize(httpRequest({
      cookies: [{ kind: "inline", id: parameterBindingId, name: "sid", schema: parameterSchema, required: false, enabled: true, description: "", value: "local" }],
      headers: [{ kind: "inline", id: "00000000-0000-4000-8000-000000000105", name: "COOKIE", schema: parameterSchema, required: false, enabled: true, description: "", value: "" }],
    }), { globals: { headers: [{ key: "Cookie", value: "global=header", enabled: true }], cookies: [{ key: "extra", value: "global", enabled: true }] } });
    expect(result.headers).toEqual({ Cookie: "" });
  });

  it("I1 - lets a disabled request Cookie header suppress a global header and falls back to cookie parameters", () => {
    const result = materialize(httpRequest({
      cookies: [{ kind: "inline", id: parameterBindingId, name: "sid", schema: parameterSchema, required: false, enabled: true, description: "", value: "local" }],
      headers: [{ kind: "inline", id: "00000000-0000-4000-8000-000000000105", name: "COOKIE", schema: parameterSchema, required: false, enabled: false, description: "", value: "ignored" }],
    }), { globals: { headers: [{ key: "Cookie", value: "global=header", enabled: true }], cookies: [{ key: "sid", value: "global", enabled: true }, { key: "theme", value: "dark", enabled: true }] } });
    expect(result.headers).toEqual({ Cookie: "sid=local; theme=dark" });
  });

  it("lets enabled request headers override globals without case-sensitive duplicates", () => {
    const result = materialize(httpRequest({
      headers: [{ kind: "inline", id: parameterBindingId, name: "x-tenant", schema: parameterSchema, required: false, enabled: true, description: "", value: "request" }],
    }), { globals: { headers: [{ key: "X-Tenant", value: "global", enabled: true }] } });
    expect(result.headers).toEqual({ "x-tenant": "request" });
  });

  it("allows a disabled request header to suppress the case-insensitive global header", () => {
    const result = materialize(httpRequest({
      headers: [{ kind: "inline", id: parameterBindingId, name: "x-tenant", schema: parameterSchema, required: false, enabled: false, description: "", value: "ignored" }],
    }), { globals: { headers: [{ key: "X-Tenant", value: "global", enabled: true }] } });
    expect(result.headers).toEqual({});
  });

  it.each([
    ["Authorization", true, { Authorization: "request" }],
    ["authorization", true, { authorization: "request" }],
    ["Authorization", false, {}],
    ["authorization", false, {}],
  ] as const)("lets an enabled or disabled %s request header override the global header", (name, enabled, expected) => {
    const result = materialize(httpRequest({
      headers: [{ kind: "inline", id: parameterBindingId, name, schema: parameterSchema, required: false, enabled, description: "", value: "request" }],
    }), { globals: { headers: [{ key: name === "Authorization" ? "authorization" : "Authorization", value: "global", enabled: true }] } });
    expect(result.headers).toEqual(expected);
  });

  it("resolves a parameter reference from the supplied read-only component context", () => {
    const binding = { kind: "componentRef" as const, id: parameterBindingId, componentId: parameterComponentId, expectedKind: "parameter" as const, value: "blue" };
    const request = httpRequest({ query: [binding] });
    const component = (name: string): ComponentAsset => ({
      formatVersion: 1,
      id: parameterComponentId,
      name: "Reusable query parameter",
      description: "",
      kind: "parameter",
      definition: { location: "query", name, schema: parameterSchema, required: false, description: "" },
    });
    const contract = contractFor(request);
    const oldResult = materializeRequest(contract, contextFor(contract, [component("oldName")]), inputs());
    const newResult = materializeRequest(contract, contextFor(contract, [component("newName")]), inputs());
    expect(oldResult.query).toEqual([{ key: "oldName", value: "blue", enabled: true }]);
    expect(newResult.query).toEqual([{ key: "newName", value: "blue", enabled: true }]);
  });

  it("does not reject query values or raw JSON text using design schemas", () => {
    const result = materialize(httpRequest({
      query: [{ kind: "inline", id: parameterBindingId, name: "count", schema: { kind: "scalar", type: "integer", default: 4, examples: [2] }, required: true, enabled: true, description: "", value: "not-an-integer" }],
      body: { kind: "json", content: "not valid JSON", schema: { kind: "scalar", type: "integer" } },
    }));
    expect(result.query).toEqual([{ key: "count", value: "not-an-integer", enabled: true }]);
    expect(result.protocol === "http" ? result.body : undefined).toEqual({ kind: "json", content: "not valid JSON" });
  });

  it("does not block request materialization on an unrelated unresolved response draft", () => {
    const contract = contractFor(httpRequest());
    contract.responses = [{ kind: "componentRef", id: "00000000-0000-4000-8000-000000000108", componentId: "00000000-0000-4000-8000-000000000109", expectedKind: "response" }];
    expect(materializeRequest(contract, contextFor(contract), inputs()).url).toBe("https://example.test/v1/users");
  });

  it("does not use schema defaults or examples as query instance values", () => {
    const result = materialize(httpRequest({
      query: [{ kind: "inline", id: parameterBindingId, name: "q", schema: { kind: "scalar", type: "string", default: "default", examples: ["example"] }, required: true, enabled: true, description: "" }],
    }));
    expect(result.query).toEqual([{ key: "q", value: "", enabled: true }]);
  });

  it("encodes a GraphQL document and decoded variables as a JSON transport body", () => {
    const result = materialize(httpRequest({
      method: "POST",
      body: { kind: "graphql", query: "query Get($id: ID!) { user(id: $id) { id } }", variables: "{\"id\":\"{{userId}}\"}", operationName: "Get{{suffix}}" },
    }), { variables: { userId: "u-7", suffix: "User" } });
    expect(result.protocol === "http" ? result.body : undefined).toEqual({
      kind: "json",
      content: "{\"query\":\"query Get($id: ID!) { user(id: $id) { id } }\",\"variables\":{\"id\":\"u-7\"},\"operationName\":\"GetUser\"}",
    });
  });

  it("converts URL-encoded fields and merges non-overridden global body values", () => {
    const result = materialize(httpRequest({
      method: "POST",
      body: { kind: "urlencoded", fields: [{ id: parameterBindingId, name: "q", value: "{{term}}", enabled: true }, { id: "00000000-0000-4000-8000-000000000106", name: "off", value: "x", enabled: false }] },
    }), { variables: { term: "blue" }, globals: { body: [{ key: "q", value: "global", enabled: true }, { key: "extra", value: "yes", enabled: true }] } });
    expect(result.protocol === "http" ? result.body : undefined).toEqual({ kind: "form", content: "", form: [{ key: "q", value: "blue", enabled: true }, { key: "extra", value: "yes", enabled: true }] });
  });

  it("materializes enabled multipart fields in order and keeps captured file references as descriptors", () => {
    const result = materialize(httpRequest({
      method: "POST",
      body: { kind: "multipart", entries: [
        { kind: "text", id: "multipart-text", name: "label", value: "{{label}}", enabled: true },
        { kind: "file", id: "multipart-file", name: "upload", file: { path: "data.bin" }, contentType: "application/octet-stream", enabled: true },
        { kind: "text", id: "multipart-off", name: "ignored", value: "x", enabled: false },
      ] },
    }), { variables: { label: "ok" } });
    expect(result.protocol === "http" ? result.body : undefined).toEqual({
      kind: "multipart",
      entries: [
        { kind: "text", name: "label", value: "ok" },
        { kind: "file", name: "upload", file: { path: "data.bin" }, contentType: "application/octet-stream" },
      ],
    });
  });

  it("materializes a binary file reference without reading its contents", () => {
    const result = materialize(httpRequest({
      method: "POST",
      body: { kind: "binary", file: { path: "payload.dat" }, contentType: "application/octet-stream" },
    }));
    expect(result.protocol === "http" ? result.body : undefined).toEqual({
      kind: "binary", file: { path: "payload.dat" }, contentType: "application/octet-stream",
    });
  });

  it("keeps runtime auth separate from contract references and resolves only this request's secret binding", () => {
    const ref = { id: "secret-id", policy: "test-auto" };
    const request = httpRequest({ auth: { kind: "bearer", token: ref } });
    const result = materialize(request, { secrets: { "secret-id": "decrypted-token" } });
    expect(result.auth).toEqual({ kind: "bearer", token: "decrypted-token" });
    expect(request.auth).toEqual({ kind: "bearer", token: ref });
  });

  it("rejects unsupported credential policy and unresolved secret placeholders without exposing values", () => {
    const unsupported = httpRequest({ auth: { kind: "bearer", token: { id: "unsupported-id", policy: "unknown" } } });
    expect(() => materialize(unsupported, { secrets: { "unsupported-id": "must-not-appear" } })).toThrow(expect.objectContaining({ code: "CREDENTIAL_POLICY_UNSUPPORTED" }));

    const unresolved = httpRequest({ auth: { kind: "bearer", token: { id: "placeholder-id", policy: "test-auto" } } });
    try {
      materialize(unresolved, { secrets: { "placeholder-id": "{{stillMissing}}" } });
      throw new Error("expected unresolved secret to fail");
    } catch (error) {
      expect(error).toMatchObject({ code: "AUTH_SECRET_UNRESOLVED" });
      expect(error instanceof Error ? error.message : String(error)).not.toContain("stillMissing");
    }
  });

  it("materializes WebSocket message fields without HTTP-only method or body fields", () => {
    const request: ApiRequest = {
      protocol: "websocket",
      baseUrl: "wss://example.test/socket",
      path: "/events",
      pathParams: [],
      query: [],
      headers: [],
      cookies: [],
      auth: { kind: "none" },
      message: "hello {{name}}",
    };
    const result = materialize(request, { envBaseUrl: "wss://runtime.test/other", variables: { name: "Ada" } });
    expect(result).toEqual({ protocol: "websocket", url: "wss://example.test/socket/events", headers: {}, query: [], auth: { kind: "none" }, message: "hello Ada" });
  });

  it("materializes SOAP envelope and action without HTTP body or WebSocket message fields", () => {
    const request: ApiRequest = {
      protocol: "soap",
      method: "POST",
      baseUrl: "https://example.test/services",
      path: "/users",
      pathParams: [],
      query: [],
      headers: [],
      cookies: [],
      auth: { kind: "none" },
      envelope: "<Envelope>{{name}}</Envelope>",
      soapAction: "urn:Get{{suffix}}",
    };
    const result = materialize(request, { envBaseUrl: "https://runtime.test/other", variables: { name: "Ada", suffix: "User" } });
    expect(result).toEqual({ protocol: "soap", method: "POST", url: "https://example.test/services/users", headers: {}, query: [], auth: { kind: "none" }, envelope: "<Envelope>Ada</Envelope>", soapAction: "urn:GetUser" });
  });

  it("owns nested request data per call and leaves the read-only asset context unchanged", () => {
    const request = httpRequest({
      headers: [{ kind: "inline", id: parameterBindingId, name: "x-run", schema: parameterSchema, required: false, enabled: true, description: "", value: "initial" }],
      query: [{ kind: "inline", id: "00000000-0000-4000-8000-000000000107", name: "q", schema: parameterSchema, required: false, enabled: true, description: "", value: "initial" }],
      auth: { kind: "bearer", token: { id: "owned-secret", policy: "test-auto" } },
      body: { kind: "json", content: "{\"value\":\"initial\"}" },
    });
    const contract = contractFor(request);
    const context = contextFor(contract);
    const first = materializeRequest(contract, context, inputs({ secrets: { "owned-secret": "initial-token" } }));
    const second = materializeRequest(contract, context, inputs({ secrets: { "owned-secret": "initial-token" } }));

    first.headers["x-run"] = "changed";
    first.headers["Content-Type"] = "application/modified+json";
    first.query[0]!.value = "changed";
    if (first.auth.kind === "bearer") first.auth.token = "changed";
    if (first.protocol === "http" && first.body?.kind === "json") first.body.content = "changed";

    expect(second.headers).toEqual({ "x-run": "initial", "Content-Type": "application/json" });
    expect(second.query).toEqual([{ key: "q", value: "initial", enabled: true }]);
    expect(second.auth).toEqual({ kind: "bearer", token: "initial-token" });
    expect(second.protocol === "http" ? second.body : undefined).toEqual({ kind: "json", content: "{\"value\":\"initial\"}" });
    expect(context.getContract(contractId)?.request).toEqual(request);
  });
});

it("covers private tenant markers after materialization normalizes the actual host",()=>{
  for(const tenant of ["QAPrivate42","区域"]){
    const effective=materialize(httpRequest({baseUrl:"https://{{tenant}}.test"}),{variables:{tenant}});
    const markers=privateMarkers(bindPrivateVariables({resolve(){return ""},versions:{}},[{name:"tenant",value:tenant}]));
    expect(new URL(effective.url).hostname).toBe(new URL("https://"+tenant+".test").hostname);
    expect(markers).toContain(new URL(effective.url).hostname.split(".")[0]);
  }
});

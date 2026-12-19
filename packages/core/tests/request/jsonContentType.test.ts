import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { expect, it } from "vitest";
import { createProjectSnapshot } from "../../src/assets/snapshot.js";
import type { ParameterBinding } from "../../src/contract/request.js";
import { generateRequestSnippet } from "../../src/design/document.js";
import { buildDocumentProjection } from "../../src/design/projection.js";
import { createHttpClient } from "../../src/http/client.js";
import { parseContractOpenapi } from "../../src/import/contractOpenapi.js";
import { previewContainerSettings } from "../../src/request/containerSettings.js";
import { materializeRequest } from "../../src/request/materialize.js";
import { adoptContractRows, planContractTests } from "../../src/testing/contractPlan.js";

function fixture(media = "application/json") {
  const schema = { type: "integer", minimum: 1, maximum: 5, default: 3 };
  const post = { requestBody: { required: true, content: { [media]: { schema } } }, responses: { 200: { description: "ok" } } };
  const { project } = parseContractOpenapi({ openapi: "3.1.0", paths: { "/orders": { post } } });
  const module = project.collections[0]!;
  const api = module.apis[0]!;
  const request = api.contract.request;
  if (request.protocol !== "http" || request.body.kind !== "json") throw Error("Expected HTTP JSON contract");
  request.body.content = "3";
  request.baseUrl = "http://127.0.0.1";
  const resolve = (effective = request) => {
    const snapshot = createProjectSnapshot(project);
    const actual = materializeRequest(api.contract, snapshot.context, {
      globals: project.globals, resolve: value => value, credentials: { versions: {}, resolve: () => "" },
    }, effective);
    const preview = previewContainerSettings({ project, collectionId: module.id, folderIds: [], request: effective })
      .filter(r => r.kind === "headers" && r.key.toLowerCase() === "content-type");
    return { actual, preview };
  };
  return { project, module, api, request, resolve };
}

it("sends a single JSON media type for an adopted OpenAPI boundary with an unchanged saved definition", async () => {
  const received: Array<{ types: string[]; content: string }> = [];
  const server = createServer(async (request, response) => {
    let content = "";
    for await (const chunk of request) content += chunk;
    received.push({ types: request.headersDistinct["content-type"] ?? [], content });
    response.end("ok");
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const client = createHttpClient();
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw Error("Missing server");
    const { api, request, resolve } = fixture();
    request.baseUrl += ":" + address.port;
    const row = planContractTests(api).rows.find(r => r.rule === "minimum")!;
    const [adopted] = adoptContractRows([row], randomUUID);
    const override = adopted?.requestOverride;
    if (override?.protocol !== "http") throw Error("Expected generated HTTP request");
    const { actual, preview } = resolve(override);
    await client.execute(actual, { connectTimeoutMs: 2000, totalTimeoutMs: 3000 });
    expect(received).toEqual([{ types: ["application/json"], content: "1" }]);
    expect(actual.headers).toEqual({ "Content-Type": "application/json" });
    expect(preview).toMatchObject([{ source: { kind: "default" }, value: "application/json", disabled: false }]);
    expect(request.headers).toEqual([]);
    expect(override.headers).toEqual([]);
  } finally {
    await client.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

it("honours declared JSON media, mixed-case explicit headers and disabling at each layer", () => {
  const media = "application/vnd.example+json";
  const { module, request, project, resolve } = fixture(media);
  expect(resolve().actual.headers).toEqual({ "Content-Type": media });
  expect(resolve().preview[0]?.value).toBe(media);
  const pair = { key: "content-type", value: "text/custom", enabled: false };
  project.globals.headers.push(pair);
  expect(resolve().actual.headers).toEqual({});
  pair.enabled = true;
  expect(resolve().actual.headers).toEqual({ "content-type": "text/custom" });
  module.settings = { headers: [{ ...pair, enabled: false }] };
  expect(resolve().actual.headers).toEqual({});
  const header: ParameterBinding = { id: randomUUID(), kind: "inline", name: "CoNtEnT-TYPE", value: "application/manual",
    schema: { kind: "scalar", type: "string" }, description: "", required: false, enabled: true };
  request.headers.push(header);
  expect(resolve().actual.headers).toEqual({ "CoNtEnT-TYPE": "application/manual" });
  header.enabled = false;
  expect(resolve().actual.headers).toEqual({});
  expect(resolve().preview).toMatchObject([{ disabled: true, source: { kind: "api" } }]);
});

it("does not infer headers for non-JSON requests or evaluate invalid media as header templates", () => {
  const { request, resolve } = fixture();
  for (const mediaType of ["text/plain", "application/{{secret}}+json", "application/bad\r\nX-Injected: value+json"]) {
    request.body = { kind: "json", content: "3", mediaType };
    expect(resolve().actual.headers).toEqual({});
    expect(resolve().preview).toEqual([]);
  }
  for (const kind of ["text", "xml"] as const) {
    request.body = { kind, content: "3" };
    expect(resolve().actual.headers).toEqual({});
  }
  request.body = { kind: "none" };
  expect(resolve().actual.headers).toEqual({});
});

const languages = ["curl-posix", "powershell", "javascript-fetch"] as const;

it("plans requests with vendor JSON and uses the same declared text media in previews, runtime and snippets", () => {
  const { api, project, request, resolve } = fixture("application/vnd.test+json");
  expect(planContractTests(api).rows.some(row => row.rule === "above")).toBe(true);
  const snippet = () => generateRequestSnippet(buildDocumentProjection(createProjectSnapshot(project),
    { kind: "apis", contractIds: [api.contract.id] }).apis[0]!, "curl-posix");
  for (const [kind, mediaType] of [["text", "text/csv"], ["xml", "application/vnd.test+xml"]] as const) {
    request.body = { kind, content: "3", mediaType };
    expect(resolve().actual.headers).toEqual({ "Content-Type": mediaType });
    expect(resolve().preview).toMatchObject([{ value: mediaType, disabled: false }]);
    expect(snippet().code).toContain(mediaType);
    request.headers.push({ id: randomUUID(), kind: "inline", name: "Content-Type", description: "", enabled: false,
      schema: { kind: "scalar", type: "string" }, required: false });
    expect(resolve().actual.headers).toEqual({});
    expect(snippet().code).not.toContain(mediaType);
    request.headers = [];
    request.body.mediaType = "text/{{secret}}";
    expect(resolve().actual.headers).toEqual({});
    expect(snippet().code).toBe("");
  }
});

it.each(languages)("matches the effective JSON media type and explicit opt-out in %s", language => {
  const media = "application/merge-patch+json";
  const { api, project, request, resolve } = fixture(media);
  const snippet = () => generateRequestSnippet(buildDocumentProjection(createProjectSnapshot(project),
    { kind: "apis", contractIds: [api.contract.id] }).apis[0]!, language);
  expect(resolve().actual.headers).toEqual({ "Content-Type": media });
  expect(snippet().code).toContain(media);
  request.body = { kind: "json", content: "3" };
  expect(snippet().code).toContain("application/json");
  const header: ParameterBinding = { id: randomUUID(), kind: "inline", name: "CoNtEnT-TYPE", value: "application/manual",
    schema: { kind: "scalar", type: "string" }, description: "", required: false, enabled: false };
  request.headers.push(header);
  expect(resolve().actual.headers).toEqual({});
  const disabled = snippet();
  expect(disabled.code).not.toMatch(/application\//);
  if (language === "powershell") {
    expect(disabled.code).toBe("");
    expect(disabled.diagnostics).toContainEqual(expect.objectContaining({
      severity: "error", path: "request.headers", code: "SNIPPET_POWERSHELL_CONTENT_TYPE_DISABLED",
    }));
  } else if (language === "curl-posix") {
    expect(disabled.code).toContain("--header 'Content-Type:'");
  } else {
    expect(disabled.code).toContain('body: new TextEncoder().encode("3")');
  }
  header.enabled = true;
  request.body = { kind: "json", content: "3", mediaType: "application/*+json" };
  expect(resolve().actual.headers).toEqual({ "CoNtEnT-TYPE": "application/manual" });
  expect(snippet().code.match(/content-type/gi)).toHaveLength(1);
  expect(snippet().code).toContain("application/manual");
  header.value = "application/json\r\nX-Injected: yes";
  expect(snippet().code).toBe("");
});

it.each(["GET", "HEAD"] as const)("does not direct %s with a body to fetch when PowerShell is blocked", method => {
  const { api, project, request } = fixture();
  request.method = method;
  request.headers.push({ id: randomUUID(), kind: "inline", name: "Content-Type", value: "application/json",
    schema: { kind: "scalar", type: "string" }, description: "", required: false, enabled: false });
  const doc = buildDocumentProjection(createProjectSnapshot(project), { kind: "apis", contractIds: [api.contract.id] }).apis[0]!;
  const ps = generateRequestSnippet(doc, "powershell");
  expect(ps.code).toBe("");
  expect(ps.diagnostics.find(d => d.code === "SNIPPET_POWERSHELL_CONTENT_TYPE_DISABLED")?.message).toContain("Use cURL to omit it");
  expect(generateRequestSnippet(doc, "javascript-fetch").code).toBe("");
  expect(generateRequestSnippet(doc, "curl-posix").code).toContain("--header 'Content-Type:'");
});

it.each(languages)("blocks unsafe inferred media in %s without exposing the input", language => {
  const { api, project, request } = fixture();
  const snippet = () => generateRequestSnippet(buildDocumentProjection(createProjectSnapshot(project),
    { kind: "apis", contractIds: [api.contract.id] }).apis[0]!, language);
  const injected = "application/json\r\nX-Injected: yes";
  for (const mediaType of ["", "text/plain", "application/*+json", "application/{{secret}}+json", injected]) {
    request.body = { kind: "json", content: "3", mediaType };
    const result = snippet();
    expect(result.code).toBe("");
    expect(result.diagnostics).toContainEqual(expect.objectContaining({
      severity: "error", path: "request.body.mediaType", code: "SNIPPET_JSON_MEDIA_TYPE_INVALID",
    }));
    expect(JSON.stringify(result)).not.toMatch(/secret|X-Injected/);
  }
  request.body = { kind: "binary", file: { path: "sample.bin" }, contentType: injected };
  expect(snippet().code).toBe("");
  request.body = { kind: "multipart", entries: [{ kind: "file", id: randomUUID(), enabled: true,
    name: "file", file: { path: "sample.bin" }, contentType: "application/json;\r\ncharset=UTF-8" }] };
  expect(snippet().code).toBe("");
});

import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { expect, it } from "vitest";
import { createProjectSnapshot } from "../../src/assets/snapshot.js";
import type { ParameterBinding } from "../../src/contract/request.js";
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

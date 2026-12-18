import { readFileSync } from "node:fs";
import { buildAiBusinessMessages } from "../../src/ai/prompt.js";
import { schemaAiView } from "../../src/ai/contractView.js";
import { planContractTests } from "../../src/testing/contractPlan.js";
import { expect, it } from "vitest";
import { parseContractOpenapi } from "../../src/import/contractOpenapi.js";
import { exportOpenapi } from "../../src/design/openapi.js";
import { cloneProjectDefinition } from "../../src/assets/clone.js";
import { referencesFromApiAsset } from "../../src/assets/graph.js";
import { createProjectSnapshot } from "../../src/assets/snapshot.js";
import { ApiAssetSchema } from "../../src/contract/model.js";

const baseline = JSON.parse(readFileSync(new URL("../../../../docs/archives/2026-12-workbench/openapi-testing/baseline.openapi.json", import.meta.url), "utf8"));
const parameters = baseline.paths["/orders"].get.parameters;
it("tracks model references inside form schemas and remaps them on copy", () => {
  const schema = { type: "object", properties: { name: { $ref: "#/components/schemas/Name" } } };
  const post = { requestBody: { content: { "multipart/form-data": { schema } } }, responses: { 200: { description: "OK" } } };
  const { project } = parseContractOpenapi({ ...baseline, paths: { "/orders": { post } }, components: { schemas: { Name: { type: "string", minLength: 1 } } } });
  const api = project.collections[0]!.apis[0]!;
  expect(referencesFromApiAsset(api)).toContainEqual(expect.objectContaining({ targetId: project.models[0]!.id }));
  const cloned = cloneProjectDefinition(project, { newId: () => crypto.randomUUID() }).project;
  expect(cloned.collections[0]!.apis[0]!.contract.request).toMatchObject({ body: { schema: { properties: { name: { modelId: cloned.models[0]!.id } } } } });
});
it("keeps operation status independent of a reusable response and never pairs it to an input", () => {
  const get = { parameters, responses: { 200: { $ref: "#/components/responses/Ok" } } };
  const components = { responses: { Ok: { description: "ok", content: { "application/json": { schema: { type: "integer" } } } } } };
  const { project } = parseContractOpenapi({ ...baseline, paths: { "/orders": { get } }, components });
  expect(planContractTests(project.collections[0]!.apis[0]!, project).responses[0]).toMatchObject({ status: "200", supported: true });
  const { document } = exportOpenapi(createProjectSnapshot(project), { kind: "project" }, { version: "3.1", allowLossy: false });
  expect(document.paths).toMatchObject({ "/orders": { get: { responses: { 200: { description: "ok" } } } } });
});
it("retains named examples and their reusable component when round tripping", () => {
  const get = { parameters: [{ name: "n", in: "query", schema: { type: "integer" }, examples: { high: { $ref: "#/components/examples/Limit" } } }],
    responses: { 200: { description: "ok", content: { "application/json": { examples: { reply: { $ref: "#/components/examples/Limit" } } } } } } };
  const { project } = parseContractOpenapi({ ...baseline, paths: { "/orders": { get } }, components: { examples: { Limit: { value: 100 } } } });
  const { document } = exportOpenapi(createProjectSnapshot(project), { kind: "project" }, { version: "3.1", allowLossy: false });
  expect(document).toMatchObject({ components: { examples: { Limit: { value: 100 } } }, paths: { "/orders": { get: {
    parameters: [{ examples: { high: { $ref: "#/components/examples/Limit" } } }],
    responses: { 200: { content: { "application/json": { examples: { reply: { $ref: "#/components/examples/Limit" } } } } } },
  } } } });
});
it("includes safe bounds in AI evidence without transmitting raw request examples or secrets", () => {
  const { project } = parseContractOpenapi(baseline);
  const view = schemaAiView({ kind: "scalar", type: "integer", minimum: 0, maximum: 100, parameterExamples: [{ name: "secret", value: "omit-this" }] }, createProjectSnapshot(project).context);
  expect(view).toMatchObject({ minimum: 0, maximum: 100 });
  expect(JSON.stringify(view)).not.toContain("omit-this");
  expect(buildAiBusinessMessages("case-suggestion", view)[0]?.content).toContain("跨字段");
});
it("keeps named examples apart from schema samples and preserves all five bounds", () => {
  const { project, diagnostics } = parseContractOpenapi(baseline);
  expect(diagnostics).toHaveLength(0);
  const api = ApiAssetSchema.parse(project.collections[0]?.apis[0]);
  expect(api.cases).toEqual([]);
  expect(api.contract.request.query[0]).toMatchObject({ required: true, schema: {
    minimum: 1, maximum: 100, default: 10, parameterExamples: [{ name: "small", value: 1 }, { name: "big", value: 100 }],
  } });
  expect(api.contract.request.query[2]).toMatchObject({ schema: { minLength: 2, maxLength: 12, pattern: "^[a-z]+$" } });
});
it.each(["3.0", "3.1"] as const)("round trips typed constraints and body requirements in %s", version => {
  const schema = { type: "array", minItems: 1, maxItems: 4, uniqueItems: true, items: {
    type: ["number", "null"], exclusiveMinimum: 0, exclusiveMaximum: 2, multipleOf: 0.1, enum: [0.1, "0.1", false, null],
  } };
  const post = { parameters, requestBody: { required: true, content: { "application/json": { schema, examples: { zero: { value: null }, normal: { value: [0.1] } } } } }, responses: { 201: { description: "ok" } } };
  const { project } = parseContractOpenapi({ ...baseline, paths: { "/orders": { post } } });
  const { document, blocked } = exportOpenapi(createProjectSnapshot(project), { kind: "project" }, { version, allowLossy: false });
  expect(blocked).toBe(false);
  const api = ApiAssetSchema.parse(parseContractOpenapi(document).project.collections[0]?.apis[0]);
  expect(api.contract.request).toMatchObject({ body: { required: true, mediaExamples: [{ name: "zero", value: null }, { name: "normal", value: [0.1] }],
    schema: { minItems: 1, maxItems: 4, uniqueItems: true, items: { type: "number", nullable: true, exclusiveMinimum: 0, exclusiveMaximum: 2, multipleOf: 0.1, enum: [0.1, "0.1", false, null] } } } });
  expect(api.contract.request.query[0]).toMatchObject({ schema: { parameterExamples: [{ name: "small", value: 1 }, { name: "big", value: 100 }] } });
});
it("maps Swagger booleans and diagnoses conflicts and unsafe patterns at the affected path", () => {
  const get = { parameters: [{ name: "n", in: "header", type: "integer", minimum: 2, exclusiveMinimum: true, maximum: 2 },
    { name: "text", in: "query", type: "string", pattern: "(?=ab)" }], responses: { 200: { description: "ok" } } };
  const { project, diagnostics } = parseContractOpenapi({ swagger: "2.0", paths: { "/": { get } } });
  expect(project.collections[0]?.apis[0]?.contract.request.headers[0]).toMatchObject({ schema: { exclusiveMinimum: 2, maximum: 2 } });
  expect(diagnostics).toContainEqual(expect.objectContaining({ code: "SCHEMA_CONFLICT", path: expect.stringContaining("parameters/0") }));
  expect(diagnostics).toContainEqual(expect.objectContaining({ code: "SCHEMA_PATTERN_UNSUPPORTED", path: expect.stringContaining("parameters/1") }));
});

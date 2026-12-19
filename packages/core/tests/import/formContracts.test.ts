import { expect, it } from "vitest";
import { createProjectSnapshot } from "../../src/assets/snapshot.js";
import type { ContractProject, FormBody } from "../../src/schema.js";
import * as core from "../../src/schema.js";
import { exportOpenapi } from "../../src/design/openapi.js";
import { parseContractOpenapi } from "../../src/import/contractOpenapi.js";
import { decodeContractProjectFiles, encodeContractProjectFiles } from "../../src/storage/contractFiles.js";

const responses = { 200: { description: "OK" } };
const qty = { type: "integer", minimum: 1, maximum: 5, description: "数量" };
const urlencoded = "application/x-www-form-urlencoded";
const multipart = "multipart/form-data";
function formProject(mediaType: string, openapi = "3.1.0", encoding = { upload: { contentType: "image/png" } }) {
  const files = mediaType === multipart;
  const schema = {
    type: "object", required: files ? ["qty", "upload"] : ["qty"], additionalProperties: false,
    properties: { qty, ...(files ? { upload: { type: "string", format: "binary", description: "图片" } } : {}) },
  };
  const requestBody = { required: !files, content: { [mediaType]: { schema, ...(files ? { encoding } : {}) } } };
  return parseContractOpenapi({ openapi, paths: { "/orders": { post: { requestBody, responses } } } });
}
function requestOf(project: ContractProject) {
  const request = project.collections[0].apis[0].contract.request;
  if (request.protocol !== "http") throw Error("Expected HTTP");
  return request;
}
function formOf(project: ContractProject): FormBody {
  const body = requestOf(project).body;
  if (body.kind !== "urlencoded" && body.kind !== "multipart") throw Error("Expected a form");
  return body;
}
function exportForm(project: ContractProject, version: "3.0" | "3.1" = "3.1") {
  return exportOpenapi(createProjectSnapshot(project), { kind: "project" }, { version, allowLossy: false });
}
async function reopen(project: ContractProject) {
  const loaded = await decodeContractProjectFiles(encodeContractProjectFiles(project).files);
  expect(loaded.problems).toEqual([]);
  return loaded.project!;
}

for (const version of ["3.0", "3.1"] as const) {
  it.each([urlencoded, multipart])("round trips OpenAPI " + version + " %s without losing required fields, binary encoding or leaking files", async media => {
    const { project, diagnostics } = formProject(media, version + ".0");
    const form = formOf(project);
    expect(diagnostics.map(d => d.code)).toEqual(media === multipart ? ["REQUEST_FILE_NOT_BOUND"] : []);
    if (form.kind === "multipart" && form.entries[1].kind === "file") {
      form.entries[1].file.path = "private-local-file.png";
      form.entries[1].filename = "private-local-name.png";
    }
    const result = exportForm(await reopen(project), version);
    expect(result.blocked, JSON.stringify(result.diagnostics)).toBe(false);
    expect(JSON.stringify(result)).not.toContain("private-local");
    const restored = formOf(parseContractOpenapi(result.document).project);
    expect(restored).toMatchObject({ required: media === urlencoded, schema: { additionalProperties: false,
      required: media === multipart ? ["qty", "upload"] : ["qty"], properties: { qty } } });
    if (media === multipart) {
      expect(restored).toMatchObject({ entries: [{ name: "qty", kind: "text" },
        { name: "upload", kind: "file", file: { path: "" }, contentType: "image/png" }],
        schema: { properties: { upload: { description: "图片" } } } });
    }
  });

  it.each([urlencoded, multipart])("retains Swagger formData constraints on strict " + version + " export to %s", async media => {
    const parameters = [
      { name: "qty", in: "formData", ...qty, required: true },
      { name: "code", in: "formData", type: "string", minLength: 2, maxLength: 4, enum: ["aa", "abcd"] },
      ...(media === multipart ? [{ name: "file", in: "formData", type: "file", required: true }] : []),
    ];
    const { project, diagnostics } = parseContractOpenapi({ swagger: "2.0", consumes: [media],
      paths: { "/orders": { post: { parameters, responses } } } });
    expect(diagnostics.map(d => d.code)).toEqual(media === multipart ? ["REQUEST_FILE_NOT_BOUND"] : []);
    const result = exportForm(await reopen(project), version);
    expect(result.blocked, JSON.stringify(result.diagnostics)).toBe(false);
    const restored = formOf(parseContractOpenapi(result.document).project);
    expect(restored).toMatchObject({ schema: { required: media === multipart ? ["qty", "file"] : ["qty"],
      properties: { qty, code: { type: "string", minLength: 2, maxLength: 4, enum: ["aa", "abcd"] } } } });
    if (media === multipart) expect(restored).toMatchObject({ entries: [{ kind: "text" }, { kind: "text" }, { name: "file", kind: "file" }] });
  });
}

it.each([urlencoded, multipart])("renames and removes %s fields by stable ID, preserving disabled definitions and order", async media => {
  const { project } = formProject(media);
  const previous = formOf(project);
  const next = structuredClone(previous);
  const add = { id: crypto.randomUUID(), name: "note", value: "extra", enabled: true };
  const first = next.kind === "urlencoded" ? next.fields[0] : next.entries[0];
  Object.assign(first, { name: "amount", value: "001", enabled: false });
  if (next.kind === "urlencoded") next.fields.unshift(add);
  else next.entries.unshift({ ...add, kind: "text" });
  const { body, issues } = core.reconcileFormBody(previous, next);
  expect(issues).toEqual([]);
  expect(previous.schema).toMatchObject({ properties: { qty } });
  requestOf(project).body = body;
  const loaded = await reopen(project);
  expect(formOf(loaded)).toEqual(body);
  const result = exportForm(loaded);
  expect(result.blocked, JSON.stringify(result.diagnostics)).toBe(false);
  expect(JSON.stringify(result.document)).not.toContain("qty");
  const restored = formOf(parseContractOpenapi(result.document).project);
  expect(restored.schema).toMatchObject({ properties: { amount: qty, note: { type: "string" } },
    required: media === multipart ? ["amount", "upload"] : ["amount"] });
  const fields = restored.kind === "urlencoded" ? restored.fields : restored.entries;
  expect(fields.map(f => f.name)).toEqual(media === multipart ? ["note", "amount", "upload"] : ["note", "amount"]);
  const empty = core.reconcileFormBody(restored, restored.kind === "urlencoded" ? { ...restored, fields: [] } : { ...restored, entries: [] });
  expect(empty.body.schema).toEqual({ kind: "object", properties: {}, required: [], additionalProperties: false });
});

it("keeps text changes out of the schema and previews destructive file conversions without touching the original", () => {
  const previous = formOf(formProject(multipart).project);
  if (previous.kind !== "multipart") throw Error("Expected multipart");
  const next = structuredClone(previous);
  Object.assign(next.entries[0], { value: "7", enabled: false });
  expect(core.reconcileFormBody(previous, next)).toEqual({ body: next, issues: [] });
  next.entries[0] = { kind: "file", id: next.entries[0].id, name: "qty", file: { path: "" }, enabled: true };
  const result = core.reconcileFormBody(previous, next);
  expect(result.issues).toEqual([{ code: "kindChange", name: "qty" }]);
  expect(result.body.schema).toMatchObject({ required: ["qty", "upload"] });
  if (result.body.schema?.kind !== "object") throw Error("Expected object");
  expect(result.body.schema.properties.qty).toEqual({ kind: "scalar", type: "string", description: "数量" });
  expect(previous.schema).toMatchObject({ properties: { qty } });
});

it("retains repeated values but refuses to merge different field rules and diagnoses stale schema keys before export", () => {
  const { project } = formProject(urlencoded);
  const previous = formOf(project);
  if (previous.kind !== "urlencoded") throw Error("Expected URL encoded body");
  const edited = structuredClone(previous);
  edited.fields[0].name = "other";
  requestOf(project).body = edited;
  const result = exportForm(project);
  expect(result.blocked).toBe(true);
  expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: "OPENAPI_BODY_FIELD_MISMATCH", path: expect.stringContaining("qty") }));
  expect(core.reconcileFormBody(edited, edited).issues).toContainEqual({ code: "mismatch", name: "qty" });
  const added = { id: crypto.randomUUID(), name: "qty", value: "5", enabled: true };
  const repeated = core.reconcileFormBody(previous, { ...previous, fields: [...previous.fields, added] });
  expect(repeated.issues).toEqual([]);
  requestOf(project).body = repeated.body;
  expect(exportForm(project).diagnostics).toContainEqual(expect.objectContaining({ code: "OPENAPI_BODY_FIELD_DUPLICATE" }));
  const distinct = structuredClone(previous);
  distinct.fields.push({ ...added, name: "second" });
  if (distinct.schema?.kind !== "object") throw Error("Expected object");
  distinct.schema.properties.second = { kind: "scalar", type: "integer", minimum: 8 };
  const merged = core.reconcileFormBody(distinct, { ...distinct, fields: [...previous.fields, added] });
  expect(merged.issues).toContainEqual({ code: "duplicate", name: "qty" });
  expect(merged.body.schema).toEqual(distinct.schema);
  distinct.schema.properties.second = { kind: "scalar", type: "string" };
  const plainMerged = core.reconcileFormBody(distinct, { ...distinct, fields: [...previous.fields, added] });
  expect(plainMerged.issues).toContainEqual({ code: "duplicate", name: "qty" });
  distinct.fields[1].name = "";
  distinct.schema.properties[""] = distinct.schema.properties.second;
  delete distinct.schema.properties.second;
  expect(core.reconcileFormBody(distinct, { ...distinct, fields: [...previous.fields, added] }).issues).toEqual([]);
});

it("diagnoses duplicate row identities even when field names differ", () => {
  const { project } = formProject(multipart);
  const body = formOf(project);
  if (body.kind !== "multipart") throw Error("Expected multipart");
  body.entries[1].id = body.entries[0].id;
  const result = exportForm(project);
  expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: "OPENAPI_BODY_FIELD_ID_DUPLICATE", path: "request.body.entries[1].id" }));
});

it("keeps nullable binary fields as files and does not mistake a binary URL field for a multipart upload", () => {
  const schema = { type: "object", properties: { upload: { type: ["string", "null"], format: "binary" } } };
  const read = (media: string) => parseContractOpenapi({ openapi: "3.1.0", paths: { "/orders": { post: {
    requestBody: { content: { [media]: { schema } } }, responses,
  } } } });
  const file = read(multipart);
  expect(formOf(file.project)).toMatchObject({ entries: [{ name: "upload", kind: "file" }] });
  const result = exportForm(file.project);
  expect(result.blocked).toBe(false);
  expect(formOf(parseContractOpenapi(result.document).project)).toMatchObject({
    entries: [{ name: "upload", kind: "file" }], schema: { properties: { upload: { type: "string", nullable: true } } },
  });
  const url = read(urlencoded);
  expect(formOf(url.project)).toMatchObject({ kind: "urlencoded" });
  expect(url.diagnostics).toContainEqual(expect.objectContaining({ path: expect.stringMatching(/upload\/format$/) }));
});

it("diagnoses unsupported Swagger form serialization rules with their original field", () => {
  const parameters = [{ in: "formData", name: "flags", type: "array", items: { type: "string" }, collectionFormat: "multi" }];
  const { project, diagnostics } = parseContractOpenapi({ swagger: "2.0", consumes: [urlencoded],
    paths: { "/orders": { post: { parameters, responses } } } });
  expect(diagnostics).toContainEqual(expect.objectContaining({ path: "request.formData/schema/properties/flags/collectionFormat" }));
  expect(exportForm(project).blocked).toBe(true);
});

it("reports unsupported part encoding and malformed media types at the affected fields and blocks a misleading strict export", () => {
  const upload = { contentType: "image/png\r\nX-Injected: 1", headers: { "X-Unit": { schema: { type: "string" } } } };
  const { project, diagnostics } = formProject(multipart, "3.1.0", { upload });
  expect(diagnostics.map(d => d.path)).toEqual(expect.arrayContaining([
    "requestBody/content/multipart/form-data/encoding/upload/contentType", "requestBody/content/multipart/form-data/encoding/upload/headers",
  ]));
  expect(JSON.stringify(formOf(project))).not.toContain("X-Injected");
  expect(exportForm(project).blocked).toBe(true);
});

import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { expect, it } from "vitest";
import { createProjectSnapshot } from "../../src/assets/snapshot.js";
import type { HttpRequest, RequestBody, SchemaNode } from "../../src/contract/model.js";
import { createHttpClient } from "../../src/http/client.js";
import { captureRequestFiles } from "../../src/http/files.js";
import { parseContractOpenapi } from "../../src/import/contractOpenapi.js";
import { materializeRequest } from "../../src/request/materialize.js";
import { decodeContractProjectFiles, encodeContractProjectFiles } from "../../src/storage/contractFiles.js";
import { adoptContractRows, planContractTests } from "../../src/testing/contractPlan.js";

const amount = { kind: "scalar", type: "integer", minimum: 1, maximum: 5 } as const;
const text = { kind: "scalar", type: "string" } as const;
const field = (name: string, value: string) => ({ id: randomUUID(), name, value, enabled: true });
const file = (path = "package.json") => ({
  kind: "file" as const, id: randomUUID(), name: "upload", file: { path }, enabled: true,
  filename: "example.json", contentType: "application/json",
});

function form(kind: "urlencoded" | "multipart"): RequestBody {
  const schema: SchemaNode = { kind: "object", properties: {
    qty: amount, note: text, tag: text, other: text, status: { ...text, minLength: 2, maxLength: 6, enum: ["OK", "FAIL"] },
    ...(kind === "multipart" ? { upload: text } : {}),
  }, required: ["qty"], additionalProperties: false };
  const fields = [field("note", "中文 + 1.00"), field("qty", "001"), field("tag", "one"), field("tag", ""),
    { ...field("other", "ignored"), enabled: false }, field("status", "OK")];
  return kind === "urlencoded" ? { kind, fields, schema }
    : { kind, entries: [...fields.map(f => ({ ...f, kind: "text" as const })), file()], schema };
}

function fixture(body: RequestBody) {
  const parameters = ["path", "query", "header", "cookie"].map((location, index) => ({
    name: ["id", "count", "X-Test", "step"][index], in: location, required: true, schema: { type: "integer", minimum: 1, maximum: 5 },
  }));
  const post = { parameters, responses: { 200: { description: "OK" } } };
  const { project } = parseContractOpenapi({ openapi: "3.1.0", paths: { "/orders/{id}": { post } } });
  const api = project.collections[0].apis[0];
  const request = api.contract.request as HttpRequest;
  request.pathParams[0].value = "003";
  request.query[0].value = "2";
  request.headers[0].value = "3";
  request.cookies[0].value = "4";
  request.body = body;
  return { project, api, request };
}

const variants: RequestBody[] = [
  { kind: "none" }, { kind: "json", schema: amount, content: "3" },
  { kind: "xml", content: "<root>中文</root>" }, { kind: "text", content: "中文\n + " },
  { kind: "graphql", query: "query Test { orders }", variables: "{ }", operationName: "Test" },
  form("urlencoded"), form("multipart"), { kind: "binary", contentType: "application/json", file: { path: "package.json" } },
];

it("does not seed untouched optional inputs or mutate a Cookie parameter hidden by an explicit header", () => {
  const { api, request } = fixture({ kind: "text", content: "payload" });
  const sort = { kind: "inline", name: "sort", id: randomUUID(), enabled: true, schema: amount, required: false, description: "" } as const;
  request.query.push(sort);
  request.headers.push({ ...sort, name: "CoOkIe", id: randomUUID(), value: "origin=fixed", schema: text });
  const plan = planContractTests(api);
  expect(plan.rows.find(row => row.field === "query.count" && row.rule === "above")?.request.query[1]).toEqual(sort);
  expect(plan.rows.some(row => row.field === "cookies.step")).toBe(false);
  expect(plan.issues).toContain("transport · cookies.step");
});

it("never labels dot-segment seeds as usable or copies invalid paths into sibling candidates", () => {
  const { api, request } = fixture({ kind: "text", content: "payload" });
  Object.assign(request.pathParams[0], { schema: { ...text, enum: [".."] }, value: ".." });
  const plan = planContractTests(api);
  expect(plan.rows).toEqual([]);
  expect(plan.issues).toContain("transport · pathParams.id");
});

it.each(variants)("keeps $kind content and untouched parameters in adopted single-field requests", body => {
  const { api, request } = fixture(body);
  const before = structuredClone(api);
  const { rows } = planContractTests(api);
  for (const [group, name] of [["pathParams", "id"], ["query", "count"], ["headers", "X-Test"], ["cookies", "step"]] as const) {
    for (const [rule, value] of [["minimum", "1"], ["above", "6"]]) {
      const row = rows.find(item => item.field === group + "." + name && item.rule === rule);
      expect(row).toBeDefined();
      const expected = structuredClone(request);
      expected[group][0].value = value;
      const adopted = adoptContractRows([row!], randomUUID);
      expect(adopted).toMatchObject([{ requestOverride: expected, assertions: [] }]);
    }
  }
  expect(api).toEqual(before);
});

it("reports unsafe file references and preserves templated data without creating mutations of it", () => {
  for (const body of [
    { kind: "binary", contentType: "application/octet-stream", file: { path: "" } },
    { kind: "multipart", entries: [file("")] },
  ] as const) {
    const plan = planContractTests(fixture({ ...body } as RequestBody).api);
    expect(plan.rows).toEqual([]);
    expect(plan.issues).toContain("fileMissing · " + (body.kind === "binary" ? "body" : "body.upload"));
  }
  const body: RequestBody = { kind: "urlencoded", fields: [field("qty", "{{input}}"), field("token", "sensitive")],
    schema: { kind: "object", properties: { qty: amount, token: text }, required: [], additionalProperties: false } };
  const plan = planContractTests(fixture(body).api);
  expect(plan.issues).toEqual(expect.arrayContaining(["protected · body.qty", "protected · body.token"]));
  expect(plan.rows.some(row => row.field === "query.count")).toBe(true);
  expect(plan.rows.every(row => !row.field.startsWith("body"))).toBe(true);
  expect(plan.rows[0].request.body).toEqual(body);
  const plain = planContractTests(fixture({ kind: "text", content: "{{raw}}" }).api);
  expect(plain.issues).toContain("protected · text/plain");
});

it("runs plain text constraints with original media and distinguishes an empty string from no body", async () => {
  const { project, api, request } = fixture({ kind: "text", mediaType: "text/custom", content: "中文\n行", required: true,
    schema: { ...text, minLength: 2, maxLength: 5, pattern: "^[中文行\\n]+$" } });
  const received: { content: string; type?: string }[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    received.push({ content: Buffer.concat(chunks).toString(), type: req.headers["content-type"] });
    res.end("ok");
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const client = createHttpClient();
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw Error("Missing local receiver");
    request.baseUrl = "http://127.0.0.1:" + address.port;
    const rows = planContractTests(api).rows.filter(row => row.field === "body");
    expect(rows.map(row => row.rule)).toEqual(expect.arrayContaining(["minimum", "maximum", "minLength", "maxLength", "pattern", "empty", "missing"]));
    expect(rows.filter(row => row.rule === "pattern").every(row => row.reason === "pattern")).toBe(true);
    const selected = ["minimum", "empty", "missing"].map(rule => rows.find(row => row.rule === rule)!);
    const cases = adoptContractRows(selected, randomUUID);
    const context = createProjectSnapshot(project).context;
    for (const effective of [request, ...cases.map(entry => entry.requestOverride!)]) {
      const actual = materializeRequest(api.contract, context, {
        globals: project.globals, resolve: value => value, credentials: { versions: {}, resolve: () => "" },
      }, effective);
      await client.execute(actual, { connectTimeoutMs: 2000, totalTimeoutMs: 3000 });
    }
    expect(received).toEqual([{ content: "中文\n行", type: "text/custom" }, { content: "中中", type: "text/custom" },
      { content: "", type: "text/custom" }, { content: "", type: undefined }]);
  } finally {
    await client.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

it("checks plain text enums without inventing JSON or numeric payloads", () => {
  const { api } = fixture({ kind: "text", content: "paid", schema: { ...text, enum: ["paid", "other"] } });
  const rows = planContractTests(api).rows.filter(row => row.field === "body");
  expect(rows).toContainEqual(expect.objectContaining({ rule: "outside", valid: false, reason: "enum" }));
  expect(rows.every(row => row.request.body.kind === "text" && typeof row.input === "string")).toBe(true);
});

it.each(["urlencoded", "multipart"] as const)("sends %s adopted boundaries, omissions and repeated original values after saving and reopening", async kind => {
  const { api, project, request } = fixture(form(kind));
  const received: { path?: string; body: string; type?: string }[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    received.push({ path: req.url, body: Buffer.concat(chunks).toString(), type: req.headers["content-type"] });
    res.end("ok");
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const client = createHttpClient();
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw Error("Missing local receiver");
    request.baseUrl = "http://127.0.0.1:" + address.port;
    project.globals.body = [{ key: "qty", value: "2", enabled: true }, { key: "extra", value: "added", enabled: true }];
    const before = structuredClone(request);
    const plan = planContractTests(api);
    expect(plan.issues).toContain("duplicate · body.tag");
    expect(plan.rows.some(row => row.field === "body.tag")).toBe(false);
    const status = plan.rows.filter(row => row.field === "body.status");
    expect(status.map(row => row.rule)).toEqual(expect.arrayContaining(["minLength", "maxLength", "enum", "outside"]));
    const selected = plan.rows.filter(row => row.field === "body.qty" && ["minimum", "maximum", "below", "above", "empty", "missing"].includes(row.rule));
    expect(selected.map(row => [row.rule, row.valid])).toEqual(expect.arrayContaining([
      ["minimum", true], ["maximum", true], ["below", false], ["above", false], ["empty", false], ["missing", false],
    ]));
    api.cases = adoptContractRows(selected, randomUUID);
    const saved = await decodeContractProjectFiles(encodeContractProjectFiles(project).files);
    expect(saved.problems).toEqual([]);
    const restored = saved.project!.collections[0].apis[0];
    expect(restored.contract.request).toEqual(before);
    expect(restored.cases.every(entry => entry.assertions.length === 0)).toBe(true);
    expect(planContractTests(restored).rows.filter(row => row.duplicate)).toHaveLength(6);
    expect(received).toHaveLength(0);
    const context = createProjectSnapshot(saved.project!).context;
    for (const effective of [before, ...restored.cases.map(entry => entry.requestOverride!)]) {
      const actual = materializeRequest(restored.contract, context, {
        globals: project.globals, resolve: value => value, credentials: { versions: {}, resolve: () => "" },
      }, effective);
      const files = await captureRequestFiles(actual, { workspaceRoot: process.cwd(), uploadLimitBytes: 32768 });
      try {
        await client.execute(actual, { connectTimeoutMs: 2000, totalTimeoutMs: 3000, runtime: { files } });
      } finally { await files.close(); }
    }
    expect(received).toHaveLength(7);
    const quantities: Record<string, string | undefined> = { minimum: "1", maximum: "5", below: "0", above: "6", empty: "", missing: undefined };
    received.forEach(({ path, body, type }, index) => {
      const qty = index ? quantities[selected[index - 1].rule] : "001";
      expect(path).toBe("/orders/003?count=2");
      const expected = [["note", "中文 + 1.00"], ...(qty === undefined ? [] : [["qty", qty]]), ["tag", "one"], ["tag", ""], ["status", "OK"]];
      if (kind === "urlencoded") {
        expect(type).toBe("application/x-www-form-urlencoded");
        expect([...new URLSearchParams(body)]).toEqual([...expected, ["extra", "added"]]);
      } else {
        expect(type).toMatch(/^multipart\/form-data; boundary=/);
        const entries = [...body.matchAll(/name="([^"]+)"\r\n\r\n([^\r]*)\r\n/g)].map(match => match.slice(1));
        expect(entries).toEqual(expected);
        expect(body).toContain('name="upload"; filename="example.json"\r\nContent-Type: application/json\r\n\r\n{');
      }
    });
  } finally {
    await client.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

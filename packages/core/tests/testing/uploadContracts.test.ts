import { BinaryUploadConstraintsSchema, UploadConstraintsSchema } from "../../src/contract/upload.js";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { expect, it } from "vitest";
import { createProjectSnapshot } from "../../src/assets/snapshot.js";
import { RequestBodySchema, type HttpRequest, type RequestBody } from "../../src/contract/model.js";
import { exportOpenapi } from "../../src/design/openapi.js";
import { prepareHttpBody } from "../../src/http/body.js";
import { createHttpClient } from "../../src/http/client.js";
import { captureRequestFiles } from "../../src/http/files.js";
import { parseContractOpenapi } from "../../src/import/contractOpenapi.js";
import { materializeRequest } from "../../src/request/materialize.js";
import { decodeContractProjectFiles, encodeContractProjectFiles } from "../../src/storage/contractFiles.js";
import { adoptContractRows, planContractTests } from "../../src/testing/contractPlan.js";

const upload = { minBytes: 2, maxBytes: 5, extensions: [".png"], mediaTypes: ["image/png"] };
const binary = { kind: "binary" as const, file: { path: "" }, contentType: "application/octet-stream", upload };
const part = (name = "icon") => ({ kind: "file" as const, id: randomUUID(), name, file: { path: "" }, enabled: true,
  upload: { ...upload, minFiles: 2, maxFiles: 3 } });
const multipart = () => ({ kind: "multipart" as const, entries: [
  { kind: "text" as const, id: randomUUID(), name: "title", value: "原文", enabled: true }, part(), part(),
], schema: { kind: "object" as const, properties: { title: { kind: "scalar" as const, type: "string" as const },
  icon: { kind: "scalar" as const, type: "string" as const } }, required: ["icon"], additionalProperties: false } });

function fixture(body: RequestBody) {
  const post = { responses: { 200: { description: "OK" } } };
  const { project } = parseContractOpenapi({ openapi: "3.1.0", paths: { "/files": { post } } });
  const api = project.collections[0].apis[0];
  const request = api.contract.request as HttpRequest;
  request.body = body;
  return { project, api, request };
}

it("accepts only bounded path-free samples and consistent business rules, never binary file counts", () => {
  for (const body of [binary, multipart(), { ...binary, file: { path: "", sampleBytes: 0 } }]) {
    expect(RequestBodySchema.parse(body)).toEqual(body);
  }
  for (const file of [{ path: "secret", sampleBytes: 3 }, { path: "", sampleBytes: -1 },
    { path: "", sampleBytes: 1.1 }, { path: "", sampleBytes: 1048577 }]) {
    expect(RequestBodySchema.safeParse({ ...binary, file }).success).toBe(false);
  }
  expect(BinaryUploadConstraintsSchema.safeParse({ minBytes: 10, maxBytes: 1 }).success).toBe(false);
  expect(UploadConstraintsSchema.safeParse({ minFiles: 2, maxFiles: 1 }).success).toBe(false);
  for (const rules of [{ minFiles: 1 }, { extensions: ["../a"] },
    { mediaTypes: ["image/png\r\nX: y"] }, { minBytes: 0.5 }]) {
    expect(RequestBodySchema.safeParse({ ...binary, upload: rules }).success).toBe(false);
  }
});

it("blocks an invalid file media type even if a sample could replace the unbound part", () => {
  const entry = { ...part(), contentType: "not-a-media" };
  const body = { kind: "multipart" as const, entries: [entry] };
  const plan = planContractTests(fixture(body).api);
  expect(() => prepareHttpBody({ protocol:"http", method:"POST", url:"http://localhost", query:[], headers:{"Content-Type":"invalid"},
    auth:{kind:"none"}, body:binary }, { budget:{uploadedFileBytes:0,limitBytes:1024} })).toThrow(/media type/i);
  expect(plan.issues).toContain("transport · body.icon");
  expect(plan.rows).toHaveLength(0);
  expect(() => prepareHttpBody({ protocol:"http", method:"POST", url:"http://localhost", query:[], headers:{},
    auth:{kind:"none"}, body }, { budget:{uploadedFileBytes:0,limitBytes:1024} })).toThrow(/media type/i);
});

it.each(["3.0", "3.1"] as const)("reports lossy XML paths instead of exporting fictitious JSON properties for %s", version => {
  const path = "/{urn:orders}order/@qty";
  const { project } = fixture({ kind:"xml", content:'<order xmlns="urn:orders" qty="2"/>', schema:{
    kind:"object", required:[], properties:{[path]:{kind:"scalar",type:"integer"}}, additionalProperties:true,
  }});
  for (const allowLossy of [false, true]) {
    const result = exportOpenapi(createProjectSnapshot(project), {kind:"project"}, {version,allowLossy});
    expect(result.diagnostics.some(d => d.code==="OPENAPI_XML_PATHS_OMITTED")).toBe(true);
    expect(result.blocked).toBe(!allowLossy);
    expect(JSON.stringify(result.document)).not.toContain(path);
  }
});

it("enforces sample count, aggregate size, real path and replay identity even without schema parsing", async () => {
  const capture = (files: { path: string; sampleBytes?: number }[], uploadLimitBytes = 2000000) =>
    captureRequestFiles({ protocol: "http", body: { kind: "multipart", entries: files.map(file => ({ ...part(), file })) } }, { uploadLimitBytes });
  const sample = (sampleBytes: number) => ({ path: "", sampleBytes });
  for (const files of [[{ path: "package.json", sampleBytes: 1 }], [sample(-1)], [sample(1), { path: "package.json" }]]) {
    await expect(capture(files)).rejects.toMatchObject({ code: "UPLOAD_FILE_PATH_INVALID" });
  }
  for (const files of [Array.from({ length: 9 }, () => sample(0)), [sample(1048576), sample(1)]]) {
    await expect(capture(files)).rejects.toMatchObject({ code: "UPLOAD_LIMIT_EXCEEDED" });
  }
  await expect(capture([sample(3), sample(3)], 5)).rejects.toMatchObject({ code: "UPLOAD_LIMIT_EXCEEDED" });
  await expect(capture([{ path: "package.json" }])).rejects.toMatchObject({ code: "UPLOAD_WORKSPACE_ROOT_REQUIRED" });
  const file = sample(4);
  const owner = await capture([file]);
  try {
    const runtime = { protocol: "http" as const, body: { kind: "multipart" as const, entries: [{ ...part(), file: sample(5) }] } };
    await expect(owner.borrow(runtime, 100)).rejects.toMatchObject({ code: "FILE_SOURCE_CHANGED" });
    file.sampleBytes = 1;
    expect(() => owner.get(file)).toThrow();
  } finally { await owner.close(); }
});

it("does not use the original file for a synthetic sibling, silently change another field, or allocate unbounded samples", () => {
  const mixed = fixture({ kind: "multipart", entries: [part(), { ...part("other"), file: { path: "package.json" } }] });
  const plan = planContractTests(mixed.api);
  expect(plan.issues).toContain("mixedFiles · body.icon");
  expect(plan.rows.some(row => JSON.stringify(row.request.body).includes("sampleBytes"))).toBe(false);
  const large = fixture({ ...binary, upload: { minBytes: 2048000 } });
  expect(planContractTests(large.api).issues).toContain("limit · body");
});

it.each([binary, multipart()])("sends adopted $kind samples with exact bytes and media through the real client after reopening", async body => {
  const { project, api, request } = fixture(body);
  const received: { type?: string; bytes: Buffer }[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    received.push({ type: req.headers["content-type"], bytes: Buffer.concat(chunks) });
    res.end("ok");
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const client = createHttpClient();
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw Error("Missing local receiver");
    request.baseUrl = "http://127.0.0.1:" + address.port;
    const before = structuredClone(request);
    const plan = planContractTests(api);
    const rows = plan.rows.filter(row => row.field === (body.kind === "binary" ? "body" : "body.icon"));
    const expected = ["minBytes", "maxBytes", "belowBytes", "aboveBytes", "emptyFile", "mediaType",
      ...(body.kind === "binary" ? [] : ["extension", "missing", "belowFiles", "maxFiles", "aboveFiles"])];
    expect(rows.map(row => row.rule)).toEqual(expect.arrayContaining(expected));
    expect(rows.filter(row => row.valid).map(row => row.rule).sort()).toEqual(body.kind === "binary"
      ? ["maxBytes", "minBytes"] : ["maxBytes", "maxFiles", "minBytes"]);
    api.cases = adoptContractRows(rows, randomUUID);
    const saved = await decodeContractProjectFiles(encodeContractProjectFiles(project).files);
    expect(saved.problems).toEqual([]);
    const restored = saved.project!.collections[0].apis[0];
    expect(restored.contract.request).toEqual(before);
    expect(planContractTests(restored).rows.filter(row => row.duplicate)).toHaveLength(rows.length);
    const context = createProjectSnapshot(saved.project!).context;
    expect(received).toHaveLength(0);
    for (const entry of restored.cases) {
      const actual = materializeRequest(restored.contract, context, {
        globals: project.globals, resolve: value => value, credentials: { versions: {}, resolve: () => "" },
      }, entry.requestOverride!);
      const files = await captureRequestFiles(actual, { uploadLimitBytes: 2048 });
      try {
        await client.execute(actual, { connectTimeoutMs: 2000, totalTimeoutMs: 3000, runtime: { files } });
      } finally { await files.close(); }
    }
    expect(received).toHaveLength(rows.length);
    for (const [index, { bytes, type }] of received.entries()) {
      const rule = rows[index].rule;
      const size = ({ minBytes: 2, maxBytes: 5, belowBytes: 1, aboveBytes: 6, emptyFile: 0 } as Record<string, number>)[rule] ?? 2;
      if (body.kind === "binary") {
        expect(bytes).toEqual(Buffer.alloc(size));
        expect(type === "image/png").toBe(rule !== "mediaType");
      } else {
        expect(type).toMatch(/^multipart\/form-data; boundary=/);
        expect(bytes.toString()).toContain('name="title"\r\n\r\n原文');
        const parts = [...bytes.toString().matchAll(/name="icon"; filename="([^"]+)"\r\nContent-Type: ([^\r]+)\r\n\r\n([^\r]*)\r\n/g)];
        const counts: Record<string, number> = { missing: 0, belowFiles: 1, maxFiles: 3, aboveFiles: 4 };
        expect(parts).toHaveLength(counts[rule] ?? 2);
        for (const [i, [, filename, media, content]] of parts.entries()) {
          expect(filename.endsWith(".png")).toBe(rule !== "extension" || i > 0);
          expect(media === "image/png").toBe(rule !== "mediaType" || i > 0);
          expect(content).toBe("\0".repeat(i === 0 ? size : 2));
        }
      }
    }
  } finally {
    await client.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

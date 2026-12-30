import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { createDefaultRegistry, fileStorage, openapiImporter, type ContractProject } from "@apitern/core";
import { expect, it, vi } from "vitest";
import { perform } from "../src/automation/operations.js";
import { apis } from "../src/automation/catalog.js";
import { transferOperations, workspaceTransfer } from "../src/automation/transfer.js";
import { createMcpSource } from "../src/mcp/source.js";
import { localCaseExecutionFixture, signal } from "./mcp-execution.fixture.js";
import { onlineFixture } from "./mcp-online.fixture.js";

const openapi = (path = "/orders") => JSON.stringify({
  openapi: "3.0.3", info: { title: "Test", version: "1.0.0" }, paths: {
    [path]: { get: { operationId: "getOrder", "x-import-loss": "not represented", responses: { "200": { description: "ok" } } } },
  },
});
const importedCollection = JSON.stringify({ info: { name: "demo", schema: "https://example.test/collection/v2.1" },
  item: [{ name: "example", request: { method: "GET", url: "https://example.invalid/items" } }] });
const acceptance = (preview: any) => ({ proposalId: preview.proposalId, confirmation: preview.confirmation, lossConfirmation: preview.lossConfirmation });
const registry = createDefaultRegistry();
type Fixture = Awaited<ReturnType<typeof localCaseExecutionFixture>>;
function operations(f: Fixture, options = {}) {
  return (name: string, input: Record<string, unknown>) => perform(transferOperations.find(op => op.name === name)!, {
    source: f.source, registry, signal: signal(), remote: false, allowWrite: true, privateRoot: f.privateRoot,
    workspace: f.workspaceRoot, ...options }, { projectId: f.input.projectId }, input) as Promise<any>;
}
it.each(["openapi", "collection-2.1"])("E07 workspace import %s works before any project exists and requires exact loss acceptance", async format => {
  const root = mkdtempSync(join(tmpdir(), "apicc-new-workspace-")), privateRoot = mkdtempSync(join(tmpdir(), "apicc-new-user-"));
  const state = await fileStorage.load(root);
  await fileStorage.save(root, { ...state.workspace, id: randomUUID(), groups: [] }, { expectedRevision: state.revision, deletions: [] });
  const source = await createMcpSource({ workspace: root, registry });
  try {
    const call = (name: string, args: unknown = {}) => workspaceTransfer({ workspace: root, privateRoot, signal: signal(), registry,
      permissions: { read: true, write: true, run: false, stress: false }, remote: false, source }, name, args) as Promise<any>;
    const groups = await call("workspace-groups-list");
    expect(groups.items).toEqual([]);
    const input = { groupName: "imported", projectName: "named project", format, content: format === "openapi" ? openapi() : importedCollection };
    const discarded = await call("workspace-import-preview", input);
    expect(await call("workspace-import-discard", { proposalId: discarded.proposalId })).toMatchObject({ status: "discarded" });
    await expect(call("workspace-import-apply", acceptance(discarded))).rejects.toThrow("transfer-unavailable");
    const draft = await call("workspace-import-preview", input);
    expect(await source.projects(signal())).toEqual([]);
    if (format === "openapi") {
      expect(draft.requiresLossConfirmation).toBe(true);
      await expect(call("workspace-import-apply", { ...acceptance(draft), lossConfirmation: undefined })).rejects.toThrow("import-loss-confirmation");
    }
    expect(await source.projects(signal())).toEqual([]);
    const applied = await call("workspace-import-apply", acceptance(draft));
    expect(applied.status).toBe("applied");
    expect(await source.projects(signal())).toMatchObject([{ name: "named project", groupId: applied.groupId, projectId: applied.projectId }]);
    await expect(call("workspace-import-apply", acceptance(draft))).rejects.toThrow();
    expect(await source.projects(signal())).toHaveLength(1);
  } finally { await source.close(); rmSync(root, { recursive: true, force: true }); rmSync(privateRoot, { recursive: true, force: true }); }
});

// Real workspace imports, previews and bounded artifact reads contend for the filesystem on Windows.
it("E07 merge never overwrites by accident and rejects a stale or cross-project preview", { timeout: 30_000 }, async () => {
  const f = await localCaseExecutionFixture(), other = await localCaseExecutionFixture();
  try {
    const call = operations(f), original = await f.source.readProject(f.input.projectId, signal());
    const input = { revision: original.revision, format: "openapi", collectionId: original.snapshot.project.collections[0]!.id, policy: "skip" };
    await expect(call("import-preview", { ...input, content: "not a source" })).rejects.toThrow("import-invalid");
    const skipped = await call("import-preview", { ...input, content: openapi("/saved-case") });
    expect(skipped).toMatchObject({ status: "unchanged", summary: { skipped: 1 } });
    const draft = await call("import-preview", { ...input, content: openapi() });
    const old = await call("import-preview", { ...input, content: openapi("/other") });
    await expect(operations(other, { privateRoot: f.privateRoot })("import-apply", acceptance(draft))).rejects.toThrow("transfer-unavailable");
    await expect(call("import-apply", { ...acceptance(draft), lossConfirmation: "no" })).rejects.toThrow("import-loss-confirmation");
    expect((await f.source.readProject(f.input.projectId, signal())).revision).toBe(original.revision);
    expect(await call("import-apply", acceptance(draft))).toMatchObject({ status: "applied" });
    await expect(call("import-apply", acceptance(old))).rejects.toThrow("import-conflict");
    const reloaded = await f.source.readProject(f.input.projectId, signal());
    expect(Array.from(apis(reloaded)).map(({ api }) => api.contract.request.path).sort()).toEqual(["/orders", "/saved-case"]);
    expect((await f.source.listRuns(f.input.projectId, {}, signal())).items).toHaveLength(0);
    expect(f.requests).toHaveLength(0);
  } finally { await other.close(); await f.close(); }
});

function fixture(project: ContractProject) {
  const api = project.collections[0]!.apis[0]!;
  api.contract.metadata.description = "test " + "C:\\Users\\private\\key.json" + " Bearer PRIVATE_DEMO";
}
it("E07 exports the selected definition without secrets, bounded artifact reads cannot outlive scope, revocation or expiry", { timeout: 30_000 }, async () => {
  const f = await localCaseExecutionFixture({ configureProject: fixture }), other = await localCaseExecutionFixture();
  const call = operations(f);
  try {
    const before = await f.source.readProject(f.input.projectId, signal());
    const { apiPath } = Array.from(apis(before))[0]!;
    for (const format of ["openapi-3.0", "openapi-3.1", "markdown", "html", "design"]) {
      const result = await call("export-project", { format, allowLossy: true, revision: before.revision, ...(format === "design" && { apiPath }) });
      expect(result).toMatchObject({ status: "ready", format, byteLength: expect.any(Number) });
      const chunks: Buffer[] = [];
      let offset: number | undefined = 0;
      do {
        const read: any = await call("artifact-read", { artifactId: result.artifactId, offset, limit: 1024 });
        chunks.push(Buffer.from(read.contentBase64, "base64"));
        offset = read.nextOffset;
      } while (offset !== undefined);
      const bytes = Buffer.concat(chunks), content = bytes.toString("utf8");
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(result.digest);
      expect(content).not.toMatch(/PRIVATE_DEMO|Users.+private|key\.json/);
      expect(content).toContain("/saved-case");
      if (format.startsWith("openapi")) {
        expect(JSON.parse(content).openapi.startsWith(format.slice(8))).toBe(true);
        expect(openapiImporter.parse(content).project.collections).toHaveLength(1);
      }
      if (format === "design") { expect(content).toContain(apiPath); expect(content).toContain("用例"); }
      const query = { artifactId: result.artifactId };
      await expect(operations(other, { privateRoot: f.privateRoot })("artifact-read", query)).rejects.toThrow("transfer-unavailable");
      await expect(call("artifact-read", { ...query, path: "host-file" })).rejects.toThrow();
      expect(await call("artifact-revoke", query)).toMatchObject({ status: "revoked" });
      await expect(call("artifact-read", query)).rejects.toThrow("transfer-unavailable");
    }
    const { artifactId } = await call("export-project", { format: "markdown" });
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(Date.now() + 3600000);
    await expect(call("artifact-read", { artifactId })).rejects.toThrow("transfer-unavailable");
    expect(f.requests).toHaveLength(0);
  } finally { vi.useRealTimers(); await other.close(); await f.close(); }
});

it("I02-18..20 revoke only an explicit, bounded selection from the same project and roll back mixed selections", async () => {
  const f = await localCaseExecutionFixture(), other = await localCaseExecutionFixture();
  const a = operations(f), b = operations(other, { privateRoot: f.privateRoot });
  const file = async (call: typeof a) => (await call("export-project", { format: "markdown" })).artifactId as string;
  try {
    const first = await file(a), second = await file(a), keep = await file(a), different = await file(b);
    for (const bad of [{}, { artifactIds: [] }, { artifactIds: [first, first] },
      { artifactIds: Array.from({ length: 33 }, () => randomUUID()) }, { artifactId: first, artifactIds: [second] }]) {
      await expect(a("artifact-revoke", bad)).rejects.toThrow();
    }
    await expect(a("artifact-revoke", { artifactIds: [first, different] })).rejects.toThrow("transfer-unavailable");
    expect(await a("artifact-revoke", { artifactIds: [first, second] })).toEqual({ status: "revoked", count: 2 });
    for (const artifactId of [first, second])
      await expect(a("artifact-read", { artifactId })).rejects.toThrow("transfer-unavailable");
    await expect(a("artifact-revoke", { artifactIds: [keep, first] })).rejects.toThrow("transfer-unavailable");
    expect(await a("artifact-read", { artifactId: keep })).toMatchObject({ artifactId: keep });
    expect(await b("artifact-read", { artifactId: different })).toMatchObject({ artifactId: different });
    expect(await b("artifact-revoke", { artifactId: different })).toEqual({ status: "revoked", artifactId: different });
    expect(f.requests).toHaveLength(0);expect(other.requests).toHaveLength(0);
  } finally { await other.close(); await f.close(); }
});

it("F04 CLI-only generated client derives from public OpenAPI, compiles independently and calls the selected route", async () => {
  const f = await localCaseExecutionFixture(); f.release();
  try {
    const input = { allowLossy: true };
    await expect(operations(f)("generate-client", input)).rejects.toThrow("operation-forbidden");
    const files = new Map<string, Uint8Array>(), call = operations(f, { cli: true,
      writeArtifact: async (file: string, bytes: Uint8Array) => { files.set(file, bytes); } });
    const exported = await call("export-project", { format: "openapi-3.1", ...input });
    const output = await call("generate-client", input);
    expect(output.sourceDigest).toBe(exported.digest);
    const file = join(f.privateRoot, "client.ts");
    writeFileSync(file, files.get(output.fileName)!);
    execFileSync(process.execPath, [createRequire(import.meta.url).resolve("typescript/bin/tsc"), "--strict", "--target", "ES2022",
      "--lib", "ES2022,DOM", "--module", "ES2022", "--skipLibCheck", file], { cwd: f.privateRoot, windowsHide: true });
    const { request } = await import(pathToFileURL(join(f.privateRoot, "client.js")).href);
    const response = await request(f.baseUrl, "GET /saved-case");
    expect(response.ok).toBe(true);
    expect(f.requests).toEqual([{ method: "GET", url: "/saved-case" }]);
    expect((await f.source.listRuns(f.input.projectId, {}, signal())).items).toHaveLength(0);
  } finally { await f.close(); }
}, 30000);

it("E07 online import writes exactly one delta, verifies new assets and keeps private defaults out of exports", async () => {
  const f = await onlineFixture();
  const sent: unknown[] = [];
  const source = await createMcpSource({ ...f.deps, onlineProfile: "online-member", mcpFetch: async (url, init) => {
    if (init?.method !== "PUT") return f.deps.mcpFetch!(url, init);
    const delta = JSON.parse(String(init.body));
    sent.push({ url: String(url), delta });
    for (const { path, content } of delta.changes) {
      const current = f.assets.files.find(row => row.path === path);
      const item = { path, content, size: Buffer.byteLength(content), hash: createHash("sha256").update(content).digest("hex"), version: "2" };
      if (current) Object.assign(current, item);
      else f.assets.files.push(item);
    }
    f.assets.version = "2";
    return Response.json(f.assets);
  } });
  const opts = { source, privateRoot: f.home, registry, allowWrite: true, signal: signal(), remote: false };
  const call = (name: string, raw: unknown) => perform(transferOperations.find(op => op.name === name)!, opts, { projectId: "3" }, raw) as Promise<any>;
  try {
    const before = await source.readProject("3", signal());
    const draft = await call("import-preview", { format: "openapi", content: openapi("/new-item"), collectionId: before.snapshot.project.collections[0]!.id,
      revision: before.revision, policy: "skip" });
    expect(sent).toEqual([]);
    expect(JSON.stringify(draft)).not.toContain("ONLINE_DEFAULT_BODY");
    const result = await call("import-apply", acceptance(draft));
    expect(result).toMatchObject({ status: "applied", revision: expect.stringMatching(/^2:/) });
    expect(sent).toMatchObject([{ url: "https://service.example/api/v1/workspaces/1/projects/3/assets",
      delta: { expectedGroupId: "2", expectedVersion: "1", deletes: [] } }]);
    await expect(call("import-apply", acceptance(draft))).rejects.toThrow("transfer-unavailable");
    expect(sent).toHaveLength(1);
    const after = await source.readProject("3", signal());
    expect(Array.from(apis(after)).map(row => row.api.contract.request.path).sort()).toEqual(["/new-item", "/orders"]);
    for (const format of ["markdown", "openapi-3.1"]) {
      const exported = await call("export-project", { revision: result.revision, format, allowLossy: true });
      expect(exported.diagnosticCount).toBeGreaterThan(0);
      expect(exported.status).toBe("ready");
      if (format === "markdown") expect(exported.diagnostics).toContainEqual(expect.objectContaining({ code: "EXPORT_RUNTIME_VALUES_OMITTED" }));
      const read = await call("artifact-read", { artifactId: exported.artifactId });
      const contents = Buffer.from(read.contentBase64, "base64").toString("utf8");
      expect(contents).toContain("/new-item");
      expect(contents).not.toContain("ONLINE_DEFAULT_BODY");
    }
  } finally { await source.close(); rmSync(f.home, { recursive: true, force: true }); }
});

it("E07 an API without a declared response produces a documentation warning and blocks a false OpenAPI contract", async () => {
  const f = await localCaseExecutionFixture({ configureProject(project) { project.collections[0]!.apis[0]!.contract.responses = []; } });
  try {
    const call = operations(f);
    for (const format of ["markdown", "html", "openapi-3.0", "openapi-3.1"]) {
      const result = await call("export-project", { format, allowLossy: true });
      if (format.startsWith("openapi")) {
        expect(result.status).toBe("blocked");
        expect(result.artifactId).toBeUndefined();
        expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: "OPENAPI_RESPONSES_REQUIRED" }));
      } else {
        expect(result.status).toBe("ready");
        expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: "EXPORT_RESPONSES_MISSING" }));
      }
    }
  } finally { await f.close(); }
});

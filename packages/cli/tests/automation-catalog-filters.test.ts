import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createDefaultRegistry, encodeContractProjectFiles, fileStorage, WorkflowSchema } from "@apitern/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { expect, it } from "vitest";
import { runCli } from "../src/main.js";
import { describeRuns, runTargetKey } from "../src/automation/runQuery.js";
import { createScopedMcpServer } from "../src/mcp/server.js";
import { createMcpSource } from "../src/mcp/source.js";
import { createPlatform, mcpTransport, type Asset } from "../src/platform/index.js";
import { oid, onlineFixture } from "./mcp-online.fixture.js";

it.each(["local", "online"] as const)("B01/F01 %s filters owned case and suite tags and distinguishes draft workflows without disabling preview", async mode => {
  const fixture = await onlineFixture(); // Only the in-memory member store and synthetic control replies.
  const { project, home, deps } = fixture;
  const previous = process.exitCode;
  const workspace = mkdtempSync(join(home, "workspace-"));
  const collection = project.collections[0]!;
  const api = collection.apis[0]!;
  const saved = api.cases[0]!;
  api.contract.metadata.tags = ["orders", "shared"];
  saved.tags = ["negative", "shared"];
  api.cases.push({ ...saved, id: oid(8), tags: ["positive"] });
  project.suites = [{
    id: oid(9), formatVersion: 1, name: "refunds", tags: ["regression"], reporters: [], failFast: false,
    selection: { kind: "explicit", entries: [{ kind: "case", id: oid(10), collectionId: collection.id,
      folderIds: [], apiId: api.contract.id, caseId: saved.id }] },
  }];
  project.workflows = ["draft", "published", "enabled"].map((status, index) => WorkflowSchema.parse({
    id: oid(11 + index), name: "checkout", status, executionVersion: 2, edges: [],
    nodes: [{ id: "order", kind: "request", apiId: api.contract.id, caseId: saved.id }],
  }));
  project.workflows.push(WorkflowSchema.parse({
    id: oid(14), name: "depends on draft", status: "enabled", executionVersion: 2, edges: [],
    nodes: [{ id: "child", kind: "subflow", workflowId: oid(11) }],
  }));
  project.workflows.push(WorkflowSchema.parse({
    id: oid(17), name: "recursive", status: "enabled", executionVersion: 2, edges: [],
    nodes: [{ id: "self", kind: "subflow", workflowId: oid(17) }],
  }));
  project.suites.push({
    id: oid(15), formatVersion: 1, name: "draft branch", tags: [], reporters: [], failFast: false,
    selection: { kind: "explicit", entries: [{ id: oid(16), kind: "workflow", workflowId: oid(14) }] },
  });
  const registry = createDefaultRegistry();
  const client = new Client({ name: "catalog-filters", version: "1" });
  let server: ReturnType<typeof createScopedMcpServer> | undefined;
  try {
    fixture.assets.files = [...encodeContractProjectFiles(project).files].map(([path, content]) => ({
      path, content, version: "1", hash: createHash("sha256").update(content).digest("hex"), size: Buffer.byteLength(content),
    }));
    await fileStorage.save(workspace, {
      formatVersion: 1, id: oid(1), name: "orders", variables: {},
      groups: [{ id: oid(2), name: "test", projects: [project] }],
    }, { expectedRevision: (await fileStorage.load(workspace)).revision, deletions: [] });
    const initial = (await fileStorage.load(workspace)).revision;
    const source = await createMcpSource({ registry, ...deps,
      ...(mode === "local" ? { workspace } : { onlineProfile: "online-member" }) });
    server = createScopedMcpServer(source, { registry, privateRoot: home });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(a), server.connect(b)]);
    const sdk = createPlatform(mcpTransport(client));
    const { projectRef } = (await sdk.projects()).items[0]!;
    const selected = sdk.project(projectRef);
    async function invoke(...args: string[]) {
      const logs: string[] = [];
      const scope = mode === "local" ? ["--workspace", workspace] : ["--online-profile", "online-member"];
      const code = await runCli(["--no-plugins", "--output", "json", ...scope, "--project", projectRef, ...args],
        registry, line => logs.push(line), { ...deps, loadPlugins: false });
      expect(logs).toHaveLength(1);
      return { code, result: JSON.parse(logs[0]!) };
    }
    async function cli(...args: string[]): Promise<Asset[]> {
      const { code, result } = await invoke(...args);
      expect(code, result.error?.code).toBe(0);
      return result.data.items;
    }
    async function mcp(filter: Record<string, unknown>) {
      const result = await client.callTool({ name: "list-assets", arguments: { projectRef, ...filter } });
      expect(result.isError).toBeFalsy();
      return (result.structuredContent as { data: { items: Asset[] } }).data.items;
    }
    const ownTag = await cli("cases", "list", "--tag", "negative", "--status", "published");
    expect.soft(ownTag).toMatchObject([{ id: saved.id, tags: ["orders", "shared", "negative"] }]);
    expect.soft(await mcp({ kind: "case", tag: "negative" })).toMatchObject([{ id: saved.id }]);
    expect.soft((await selected.list({ kind: "case", tag: "negative" })).items).toMatchObject([{ id: saved.id }]);
    expect((await selected.list({ kind: "case", tag: "orders" })).items).toHaveLength(2);
    expect((await selected.list({ kind: "api", tag: "negative" })).items).toEqual([]);
    expect.soft(await cli("suites", "list", "--tag", "regression")).toMatchObject([{ id: oid(9) }]);
    expect.soft(await mcp({ kind: "suite", tag: "regression" })).toMatchObject([{ id: oid(9) }]);
    expect.soft((await selected.list({ kind: "suite", tag: "regression" })).items).toMatchObject([{ id: oid(9) }]);
    expect.soft(await cli("workflows", "list", "--status", "enabled", "--name", "checkout"))
      .toMatchObject([{ id: oid(13), status: "enabled" }]);
    expect.soft(await mcp({ kind: "workflow", status: "published" })).toMatchObject([{ id: oid(12) }]);
    expect.soft(await mcp({ kind: "workflow", executable: false })).toMatchObject([{ id: oid(11) }, { id: oid(14) }, { id: oid(17) }]);
    expect.soft(await cli("workflows", "list", "--executable")).toMatchObject([{ id: oid(12) }, { id: oid(13) }]);
    expect.soft((await selected.list({ kind: "suite", executable: true })).items).toMatchObject([{ id: oid(9) }]);
    const [nested] = (await selected.list({ kind: "suite", name: "draft branch" })).items;
    expect(await selected.previewPlan("suite", { targetRef: nested!.targetRef!, location: { kind: "local" } }))
      .toMatchObject({ requiresApproval: true, approval: expect.any(String) });
    const drafts = await selected.list({ kind: "workflow", status: "draft" });
    expect(drafts.items).toMatchObject([{ id: oid(11), status: "draft", targetRef: expect.stringMatching(/^target:/) }]);
    const plan = await selected.previewPlan("workflow", {
      targetRef: drafts.items[0]!.targetRef!, location: { kind: "local" },
    });
    expect(plan).toMatchObject({ requiresApproval: true, approval: expect.any(String) });
    const unapproved = await invoke("workflows", "run", drafts.items[0]!.targetRef!, "--location", "local");
    expect(unapproved).toMatchObject({ code: 2, result: { error: { code: "draft_approval_required" } } });
    const snapshot = await source.readProject(mode === "local" ? project.id : "3", new AbortController().signal);
    expect(describeRuns(source, snapshot, [{
      runId: "old-run", state: "ended", projectId: snapshot.projectId,
      targetKey: runTargetKey({ kind: "workflow", workflowId: oid(11) }),
    }])).toMatchObject([{ name: "checkout", nameSource: "current-project" }]);
    expect((await fileStorage.load(workspace)).revision).toBe(initial);
    expect(fixture.requests.filter(r => r.method !== "GET").map(r => new URL(r.url).pathname)).toEqual(["/api/v1/auth/login"]);
  } finally {
    process.exitCode = previous;
    await client.close();
    await server?.close();
    rmSync(home, { recursive: true, force: true });
  }
}, 30000);

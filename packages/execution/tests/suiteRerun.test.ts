import { describe, expect, it, vi } from "vitest";
import { createPluginRegistry, createProjectSnapshot } from "@apitern/core";
import { createContractExecutionProject, contractExecutionIds as ids } from "../../core/tests/helpers/contractExecutionFixtures.js";
import { builtinAssertOperators } from "../../core/src/assert/operators.js";
import { TaskTargetSchema } from "../src/contract/task.js";
import { prepareExecution } from "../src/host/prepare.js";
import { invokeExecution } from "../src/host/invoke.js";

const suiteId = "10000000-0000-4000-8000-000000000091";
const datasetId = "10000000-0000-4000-8000-000000000090";
const entryId = "10000000-0000-4000-8000-000000000092";
const target = { kind: "suite" as const, suiteId, allowDraft: false };
const credentialBindings = { versions: {}, resolve: () => { throw new Error("No credentials"); } };

function fixture() {
  const project = createContractExecutionProject("http://suite.test");
  const folder = project.collections[0]!.folders[0]!.folders[0]!;
  folder.preOperations = []; folder.postOperations = [];
  const asset = folder.apis[0]!;
  asset.contract.request = { protocol: "http", method: "GET", baseUrl: "http://suite.test", path: "/items/{{value}}", pathParams: [], query: [], headers: [], cookies: [], auth: { kind: "none" }, body: { kind: "none" } };
  asset.cases[0]!.preOperations = [];
  asset.cases[0]!.assertions = [{ id: "check-item", target: "bodyJson", op: "eq", path: "$.item", expected: "not-present" }];
  project.datasets = [{ formatVersion: 1, id: datasetId, name: "rows", columns: ["value"], rows: [{ value: "alpha" }, { value: "beta" }] }];
  project.suites = [{ formatVersion: 1, id: suiteId, name: "suite", tags: [], failFast: false, reporters: ["json"], datasetId,
    selection: { kind: "explicit", entries: [{ id: entryId, kind: "case", collectionId: ids.collection,
      folderIds: [ids.outerFolder, ids.innerFolder], apiId: ids.contract, caseId: ids.case }] } }];
  return createProjectSnapshot(project);
}

describe("exact row suite target", () => {
  it("accepts an inherited named environment without changing the outer execution scope", () => {
    const replay={ ...target, datasetId, rerun:{entryId,sourceRunId:suiteId,projectId:ids.project,
      environmentId:"stage", definitionRevision:"d".repeat(64),dataDigest:"sha256:"+"a".repeat(64),suiteRow:1}};
    expect(TaskTargetSchema.parse(replay)).toEqual(replay);
    expect(TaskTargetSchema.safeParse({...replay,rerun:{...replay.rerun,environmentId:""}}).success).toBe(false);
  });
  it("carries the failed beta row across task parsing, host preparation, invocation and report projection", async () => {
    const snapshot = fixture(), seen: string[] = [];
    const registryFactory = vi.fn(() => {
      const registry = createPluginRegistry();
      for (const operator of builtinAssertOperators) registry.registerAssert(operator);
      registry.registerProtocol({ name: "suite-observer", canHandle: () => true, async execute(request) {
        seen.push(request.url);
        return { status: 200, headers: {}, bodyText: JSON.stringify({ item: request.url.split("/").at(-1) }), timeMs: 0 };
      } });
      return Object.assign(registry, { async close() {} });
    });
    const run = (raw: unknown) => invokeExecution(prepareExecution({ snapshot, target: TaskTargetSchema.parse(raw), profile: "no-script" }),
      { credentialBindings }, { registryFactory });
    const original = await run(target);
    if (original.kind !== "suite") throw new Error("Expected suite");
    expect(seen).toEqual(["http://suite.test/items/alpha", "http://suite.test/items/beta"]);
    const suite = original.result.suite!;
    const row = suite.entries!.find(e => e.suiteRow === 1)!;
    expect(row).toMatchObject({ entryId, status: "failed", rerunDigest: expect.stringMatching(/^sha256:[a-f0-9]{64}$/) });
    const rerun = { sourceRunId: suite.suiteRunId, projectId: suite.projectId, definitionRevision: suite.definitionRevision,
      entryId, dataDigest: row.rerunDigest!, environmentId: suite.environmentId, suiteRow: 1 };
    seen.length = 0;
    const replay = await run(JSON.parse(JSON.stringify({ ...target, datasetId, rerun })));
    if (replay.kind !== "suite") throw new Error("Expected replay");
    expect(seen).toEqual(["http://suite.test/items/beta"]);
    expect(replay.result).toMatchObject({ failed: 1, total: 1, cases: [{ row: 1, entryId, suiteRow: 1 }] });
    expect(replay.result.cases[0]!.evidence).toMatchObject({
      identity: { suiteRunId: replay.result.suite!.suiteRunId, entryId, suiteRow: 1, rowIndex: 1 },
      assertions: [{ pass: false, selector: { text: JSON.stringify({ target: "bodyJson", match: "first", path: "$.item" }) }, actual: { text: "beta" }, expected: { text: "not-present" } }],
    });
    expect(replay.result.suite?.suiteRunId).not.toBe(suite.suiteRunId);
    expect(replay.result.suite?.rerun).toEqual(rerun);
    expect(replay.result.suite?.entries?.[0]?.rerunDigest).not.toBe(row.rerunDigest);
    seen.length = 0;
    for (const invalid of [{ suiteRow: -1 }, { suiteRow: 1.5 }, { suiteRow: 10000 }, { suiteRow: null },
      { sourceRunId: "other" }, { dataDigest: "" }, { dataDigest: "sha256:" + "0".repeat(64) }, { extra: true }]) {
      await expect((async () => run({ ...target, rerun: { ...rerun, ...invalid } }))()).rejects.toThrow();
    }
    expect(registryFactory).toHaveBeenCalledTimes(2);
    expect(seen).toEqual([]);
  });
});

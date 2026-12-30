import { expect, it } from "vitest";
import { StressPlanSchema } from "@apitern/core";
import { preflightStressPlan } from "../../src/main/stressPreflight.js";
import { IDS, makeWorkspace } from "./helpers/contract-assets.js";
import { IpcChannel } from "../../src/shared/channels.js";
import { parseIpcArgs } from "../../src/shared/ipc-contract.js";
import { createStressPreloadApi } from "../../src/preload/stressBridge.js";

const scope = { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne };
const plan = StressPlanSchema.parse({ formatVersion: 1, environmentId: IDS.environment,
  target: { kind: "case", collectionId: IDS.secondCollection, apiId: IDS.secondApi, caseId: IDS.sharedCase },
  load: { kind: "constant-vus", vus: 2 }, maxVus: 4, termination: { maxIterations: 9 } });
const fixture = () => makeWorkspace().groups[0]!.projects[0]!;

it("preflights the selected snapshot via a strict IPC, exposing only origins and effective ceilings", async () => {
  const project = fixture();
  project.stressPolicy = { maxConcurrency: 2, maxRps: 5, trustedOrigins: [], deniedOrigins: [] };
  const request = project.collections[1]!.apis[0]!.contract.request;
  request.baseUrl = "https://someone:secret@explicit.test/path?private";
  const api = createStressPreloadApi({ async invoke(channel, ...args) {
    expect(channel).toBe(IpcChannel.StressPreflight);
    expect(parseIpcArgs(IpcChannel.StressPreflight, args)).toEqual([scope, plan]);
    return preflightStressPlan(project, plan, "v1");
  } });
  const result = await api.stressPreflight(scope, plan);
  expect(result).toEqual({ ok: true, revision: "v1", definitionKey: expect.stringMatching(/^[a-f0-9]{64}$/), maxVus: 4, maxRequestConcurrency: 2, maxRps: 5,
    origins: ["https://explicit.test"], dynamic: false });
  expect(() => parseIpcArgs(IpcChannel.StressPreflight, [scope, { ...plan, confirmedTargetOrigins: [] }])).toThrow();
  request.baseUrl = "{{private}}";
  expect(await api.stressPreflight(scope, plan)).toEqual({ ...result, definitionKey: expect.any(String), origins: [], dynamic: true });
  request.baseUrl = "";
  expect(await api.stressPreflight(scope, plan)).toEqual({ ...result, definitionKey: expect.any(String), origins: ["https://second.example.test"] });
});

it("reports unusable environments, deleted cases, lifecycle failures and malformed addresses without raw messages", () => {
  const project = fixture();
  expect(preflightStressPlan(project, { ...plan, environmentId: "bad" }, "v1")).toEqual({ ok: false, reason: "environment" });
  expect(preflightStressPlan(project, { ...plan, lifecycle: { setup: { workflowId: IDS.workflow } } }, "v1"))
    .toMatchObject({ ok: false, reason: "draft", workflowId: IDS.workflow });
  project.workflows[0]!.status = "enabled";
  project.workflows[0]!.nodes = [];
  expect(preflightStressPlan(project, { ...plan, target: { kind: "workflow", workflowId: IDS.workflow } }, "v1"))
    .toMatchObject({ ok: false, reason: "empty" });
  const asset = project.collections[1]!.apis[0]!;
  asset.contract.request.baseUrl = "broken:private";
  expect(preflightStressPlan(project, plan, "v1")).toEqual({ ok: false, reason: "address" });
  asset.cases = [];
  expect(preflightStressPlan(project, plan, "v1")).toEqual({ ok: false, reason: "target" });
});

it('requires all statically known origins before any setup or execution starts', async () => {
  const { authorizeFixedOrigins } = await import('../../src/main/stressPreflight.js');
  const policy = { trustedOrigins: ['https://first.test'], deniedOrigins: [] };
  const targets = ['https://first.test', 'https://second.test'];
  expect(() => authorizeFixedOrigins(targets, policy, [])).toThrow(/second.test/);
  expect(() => authorizeFixedOrigins(targets, policy, ['https://second.test'])).not.toThrow();
});

it("checks an online snapshot through the same strict offline-only IPC without opening a workspace", async () => {
  const project = fixture();
  const scope = { kind: "online-snapshot" as const, revision: "7", project };
  const bridge = createStressPreloadApi({ async invoke(channel, ...args) {
    expect(channel).toBe(IpcChannel.StressPreflight);
    const [input, checked] = parseIpcArgs(IpcChannel.StressPreflight, args);
    if (!("kind" in input)) throw Error("Expected online snapshot");
    return preflightStressPlan(input.project, checked, input.revision);
  } });
  expect(await bridge.stressPreflight(scope, plan)).toMatchObject({ ok: true, revision: "7" });
  expect(() => parseIpcArgs(IpcChannel.StressPreflight, [{ ...scope, confirmedTargetOrigins: [] }, plan])).toThrow();
  expect(await bridge.stressPreflight(scope, { ...plan, environmentId: "missing" })).toMatchObject({ ok: false, reason: "environment" });
});

it("locates an unbound producer in a phased plan without sending raw diagnostics", () => {
  const project = fixture();
  const schedule = { load: { kind: "constant-vus", vus: 1 }, maxVus: 1, delayMs: 0, termination: { maxIterations: 1 } };
  const phased = StressPlanSchema.parse({ ...plan, termination: {}, maxVus: 2, scenarios: [
    { name: "Create", target: plan.target, weight: 1, schedule, keyFlow: { phase: 1, action: "publish", variable: "orderId" } },
    { name: "Delete", target: { kind: "workflow", workflowId: IDS.workflow }, weight: 1, schedule,
      keyFlow: { phase: 2, action: "consume", variable: "orderId" } },
  ] });
  expect(preflightStressPlan(project, phased, "v1")).toEqual({
    ok: false, reason: "key-extract", scenario: "Create", variable: "orderId",
  });
});

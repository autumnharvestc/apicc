import { expect, it } from "vitest";
import { StressPlanSchema } from "@apicc/core";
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
  expect(result).toEqual({ ok: true, revision: "v1", maxVus: 4, maxRequestConcurrency: 2, maxRps: 5,
    origins: ["https://explicit.test"], dynamic: false });
  expect(() => parseIpcArgs(IpcChannel.StressPreflight, [scope, { ...plan, confirmedTargetOrigins: [] }])).toThrow();
  request.baseUrl = "{{private}}";
  expect(await api.stressPreflight(scope, plan)).toEqual({ ...result, origins: [], dynamic: true });
  request.baseUrl = "";
  expect(await api.stressPreflight(scope, plan)).toEqual({ ...result, origins: ["https://second.example.test"] });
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

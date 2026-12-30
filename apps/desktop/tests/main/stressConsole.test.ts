import { expect, it } from "vitest";
import { StressPlanSchema } from "@apitern/core";
import { createSession } from "../../src/main/session.js";
import { createStressController } from "../../src/main/stress.js";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { createDesktopCredentialHost } from "../../src/main/credentials.js";
import { createStressPlanRepository } from "../../src/main/stressPlans.js";
import { listRuns, readScopedStressRun } from "../../src/main/runs.js";
import { IDS, findApi, makeTempRoot, makeWorkspace, persistWorkspace, projectOne, uuid } from "./helpers/contract-assets.js";

it("reopens full trial logs and limited formal samples in scoped local history", async () => {
  const dir = await makeTempRoot("apicc-stress-console-");
  try {
    const workspace = makeWorkspace();
    projectOne(workspace).collections[0]!.preOperations = [];
    const api = findApi(projectOne(workspace), IDS.sharedApi)!;
    api.contract.request.baseUrl = "http://127.0.0.1:1";
    api.contract.request.auth = { kind: "none" };
    api.cases = [{ id: IDS.sharedCase, scope: "base", name: "sample", parameters: {}, assertions: [], postOperations: [],
      preOperations: [{ id: "diagnostic", type: "script", content: 'for (let i = 0; i < 25; i++) console.info("message-" + i); console.warn("password=private-value")' }] }];
    await persistWorkspace(dir.path, workspace);
    const session = createSession();
    await session.open(dir.path);
    const credentials = createDesktopCredentialHost(session);
    const marker = "synthetic-boundary";
    const controller = createStressController(session, { createManagedClient: () => ({
      name: "local", canHandle: () => true, close: async () => {},
      execute: async () => ({ status: 200, headers: {}, bodyText: "{}", timeMs: 1 }),
    }) }, { async prepareRunForRequests(...args) {
      const prepared=await credentials.prepareRunForRequests(...args);
      return { ...prepared, markers:[...prepared.markers,marker] };
    } });
    const projectLocator = { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne };
    const plan = StressPlanSchema.parse({ formatVersion: 1, load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 1 },
      target: { kind: "case", collectionId: IDS.collectionOne, apiId: IDS.sharedApi, caseId: IDS.sharedCase } });
    const saved = createStressPlanRepository(session.root!).save(projectLocator, { name:"Saved console plan", plan });
    const launch = {savedPlanId:saved.id,savedPlanVersion:saved.updatedAt};
    await expect(async()=>controller.run({kind:"plan",plan,root:session.root!,projectLocator,invocationId:uuid(986),...launch,savedPlanVersion:0})).rejects.toThrow("run-launch-preview-changed");
    for (const trial of [true, undefined] as const) {
      const output = await controller.run({ kind: "plan", plan, root: session.root!, projectLocator,
        ...(trial ? {} : launch), trial, invocationId: uuid(trial ? 987 : 988), confirmedTargetOrigins: ["http://127.0.0.1:1"] });
      expect(output.file).toBeTruthy();
      if(!trial) expect(listRuns(join(session.root!, ".apicc","runs")).find(row=>row.file===output.file)).toMatchObject({planId:saved.id, planName:saved.name,planRevision:String(saved.updatedAt)});
      const restored = readScopedStressRun(session.root!, projectLocator, output.file!);
      if (!("formatVersion" in restored)) throw new Error("Expected a plan report");
      expect(restored.load.trial).toBe(trial);
      expect(restored.requests.completed).toBe(1);
      expect(restored.consoleSamples?.samples).toHaveLength(1);
      expect(restored.consoleSamples).toEqual(output.report.consoleSamples);
      const sample = restored.consoleSamples!.samples[0]!;
      expect(sample.entries.some(entry => entry.message === "message-24")).toBe(!!trial);
      if (!trial) expect(sample.omitted).toBeGreaterThan(0);
      expect(JSON.stringify(restored)).not.toContain("private-value");
    }
    const named=createStressPlanRepository(session.root!).save(projectLocator,{name:"Orders "+marker,plan});
    const safe=await controller.run({kind:"plan",plan,root:session.root!,projectLocator,invocationId:uuid(989),
      confirmedTargetOrigins:["http://127.0.0.1:1"],savedPlanId:named.id,savedPlanVersion:named.updatedAt});
    const runs=join(session.root!,".apicc","runs");
    expect(safe.file).toBeTruthy();
    for (const path of [safe.file!,safe.file+".scope"]) expect(readFileSync(join(runs,path),"utf8")).not.toContain(marker);
    expect(listRuns(runs).find(row=>row.file===safe.file)).toMatchObject({
      planId:named.id,planRevision:String(named.updatedAt),planName:"Orders [REDACTED]"});
  } finally { await dir.dispose(); }
});

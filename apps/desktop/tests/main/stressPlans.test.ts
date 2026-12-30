import { cpSync, mkdtempSync, rmSync, readdirSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StressPlanSchema } from "@apitern/core";
import { createStressPlanRepository } from "../../src/main/stressPlans.js";
import { IDS } from "./helpers/contract-assets.js";
const roots: string[] = [];
function temporaryRoot() {
  const root = mkdtempSync(join(tmpdir(), "f6-plans-"));
  roots.push(root);
  return root;
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const scope = { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne };
const plan = StressPlanSchema.parse({ formatVersion: 1, target: { kind: "workflow", workflowId: IDS.workflow }, load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 1 } });
const fault = vi.hoisted(() => ({ replace: false }));
vi.mock("node:fs", async (original) => { const fs = await original<typeof import("node:fs")>(); return { ...fs, renameSync: (...args: Parameters<typeof fs.renameSync>) => { if (fault.replace) throw new Error("interrupted replace"); return fs.renameSync(...args); } }; });
describe("project stress plan repository", () => {
  it("prevents destructive reference checks from silently skipping corrupt plan files", () => {
    const root = temporaryRoot(), repo = createStressPlanRepository(root);
    const saved = repo.save(scope, { name: "Unreadable", plan });
    const folder = join(root, ".apicc", "stress-plans");
    writeFileSync(join(folder, readdirSync(folder)[0]!, saved.id + ".json"), "{");
    expect(repo.list(scope)).toEqual([]);
    expect(() => repo.list(scope, true)).toThrow("无法核对本地压测计划");
  });
  it("rejects stale writes and stale deletes and reopens a copied project independently", () => {
    const root = temporaryRoot(), repo = createStressPlanRepository(root);
    const a = repo.save(scope, { name: "before", plan });
    const baseline = { name: a.name, plan };
    const updated = repo.save(scope, { id: a.id, name: "after", plan, baseline });
    expect(() => repo.save(scope, { id: a.id, name: a.name, plan: { ...plan, warmupMs: 99 }, baseline })).toThrow(/conflict/);
    expect(() => repo.remove(scope, a.id, baseline)).toThrow(/conflict/);
    expect(repo.list(scope)).toEqual([updated]);
    const copy = temporaryRoot();
    cpSync(root, copy, { recursive: true });
    const second = createStressPlanRepository(copy);
    expect(second.list(scope)).toEqual([updated]);
    second.remove(scope, a.id, { name: updated.name, plan });
    expect(second.list(scope)).toEqual([]);
    expect(repo.list(scope)).toEqual([updated]);
  });
  // Returning a synthetic success or hashing projectId alone breaks real reopen/isolation.
  it("reopens saved plans and isolates full scope and actual root", () => {
    const root = temporaryRoot(), repository = createStressPlanRepository(root);
    const saved = repository.save(scope, { name: "nightly", plan }); expect(saved).toMatchObject({ name: "nightly", plan });
    expect(createStressPlanRepository(root).get(scope, saved!.id)).toEqual(saved);
    expect(repository.list({ ...scope, groupId: IDS.groupTwo })).toEqual([]);
    expect(createStressPlanRepository(temporaryRoot()).list(scope)).toEqual([]);
    expect(repository.remove(scope, saved!.id, { name: saved.name, plan })).toEqual(saved); expect(repository.get(scope, saved!.id)).toBeNull();
  });
  it("rejects path IDs and runtime fields, preserving old content when replacement cannot finish", () => {
    const root = temporaryRoot(), repository = createStressPlanRepository(root);
    const saved = repository.save(scope, { name: "old", plan }); expect(saved).not.toBeNull();
    expect(() => repository.get(scope, "../bad")).toThrow();
    expect(() => repository.save(scope, { name: "bad", plan: { ...plan, confirmedTargetOrigins: ["https://example.com"] } as typeof plan })).toThrow();
    const dir = join(root, ".apicc", "stress-plans", readdirSync(join(root, ".apicc", "stress-plans"))[0]!);
    // The old file stays readable after an abandoned write and its random temp cannot become a plan.
    mkdirSync(join(dir, "abandoned.tmp"));
    fault.replace = true;
    try { expect(() => repository.save(scope, { id: saved!.id, baseline: { name: saved.name, plan }, name: "replacement", plan })).toThrow("interrupted replace"); }
    finally { fault.replace = false; }
    expect(repository.list(scope)).toEqual([saved]);
    expect(JSON.parse(readFileSync(join(dir, `${saved!.id}.json`), "utf8"))).toEqual(saved);
  });
});

import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync, renameSync, unlinkSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { SavedStressPlanSchema, type SavedStressPlan } from "@apitern/core";
import { assertStressPlanBaseline } from "../shared/stressPlanBaseline.js";
import { StressPlanSaveInputSchema, type StressPlanBaseline } from "../shared/types.js";
import { ProjectLocatorSchema, type ProjectLocator } from "../shared/locations.js";
import { workflowUsages } from "../shared/workflowUsages.js";
import type { WorkflowSummary } from "../shared/types.js";

/** Only library IDs can be opened through the local stress IPC. A workspace can also
 * carry project definitions, including originals of copies with a different local ID. */
export function localWorkflowUsages(project: Parameters<typeof workflowUsages>[0], plans: SavedStressPlan[]) {
  const sources = project.stressPlans ?? [];
  // Reserve exact IDs before matching imported copies. A single local plan can
  // represent only one definition, even when several names and plans coincide.
  const remaining = new Map(plans.map(p => [p.id, p]));
  const matches = new Map<string, SavedStressPlan>();
  for (const source of sources) {
    const plan = remaining.get(source.id);
    if (plan && plan.name === source.name && isDeepStrictEqual(plan.plan, source.plan)) {
      matches.set(source.id, plan);
      remaining.delete(plan.id);
    }
  }
  for (const source of sources) {
    if (matches.has(source.id)) continue;
    for (const plan of remaining.values()) {
      if (plan.name !== source.name || !isDeepStrictEqual(plan.plan, source.plan)) continue;
      matches.set(source.id, plan);
      remaining.delete(plan.id);
      break;
    }
  }
  const definitions = sources.filter(source => !matches.has(source.id));
  const ordered = sources.flatMap(source => matches.get(source.id) ?? []);
  const library = { ...project, stressPlans: [...ordered, ...remaining.values()] };
  return (id: string): WorkflowSummary["consumers"] => {
    const result: NonNullable<WorkflowSummary["consumers"]> = workflowUsages(library, id);
    if (definitions.length) {
      for (const owner of workflowUsages({ ...project, stressPlans: definitions }, id)) {
        if (owner.kind === "stress") result.push({ ...owner, definitionOnly: true });
      }
    }
    return result;
  };
}

export function stressScopeKey(root: string, scope: ProjectLocator): string {
  const parsed = ProjectLocatorSchema.parse(scope);
  return createHash("sha256").update(JSON.stringify([realpathSync(root), parsed.workspaceId, parsed.groupId, parsed.projectId])).digest("hex");
}
/** Atomic same-directory replace. A failed replace never deletes the old destination. */
export function atomicStressWrite(path: string, content: string): void {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try { writeFileSync(temporary, content, { encoding: "utf8", flag: "wx" }); renameSync(temporary, path); }
  finally { try { unlinkSync(temporary); } catch { /* absent after success, or best-effort abandoned temp cleanup */ } }
}
export function createStressPlanRepository(root: string) {
  const directory = (scope: ProjectLocator, writing = false) => {
    const parsed = ProjectLocatorSchema.parse(scope);
    const parent = join(root, ".apicc", "stress-plans");
    // Plans travel with a workspace copy. Trust, runtime files and credentials do not move here.
    const key = createHash("sha256").update(JSON.stringify([parsed.workspaceId, parsed.groupId, parsed.projectId])).digest("hex");
    const portable = join(parent, key);
    if (!existsSync(portable)) {
      const previous = join(parent, stressScopeKey(root, scope));
      if (existsSync(previous)) {
        if (!writing) return previous;
        renameSync(previous, portable);
      }
    }
    return portable;
  };
  const path = (scope: ProjectLocator, id: string) => join(directory(scope), `${z.string().uuid().parse(id)}.json`);
  function get(scope: ProjectLocator, id: string): SavedStressPlan | null {
    const file = path(scope, id);
    try { const saved = SavedStressPlanSchema.parse(JSON.parse(readFileSync(file, "utf8"))); return saved.id === id ? saved : null; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError || error instanceof z.ZodError) return null; throw error; }
  }
  return { get,
    list(scope: ProjectLocator, strict = false): SavedStressPlan[] {
      const dir = directory(scope); let files: string[];
      try { files = readdirSync(dir); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
      return files.filter((f) => f.endsWith(".json") && z.string().uuid().safeParse(f.slice(0, -5)).success).flatMap((f) => {
        const result = get(scope, f.slice(0, -5));
        if (!result && strict) throw Error("无法核对本地压测计划，请检查计划库后重试。");
        return result ? [result] : [];
      }).sort((a, b) => b.updatedAt - a.updatedAt);
    },
    save(scope: ProjectLocator, value: z.input<typeof StressPlanSaveInputSchema>): SavedStressPlan {
      const input = StressPlanSaveInputSchema.parse(value); const id = input.id ?? randomUUID();
      if (input.id) assertStressPlanBaseline(get(scope, id), input.baseline);
      const saved = SavedStressPlanSchema.parse({ formatVersion: 1, id, name: input.name, updatedAt: Date.now(), plan: input.plan });
      mkdirSync(directory(scope, true), { recursive: true }); atomicStressWrite(path(scope, id), JSON.stringify(saved, null, 2)); return saved;
    },
    // Revision restore holds the workspace lease. A missing file can be
    // recreated at its historical UUID, but a corrupt file may never be replaced.
    restore(scope:ProjectLocator, plan:SavedStressPlan) {
      const saved=SavedStressPlanSchema.parse({...plan,updatedAt:Date.now()});
      const id=z.string().uuid().parse(saved.id);
      if(existsSync(path(scope,id))&&!get(scope,id))throw Error("revision-identity-conflict");
      mkdirSync(directory(scope,true),{recursive:true});
      atomicStressWrite(path(scope,id),JSON.stringify(saved,null,2));
      return saved;
    },
    remove(scope: ProjectLocator, id: string, baseline: StressPlanBaseline): SavedStressPlan | null {
      const saved = get(scope, id);
      assertStressPlanBaseline(saved, baseline);
      unlinkSync(path(scope, id));
      return saved;
    },
  };
}

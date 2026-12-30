import { createHash } from "node:crypto";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { SavedStressPlanSchema, StressPlanSchema, redactAiText, type StressPlan, type SavedStressPlan } from "@apitern/core";
import { executionCapabilityFor } from "../mcp/executionCapabilities.js";
import { apis } from "./catalog.js";
import type { OperationContext } from "./operations.js";
import { projectReference } from "./scope.js";

// Parsing a saved selector may reorder object keys (e.g. an inferred version). Array order is significant.
export const stressDigest = (value: unknown) => createHash("sha256").update(JSON.stringify(value, (_key, item) =>
  item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : item)).digest("base64url");
export const planReference = (projectRef:string, kind:Entry["source"],id:string) => "plan:" + stressDigest([projectRef,kind,id]);
const label = (raw: string) => redactAiText(raw).slice(0, 160);
interface Entry {
  planRef: string;
  source: "library" | "file" | "desktop";
  name: string;
  version?: string;
  updatedAt?: number;
  available: boolean;
  plan?: StressPlan;
}

function dependencies(ctx: OperationContext) {
  const project = ctx.project.snapshot.project;
  const workflows = new Set(project.workflows.map(flow => flow.id));
  const cases = new Set<string>();
  for (const { api, locator } of apis(ctx.project)) for (const item of api.cases)
    cases.add(JSON.stringify([locator.collectionId, locator.apiId, item.id]));
  return (plan: StressPlan) => !plan.partition &&
    (plan.scenarios ?? [plan]).every(({ target }) => target.kind === "workflow" ? workflows.has(target.workflowId)
      : cases.has(JSON.stringify([target.collectionId, target.apiId, target.caseId]))) &&
    Object.values(plan.lifecycle ?? {}).every(flow => workflows.has(flow.workflowId)) &&
    (!plan.environmentId || project.environments.some(env => env.id === plan.environmentId));
}

async function readPlans(ctx: OperationContext): Promise<Entry[]> {
  const { source, project, signal } = ctx;
  const ref = projectReference(source, project);
  const available = dependencies(ctx);
  const entry = (kind: Entry["source"], id: string, name: string, plan?: StressPlan, updatedAt?: number): Entry => ({
    planRef: planReference(ref,kind,id), source: kind, name: label(name), available: !!plan && available(plan),
    ...(plan && { plan, version: stressDigest([name, updatedAt, plan]), updatedAt }),
  });
  const rows = (project.snapshot.project.stressPlans ?? []).map(saved =>
    entry("library", saved.id, saved.name, StressPlanSchema.parse(saved.plan), saved.updatedAt));
  if (source.identity.kind !== "local") return rows;
  const capability = executionCapabilityFor(source);
  if (capability.kind !== "local") throw new Error("project-scope-mismatch");
  for (const { kind, file, saved } of await localEntries(capability.root, project, signal))
    rows.push(entry(kind, file, saved?.name ?? file.slice(0, -5), saved?.plan, saved?.updatedAt));
  return rows;
}

type Project = Pick<OperationContext["project"], "workspaceId" | "groupId" | "projectId">;
interface LocalEntry { kind: "file" | "desktop"; file: string; saved?: SavedStressPlan }
async function localEntries(root: string, project: Project, signal: AbortSignal) {
  const parent = join(await realpath(root), ".apicc", "stress-plans");
  const scope = [project.workspaceId, project.groupId, project.projectId];
  const key = (parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  // Honor the desktop's portable-first lookup. Reading must never move the previous library.
  const portable = join(parent, key(scope));
  const desktop = await lstat(portable).then(() => portable, (error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw new Error("stress-plan-unavailable");
    return join(parent, key([root, ...scope]));
  });
  return [...await filesIn(desktop, "desktop", signal), ...await filesIn(join(parent, project.groupId, project.projectId), "file", signal)];
}

export async function readLocalStressPlans(root: string, project: Project, signal: AbortSignal): Promise<SavedStressPlan[]> {
  return (await localEntries(root, project, signal)).flatMap(item => item.saved ? [item.saved] : []);
}

async function filesIn(path: string, kind: LocalEntry["kind"], signal: AbortSignal) {
  const rows: LocalEntry[] = [];
  // Only this project's own folder is eligible. Do not search the checkout or open a caller-supplied path.
  const canonical = await realpath(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw new Error("stress-plan-unavailable");
  });
  if (!canonical) return rows;
  if (canonical !== path) throw new Error("stress-plan-unavailable");
  const files: string[] = [];
  let scanned = 0, bytes = 0;
  for await (const item of await opendir(canonical)) {
    if (++scanned > 512) throw new Error("stress-library-over-budget");
    if (item.name.endsWith(".json")) files.push(item.name);
  }
  for (const file of files.sort()) {
    signal.throwIfAborted();
    const full = join(canonical, file);
    const fallback = file.slice(0, -5);
    try {
      const stat = await lstat(full);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024 || (bytes += stat.size) > 8 * 1024 * 1024)
        throw new Error("stress-plan-unavailable");
      const handle = await open(full, "r");
      try {
        const opened = await handle.stat();
        if (stat.dev !== opened.dev || stat.ino !== opened.ino || opened.size !== stat.size || opened.nlink !== 1)
          throw new Error("stress-plan-unavailable");
        const buffer = Buffer.alloc(opened.size + 1);
        const { bytesRead } = await handle.read(buffer);
        if (bytesRead !== stat.size) throw new Error("stress-plan-unavailable");
        const raw: unknown = JSON.parse(buffer.toString("utf8", 0, bytesRead));
        const saved = SavedStressPlanSchema.safeParse(raw);
        if (kind === "desktop" && (!saved.success || saved.data.id !== fallback || !/^[0-9a-f-]{36}$/i.test(fallback)))
          throw new Error("stress-plan-unavailable");
        rows.push({ kind, file, saved: saved.success ? saved.data : {
          formatVersion: 1, id: file, name: fallback, updatedAt: 0, plan: StressPlanSchema.parse(raw),
        } });
      } finally { await handle.close(); }
    } catch { rows.push({ kind, file }); }
  }
  return rows;
}

export async function stressPlans(ctx: OperationContext, query: { name?: string; offset: number; limit: number }) {
  const rows = (await readPlans(ctx)).filter(row => !query.name || row.name.toLowerCase().includes(query.name.toLowerCase()));
  const end = query.offset + query.limit;
  return { items: rows.slice(query.offset, end).map(({ plan: _plan, ...item }) => item), total: rows.length,
    ...(end < rows.length && { nextOffset: end }) };
}

export async function selectedPlan(ctx: OperationContext, selector: { planRef: string; version?: string }) {
  const saved = (await readPlans(ctx)).find(item => item.planRef === selector.planRef);
  if (!saved) throw new Error("stress-plan-not-found");
  if (!saved.available || !saved.plan || !saved.version) throw new Error("stress-plan-unavailable");
  if (selector.version && selector.version !== saved.version) throw new Error("stress-plan-changed");
  return { ...saved, plan: saved.plan, version: saved.version };
}

export function planDetails(plan: StressPlan) {
  const scenarios = plan.scenarios ?? [{ name: "", target: plan.target, weight: 1 }];
  const inputs = (value?: Record<string, unknown>) => Object.keys(value ?? {}).map(label);
  return {
    load: plan.load, maxVus: plan.maxVus, termination: plan.termination, environmentId: plan.environmentId,
    maxRequestConcurrency: plan.maxRequestConcurrency, maxRps: plan.maxRps, warmupMs: plan.warmupMs, gracefulStopMs: plan.gracefulStopMs,
    thinkTimeMs: plan.thinkTimeMs, pacingMs: plan.pacingMs, thresholds: plan.thresholds, stopPolicy: plan.stopPolicy,
    dataAllocation: plan.dataAllocation, dataPolicy: plan.dataPolicy,
    lifecycle: Object.entries(plan.lifecycle ?? {}).map(([phase, flow]) => ({
      phase, workflowId: flow.workflowId, inputNames: inputs(flow.inputs), outputNames: "outputs" in flow ? inputs(flow.outputs) : [],
    })),
    scenarios: scenarios.map(({ target, name, weight, keyFlow, schedule }, index) => ({
      order: index + 1, name: label(name), weight, schedule,
      target: target.kind === "case" ? target : { kind: "workflow", workflowId: target.workflowId, inputNames: inputs(target.inputs) },
      ...(keyFlow && { keyFlow: { ...keyFlow, exclusive: keyFlow.action === "borrow", removesKey: keyFlow.action === "consume",
        dependsOn: keyFlow.phase <= 1 ? [] : scenarios.flatMap((row, i) => row.keyFlow?.phase === keyFlow.phase - 1 ? [i + 1] : []) } }),
    })),
  };
}

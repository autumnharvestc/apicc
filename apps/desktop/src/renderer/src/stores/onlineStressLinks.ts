import { z } from "zod";
import { isFullOnlineJob, type OnlineExecutionContext, type OnlineJob } from "../../../shared/online/execution.js";
import type { ExecutionCacheStorage } from "./onlineExecutionCachePreferences.js";
import type { RunRecord } from "./onlineExecution.js";
import { isAgentStressTrial } from "../execution/recordFacts.js";

const limit = 256;
const savedLink = z.object({
  runId: z.string().uuid(), submittedAt: z.string().datetime(), planId: z.string().min(1).max(512),
  version: z.string().regex(/^\d+$/), trial: z.boolean(), jobs: z.array(z.string().max(1024)).min(1).max(100),
}).strict();
type Link = z.infer<typeof savedLink>;

// No assets, execution inputs, names, report contents or credentials in this index.
function storageKey({ serverId, ownerId, scope }: OnlineExecutionContext) {
  return "apicc.stress.links.v1:" + JSON.stringify([serverId, ownerId, scope.workspaceId, scope.groupId, scope.projectId]);
}
function proof(context: OnlineExecutionContext, job: OnlineJob, pendingSnapshot = false) {
  if (!isFullOnlineJob(job) || job.task.target.kind !== "stress") return;
  const { task } = job, { scope } = context;
  if (job.jobId !== task.jobId || job.executionId !== task.executionId || task.submittedByUserId !== context.ownerId
    || task.scope.workspaceId !== scope.workspaceId || task.scope.groupId !== scope.groupId || task.scope.projectId !== scope.projectId) return;
  return JSON.stringify([job.agentId, job.jobId, job.executionId, task.contractProjectId, pendingSnapshot ? null : task.snapshotId, task.manifestHash, isAgentStressTrial(job)]);
}

export function readStressLinks(storage: ExecutionCacheStorage | null, context: OnlineExecutionContext): Link[] {
  try {
    const raw = storage?.getItem(storageKey(context));
    if (!raw || raw.length > 1024 * 1024) return [];
    return z.array(savedLink).max(limit).parse(JSON.parse(raw));
  } catch { return []; }
}
export function rememberStressLink(storage: ExecutionCacheStorage | null, run: RunRecord, manifestHash: string, contractProjectId: string) {
  const jobs = run.fleetJobs ?? (run.job ? [run.job] : []);
  if (!storage || !run.target.stressPlanId || !jobs.length) return;
  const ids = jobs.map(job => {
    if (isFullOnlineJob(job)) {
      if (job.task.manifestHash !== manifestHash || job.task.contractProjectId !== contractProjectId
        || isAgentStressTrial(job) !== !!run.target.stressTrial) return;
      return proof(run.context, job);
    }
    // A submission may initially return status only. It is not sufficient to restore a link.
    const scope = run.context.scope;
    if (job.scope.workspaceId !== scope.workspaceId || job.scope.groupId !== scope.groupId || job.scope.projectId !== scope.projectId) return;
    return JSON.stringify([job.agentId,job.jobId,job.executionId,contractProjectId,null,manifestHash,!!run.target.stressTrial]);
  });
  const parsed = savedLink.safeParse({ runId: run.runId, submittedAt: run.submittedAt, version: run.target.stressVersion,
    planId: run.target.stressPlanId, trial: !!run.target.stressTrial, jobs: ids });
  if (!parsed.success) return;
  const link = parsed.data;
  const previous = readStressLinks(storage,run.context).filter(item => item.runId !== link.runId && !item.jobs.some(id => link.jobs.includes(id)));
  try { storage.setItem(storageKey(run.context), JSON.stringify([link, ...previous].slice(0,limit))); }
  catch { /* The active session still owns its receipt. A storage failure must not resubmit a job. */ }
}

export function recoverStressLinks(links: Link[], context: OnlineExecutionContext, jobs: OnlineJob[],
  contractProjectId: string, plans: readonly { id: string; name: string }[]): RunRecord[] {
  const visible = new Map<string, OnlineJob>();
  for (const job of jobs) {
    if (!isFullOnlineJob(job) || job.task.contractProjectId !== contractProjectId) continue;
    const id = proof(context, job);
    if (id) { visible.set(id, job); visible.set(proof(context, job, true)!, job); }
  }
  const counts = new Map<string,number>();
  for (const link of links) for (const id of link.jobs) counts.set(id, (counts.get(id) ?? 0) + 1);
  const records: RunRecord[] = [];
  for (const link of links) {
    const owners = plans.filter(plan => plan.id === link.planId);
    if (owners.length !== 1 || link.jobs.some(id => counts.get(id) !== 1)) continue;
    const peers = link.jobs.flatMap(id => visible.get(id) ?? []);
    const job = peers[0];
    if (!job || !isFullOnlineJob(job) || isAgentStressTrial(job) !== link.trial) continue;
    records.push({ context, runId: link.runId, submittedAt: link.submittedAt, restoredStress: true,
      target: { kind:"stress", stressPlanId:link.planId, stressVersion:link.version, ...(link.trial ? {stressTrial:true} : {}) },
      targetName: owners[0]!.name, location: {kind:"agent",agentId:job.agentId}, locationName: job.stressMetadata?.executor.name || "#" + job.agentId,
      agentRef:{ jobId:job.jobId, executionId:job.executionId, agentId:job.agentId }, job,
      ...(link.jobs.length > 1 ? { fleetJobs:peers } : {}), pending:false, error:"" });
  }
  return records;
}

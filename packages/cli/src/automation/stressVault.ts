import { randomUUID } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve, toNamespacedPath } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { OperationContext } from "./operations.js";
import { stressDigest } from "./stressCatalog.js";
import { summarySchema } from "./stressSummary.js";
import { projectReference } from "./scope.js";

const agent = z.string().regex(/^[1-9]\d{0,18}$/);
export const stressSelector = z.object({
  planRef: z.string().min(1).max(120), version: z.string().min(1).max(120).optional(),
  mode: z.enum(["trial", "formal"]), environmentId: z.uuid().optional(),
  location: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("local") }).strict(),
    z.object({ kind: z.literal("agent"), agentId: agent, peerAgentIds: z.array(agent).min(1).max(7).optional() }).strict(),
  ]), workerCount: z.number().int().min(1).max(32).default(1),
  timeoutMs: z.number().int().min(1000).max(86400000).default(300000),
}).strict();
export type StressSelector = z.infer<typeof stressSelector>;
const state = z.enum(["queued","preparing","running","stopping","ended","unknown"]);
const metric = z.number().finite().nonnegative().optional();
const progress = z.object({
  phase: z.enum(["setup","vu-setup","warmup","measurement","drain","vu-teardown","teardown"]).nullish(),
  stage: z.string().max(128).nullish(), activeVus: metric, elapsedMs: metric, atMs: metric, rps: metric.nullable(),
  completedIterations: metric, startedIterations: metric, droppedIterations: metric, cpuPercent: metric, memoryBytes: metric,
  requests: z.object({ started: metric, completed: metric, eligibleCompleted: metric, failed: metric }).strict().optional(),
  iterations: z.object({ started: metric, completed: metric, dropped: metric }).strict().optional(),
  resources: z.object({ coordinatorMemoryBytes: metric, processes: z.object({
    completeness: z.enum(["complete", "partial"]), started: metric, exited: metric, peak: metric,
  }).strict().optional() }).strict().optional(),
  scenarios: z.array(z.object({ index: z.number().int().min(0).max(15), started: metric, completed: metric, active: metric,
    passed: metric, failed: metric, aborted: metric, iterationsPerSecond: metric.nullable() }).strict()).min(1).max(16).nullish(),
}).strict();
const statusSchema = z.object({
  state, partialFailure: z.boolean(), shards: z.array(z.object({
    index: z.number().int().min(0).max(7), state, processes: metric, maxVus: metric, maxIterations: metric.nullable(),
    maxRps: metric.nullable(), maxRequestConcurrency: metric, agentId: agent.optional(), jobId: agent.optional(), executionId: agent.optional(),
    targetDigest: z.string().regex(/^[\w-]{43}$/).optional(), intentId: z.string().regex(/^[a-f0-9-]{36}(?:-[1-7])?$/).optional(),
    policyVersion: z.string().regex(/^\d+$/).optional(), configVersion: z.string().regex(/^\d+$/).nullish(),
    reportState: z.enum(["none","pending","archived","expired"]).optional(), cancelState: z.enum(["none","requested","confirmed"]).optional(),
    progress: progress.optional(), summary: summarySchema.optional(),
    reason: z.enum(["stress-result-unavailable","cancelled-without-report","incomplete-batch","status-unavailable","stop-unconfirmed"]).optional(),
  }).strict()).min(1).max(8),
}).strict();
const record = z.object({ runId: z.uuid(), previewId: z.uuid(), approvalId: z.uuid().nullable(), expires: z.number(),
  digest: z.string(), spec: z.string().transform(value => stressSelector.parse(JSON.parse(value))),
  stage: z.enum(["preview", "approved", "started", "ended"]), stop: z.number(), heartbeat: z.number(),
  status: z.string().nullable().transform(value => value ? statusSchema.parse(JSON.parse(value)) : undefined),
});
export type StressRecord = z.infer<typeof record>;

function openStore(root: string, scope: string) {
  const base = resolve(root), directory = join(base, "stress-v1"), path = join(directory, scope + ".sqlite");
  for (const dir of [base, directory]) {
    mkdirSync(dir, { mode: 0o700, recursive: true });
    const info = lstatSync(dir);
    if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(dir) !== dir) throw new Error("stress-storage-unavailable");
  }
  try { closeSync(openSync(path, "wx", 0o600)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  const file = lstatSync(path);
  if (!file.isFile() || file.nlink !== 1 || file.isSymbolicLink()) throw new Error("stress-storage-unavailable");
  const sqlite: typeof import("node:sqlite") = createRequire(import.meta.url)("node:sqlite");
  return new sqlite.DatabaseSync(toNamespacedPath(path));
}

/** One atomic, expiring approval per exact member, project and load. No raw plans, inputs or request data. */
export function stressVault(ctx: OperationContext) {
  const scope = stressDigest([projectReference(ctx.source, ctx.project), ctx.project.snapshot.project.id, ctx.remote]);
  function use<T>(fn: (db: DatabaseSync) => T): T {
    let db: DatabaseSync | undefined;
    try {
      db = openStore(ctx.privateRoot, scope);
      db.exec("PRAGMA busy_timeout=2000; PRAGMA secure_delete=ON; PRAGMA trusted_schema=OFF; BEGIN IMMEDIATE");
      db.exec("CREATE TABLE IF NOT EXISTS stress (scope TEXT NOT NULL, runId TEXT PRIMARY KEY, previewId TEXT UNIQUE, approvalId TEXT UNIQUE, " +
        "expires INTEGER, digest TEXT, spec TEXT, stage TEXT, stop INTEGER, heartbeat INTEGER, status TEXT) STRICT");
      if (db.prepare("SELECT 1 FROM stress WHERE scope<>? LIMIT 1").get(scope)) throw new Error("stress-storage-unavailable");
      const value = fn(db);
      db.exec("COMMIT");
      return value;
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("stress-")) throw error;
      throw new Error("stress-storage-unavailable");
    } finally { db?.close(); }
  }
  const find = (key: "runId" | "previewId" | "approvalId", id: string) => use(db => {
    const raw = db.prepare("SELECT * FROM stress WHERE " + key + " = ?").get(id);
    if (!raw) throw new Error("stress-run-unavailable");
    const row = record.parse(raw);
    if (row.status) {
      const { location } = row.spec;
      const agents = location.kind === "agent" ? [location.agentId, ...(location.peerAgentIds ?? [])] : [undefined];
      if (agents.length !== row.status.shards.length || row.status.shards.some((shard, i) =>
        shard.index !== i || shard.agentId !== agents[i] || (agents[i] && shard.intentId !== (i ? row.runId + "-" + i : row.runId))))
        throw new Error("stress-storage-unavailable");
    }
    if ((row.stage === "started" || row.stage === "ended") !== !!row.status) throw new Error("stress-storage-unavailable");
    if (row.expires <= Date.now()) throw new Error("stress-expired");
    if (key === "runId" && (row.stage === "preview" || row.stage === "approved")) throw new Error("stress-run-unavailable");
    if (key === "approvalId" && row.stage !== "approved" || key === "previewId" && row.stage !== "preview") throw new Error("stress-approval-consumed");
    return row;
  });
  const serialize = (status: object) => {
    const value = JSON.stringify(status);
    if (Buffer.byteLength(value) > 131072) throw new Error("stress-result-over-budget");
    return value;
  };
  return {
    scope, find,
    listLocal(offset:number,limit:number){
      if(ctx.remote)throw Error("operation-forbidden");
      return use(db=>{
        const now=Date.now();
        const rows=db.prepare("SELECT * FROM stress WHERE expires>? AND stage IN ('started','ended') "+
          "AND json_extract(spec,'$.location.kind')='local' ORDER BY rowid DESC LIMIT ? OFFSET ?").all(now,limit+1,offset);
        const items=rows.slice(0,limit).map(raw=>{
          const row=record.parse(raw),status=row.status,shard=status?.shards[0];
          if(row.spec.location.kind!=="local"||!status||status.shards.length!==1||!shard||shard.index!==0||shard.agentId)
            throw Error("stress-storage-unavailable");
          const summary=shard.summary,stale=row.stage==="started"&&now-row.heartbeat>5000;
          return {runId:row.runId,origin:"local-stress",kind:"stress",mode:row.spec.mode,location:row.spec.location,
            state:stale?"unknown":status.state,reportState:summary?"summary":row.stage==="ended"?"none":"unknown",
            verdict:summary?.verdict,definitionRevision:summary?.definitionRevision,retentionUntil:new Date(row.expires).toISOString(),
            lastObservedAt:new Date(row.heartbeat).toISOString()};
        });
        return {items,...(rows.length>limit&&{nextOffset:offset+limit})};
      });
    },
    preview(runId: string, spec: StressSelector, digest: string) {
      const previewId = randomUUID(), now = Date.now(), expires = now + 300000;
      use(db => {
        db.prepare("DELETE FROM stress WHERE expires <= ?").run(now);
        if (Number(db.prepare("SELECT count(*) AS n FROM stress").get()?.n) >= 256) throw new Error("stress-storage-capacity");
        db.prepare("INSERT INTO stress VALUES (?,?,?,NULL,?,?,?,'preview',0,?,NULL)")
          .run(scope, runId, previewId, expires, digest, JSON.stringify(spec), now);
      });
      return { previewId, expiresAt: new Date(expires).toISOString() };
    },
    approve(row: StressRecord) {
      const approvalId = randomUUID();
      const result = use(db => db.prepare("UPDATE stress SET stage='approved', approvalId=? WHERE previewId=? AND digest=? AND stage='preview' AND expires>?")
        .run(approvalId, row.previewId, row.digest, Date.now()));
      if (!result.changes) throw new Error("stress-approval-consumed");
      return { approvalId, expiresAt: new Date(row.expires).toISOString() };
    },
    start(row: StressRecord, status: object) {
      const now = Date.now();
      const result = use(db => db.prepare("UPDATE stress SET stage='started',status=?,expires=?,heartbeat=? WHERE approvalId=? AND digest=? AND stage='approved' AND expires>?")
        .run(serialize(status), now + 7 * 86400000, now, row.approvalId, row.digest, now));
      if (!result.changes) throw new Error("stress-approval-consumed");
    },
    save(runId: string, status: object, ended: boolean) {
      return use(db => !!db.prepare("UPDATE stress SET status=?,stage=?,heartbeat=? WHERE runId=? AND stage='started' RETURNING stop")
        .get(serialize(status), ended ? "ended" : "started", Date.now(), runId)?.stop);
    },
    stop(runId: string) {
      use(db => db.prepare("UPDATE stress SET stop=1 WHERE runId=? AND stage='started'").run(runId));
    },
  };
}

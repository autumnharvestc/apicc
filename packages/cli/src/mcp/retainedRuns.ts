import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { closeSync, lstatSync, mkdirSync, openSync, realpathSync } from "node:fs";
import { join, resolve, toNamespacedPath } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { AiReadableReport } from "@apitern/core";
import type { McpExecutionLimits } from "./execution.js";
import type { McpProjectRead, McpReport, McpRun, McpRunFailure, McpSource } from "./source.js";
import { boundedJson } from "./pagination.js";
import { retainReport, retainedReportSchema } from "./reportSections.js";
import { ownedRunReadersFor } from "./executionCapabilities.js";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const canonical = (path: string) => process.platform === "win32" ? path.toLowerCase() : path;
const roots = new WeakMap<McpSource, string>();
export function bindPrivateRoot(source: McpSource, root?: string) {
  if (!root) return;
  const path = resolve(root), previous = roots.get(source);
  if (previous && canonical(previous) !== canonical(path)) throw new Error("mcp-result-storage-unavailable");
  roots.set(source, path);
}
export const privateRootFor = (source: McpSource) => roots.get(source);

const schema = z.object({
  verdict:z.enum(["passed","failed","aborted","cancelled"]).nullish(),
  taskKind:z.enum(["debug","workflow","suite"]).nullish(),targetKey:z.string().regex(/^[a-f0-9]{64}$/).nullish(),
  id: z.string().uuid(), started: z.string().datetime(), finished: z.string().datetime().nullable(),
  revision: z.string().min(1).max(256), expires: z.number().int().positive().nullable(),
  archive: z.enum(["unknown", "expired", "not-retained", "archived", "none"]),
});
const failureSchema = z.object({
  reasonCode: z.enum(["FILE_SOURCE_CHANGED", "FILE_SOURCE_NOT_REPLAYABLE", "UPLOAD_LIMIT_EXCEEDED",
    "CREDENTIAL_VERSION_CONFLICT", "CREDENTIAL_MISSING", "CREDENTIAL_UNAVAILABLE", "forbidden", "unauthorized",
    "job-timeout", "local-preparation-failed", "local-execution-failed", "local-run-cancelled"]),
  executionFact: z.enum(["not-started", "uncertain"]),
}).strict();
// Older debug receipts derived "passed" from request counts alone. Preserve the
// original row, but do not expose an unverified positive to a new reader. Use
// only the typed script event if the legacy payload still records a failure.
const columns = `id,started,finished,revision,expires,archive,taskKind,targetKey,
  CASE WHEN taskKind='debug' AND verdictVersion IS NULL AND (verdict IS NULL OR verdict='passed')
    THEN CASE WHEN json_valid(payload) THEN CASE WHEN EXISTS (
      SELECT 1 FROM json_each(payload, '$.summary.items[0].scriptEvents') e
      WHERE e.type='object' AND e.value ->> '$.code'='script-failed'
    ) THEN 'failed' END END ELSE verdict END AS verdict`;
const view = (entry: unknown, projectId: string): McpRun => {
  const row = schema.parse(entry);
  return { verdict:row.verdict??undefined,kind:row.taskKind??undefined,targetKey:row.targetKey??undefined,runId: row.id, reportId: "result:" + row.id, projectId, location: { kind: "local" },
    state: row.finished ? "ended" : "unknown", reportState: row.archive, startedAt: row.started, definitionRevision: row.revision,
    ...(row.finished && { finishedAt: row.finished }), ...(row.expires && { retentionUntil: new Date(row.expires).toISOString() }) };
};

function checkPath(path: string, directory: boolean) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  if (stat.isSymbolicLink() || canonical(realpathSync(path)) !== canonical(path)
    || (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)) throw new Error("mcp-result-storage-unavailable");
  return true;
}

/** One private SQLite partition per source, subject, workspace, group and actual project.
 * The initial transaction commits before dispatch. A dead process leaves an unknown fact, never a retry grant. */
export function localHistory(source: McpSource, preferenceKey: string, contractId: string, limits: McpExecutionLimits = {}) {
  const root = privateRootFor(source);
  const scope = digest(JSON.stringify([preferenceKey, contractId]));
  const ttl = limits.localRetentionMs ?? 7 * 86400000;
  const maxBytes = limits.terminalLocalBytes ?? 32 * 1024 * 1024;
  const maxCount = limits.terminalLocalRuns ?? 20;
  const transact = <T>(create: boolean, action: (db: DatabaseSync) => T): T | undefined => {
    if (!root) return;
    let db: DatabaseSync | undefined;
    try {
      const directory = join(root, "local-results-v1");
      for (const path of [root, directory]) {
        if (create) mkdirSync(path, { recursive: true, mode: 0o700 });
        if (!checkPath(path, true)) return;
      }
      const path = join(directory, scope + ".sqlite");
      if (!checkPath(path, false)) {
        if (!create) return;
        try { closeSync(openSync(path, "wx", 0o600)); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST" || !checkPath(path, false)) throw error; }
      }
      const sqlite: typeof import("node:sqlite") = createRequire(import.meta.url)("node:sqlite");
      db = new sqlite.DatabaseSync(toNamespacedPath(path));
      db.exec("PRAGMA busy_timeout=2000; PRAGMA secure_delete=ON; PRAGMA trusted_schema=OFF; BEGIN IMMEDIATE");
      if (create) db.exec("CREATE TABLE IF NOT EXISTS runs (" +
        "scope TEXT NOT NULL,id TEXT PRIMARY KEY,intent TEXT UNIQUE,ticket TEXT UNIQUE,started TEXT,finished TEXT," +
        "revision TEXT,archive TEXT,expires INTEGER,bytes INTEGER,receiptBytes INTEGER,payload TEXT,sequence INTEGER) STRICT");
      const fields=db.prepare("PRAGMA table_info(runs)").all();
      if(!fields.some(x=>x.name==="taskKind"))db.exec("ALTER TABLE runs ADD COLUMN taskKind TEXT");
      if(!fields.some(x=>x.name==="verdict"))db.exec("ALTER TABLE runs ADD COLUMN verdict TEXT");
      if(!fields.some(x=>x.name==="verdictVersion"))db.exec("ALTER TABLE runs ADD COLUMN verdictVersion INTEGER");
      if(!fields.some(x=>x.name==="targetKey"))db.exec("ALTER TABLE runs ADD COLUMN targetKey TEXT");
      if (db.prepare("SELECT 1 FROM runs WHERE scope<>? LIMIT 1").get(scope)) throw new Error();
      db.prepare("UPDATE runs SET archive='expired',payload=NULL,bytes=0 WHERE expires<=? AND payload IS NOT NULL").run(Date.now());
      const value = action(db);
      db.exec("COMMIT");
      return value;
    } catch (error) {
      if (error instanceof Error && /^mcp-local-intent-(consumed|metadata-capacity)/.test(error.message)) throw error;
      throw new Error("mcp-result-storage-unavailable");
    } finally { db?.close(); }
  };
  const usage = (db:DatabaseSync) => {
    const row = db.prepare("SELECT count(*) AS count,coalesce(sum(receiptBytes),0) AS bytes FROM runs").get()!;
    return {count:Number(row.count),bytes:Number(row.bytes)};
  };
  return {
    // Early CLI diagnostics, before claiming its own confirmation ticket.
    // begin still checks the exact charge atomically against concurrent writers.
    usage: () => transact(false, usage) ?? {count:0,bytes:0},
    begin(run: McpRun, ticket: string, intent: string, receiptBytes: number) {
      transact(true, db => {
        const prior = db.prepare("SELECT id FROM runs WHERE intent=?").get(digest(intent));
        if (prior) throw new Error("mcp-local-intent-consumed；原运行 " + z.string().uuid().parse(prior.id) + "，不会重新提交");
        const current = usage(db);
        if (current.count >= (limits.journalMaxRecords ?? 1000)
          || current.bytes + receiptBytes > (limits.journalTotalBytes ?? 8 * 1024 * 1024)) throw new Error("mcp-local-intent-metadata-capacity");
        db.prepare("INSERT INTO runs(scope,id,intent,ticket,started,revision,archive,bytes,receiptBytes,taskKind,targetKey) VALUES (?,?,?,?,?,?,'unknown',0,?,?,?)")
          .run(scope, run.runId, digest(intent), ticket, run.startedAt!, run.definitionRevision!, receiptBytes,run.kind??null,run.targetKey??null);
      });
    },
    settle(run: McpRun, report?: AiReadableReport, failure?: McpRunFailure) {
      const now = Date.now();
      const expires = ttl ? now + ttl : null;
      let payload: string | null = null;
      let archive = "not-retained";
      if (ttl && run.reportState === "expired") archive = "expired";
      else if (ttl && (report || failure)) {
        try {
          payload = boundedJson(report ? retainReport(report, contractId) : failureSchema.parse(failure), maxBytes);
          archive = report ? "archived" : "none";
        } catch { archive = "expired"; }
      }
      transact(true, db => {
        const update = db.prepare("UPDATE runs SET finished=?,archive=?,expires=?,payload=?,bytes=?,verdict=?,verdictVersion=1," +
          "sequence=(SELECT coalesce(max(sequence),0)+1 FROM runs) WHERE id=? AND finished IS NULL");
        if (update.run(run.finishedAt!, archive, expires, payload, payload ? Buffer.byteLength(payload) : 0, schema.shape.verdict.parse(run.verdict)??null, run.runId).changes !== 1) throw new Error();
        const entries = db.prepare("SELECT id,bytes FROM runs WHERE payload IS NOT NULL ORDER BY sequence DESC").all();
        let bytes = 0;
        for (const [index, entry] of entries.entries()) {
          bytes += Number(entry.bytes);
          if (index >= maxCount || bytes > maxBytes)
            db.prepare("UPDATE runs SET payload=NULL,bytes=0,archive='expired' WHERE id=?").run(entry.id);
        }
      });
      if (expires) run.retentionUntil = new Date(expires).toISOString();
    },
    list(project: McpProjectRead): McpRun[] {
      return transact(false, db => db.prepare("SELECT " + columns + " FROM runs ORDER BY rowid DESC LIMIT 10000")
        .all().map(row => ({...view(row, project.projectId),actor:source.identity.memberIdentity??"local"}))) ?? [];
    },
    lookup(project: McpProjectRead, ref: string) {
      const byIntent = ref.startsWith("intent:");
      const id = byIntent ? digest(ref.slice(7)) : ref.replace(/^result:/, "");
      if (!byIntent && !z.string().uuid().safeParse(id).success) return undefined;
      const run = transact(false, db => {
        const row = db.prepare("SELECT " + columns + " FROM runs WHERE " + (byIntent ? "intent" : "id") + "=?").get(id);
        return row && { ...view(row, project.projectId), actor: source.identity.memberIdentity ?? "local" };
      });
      if (!run) return undefined;
      return {
        run,
        report(): McpReport {
          if (run.reportState === "unknown") throw new Error("execution-outcome-uncertain");
          if (run.reportState === "not-retained") throw new Error("MCP report-not-retained");
          const payload = transact(false, db => db.prepare("SELECT payload FROM runs WHERE id=? AND bytes<=?").get(run.runId, 128 * 1024 * 1024)?.payload);
          if (typeof payload !== "string") throw new Error("MCP report-expired");
          const base = { project, reportId: run.reportId!, revision: digest(payload) };
          const value: unknown = JSON.parse(payload);
          if (run.reportState === "none") return { ...base, failure: failureSchema.parse(value) };
          return { ...base, retained: retainedReportSchema.parse(value) };
        },
      };
    },
  };
}

export function historyFor(source: McpSource, project: McpProjectRead) {
  return localHistory(source, project.preferenceKey, project.snapshot.project.id);
}

export function localRunList(source: McpSource, project: McpProjectRead) {
  const live = ownedRunReadersFor(source).flatMap(reader => reader.list(project.projectId, project.preferenceKey));
  const present = new Set(live.map(item => item.runId));
  return [...live, ...historyFor(source, project).list(project).filter(item => !present.has(item.runId))];
}

export function localRun(source: McpSource, project: McpProjectRead, id: string, signal: AbortSignal) {
  for (const reader of ownedRunReadersFor(source)) {
    const run = reader.get(id, project.preferenceKey);
    if (run && run.projectId === project.projectId) {
      return { run, report: () => reader.report(run.runId, project, signal) };
    }
  }
  return historyFor(source, project).lookup(project, id);
}

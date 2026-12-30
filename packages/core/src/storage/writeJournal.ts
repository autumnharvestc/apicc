import { createHash, randomUUID } from "node:crypto";
import { hostname } from "node:os";
import {
  copyFile,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join, parse as parsePath, relative, resolve, sep } from "node:path";
import { parse, stringify } from "yaml";
import { z } from "zod";
import type { LoadProblem } from "../plugin/types.js";
import {
  validateManagedWorkspaceFilePath,
  validateSerializedWorkspaceFile,
  type WorkspaceWritePlan,
} from "./contractFiles.js";
import { findWorkspaceFile, validateRelativeFilePath, workspaceFilePath, writerLockFilePath, writeJournalDirectoryPath } from "./paths.js";
import { isWorkspaceFilePath, selectWorkspaceFile } from "../domain/workspaceMetadata.js";
import { WorkspaceStorageError } from "./workspaceErrors.js";

export type WriteFaultStage =
  | "after-staging"
  | "after-replace"
  | "after-delete"
  | "before-revision-calculation"
  | "before-committed-marker"
  | "before-rollback-restore"
  | "before-recovery-restore";

export type WriteFaultInjector = (stage: WriteFaultStage, relativePath?: string) => void | Promise<void>;
export type LoadFaultInjector = (stage: "before-recovery-restore", relativePath?: string) => void | Promise<void>;

export interface SaveOptions {
  expectedRevision: string;
  deletions: readonly string[];
  revisionSource?: import("./projectRevisions.js").RevisionSource;
  faultInjector?: WriteFaultInjector;
  assertDirectory?: () => Promise<void>;
  /** Read-only check for dependencies guarded by this lock but outside the definition revision. */
  assertDependencies?: () => void;
}

interface JournalFileRecord {
  path: string;
  action: "replace" | "delete";
  existed: boolean;
}

interface WriteJournalManifest {
  version: 1;
  operationId: string;
  files: JournalFileRecord[];
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const JournalRecordSchema = z.object({
  path: z.string(),
  action: z.enum(["replace", "delete"]),
  existed: z.boolean(),
}).strict();
const JournalManifestSchema = z.object({
  version: z.literal(1),
  operationId: z.string().regex(UUID_PATTERN),
  files: z.array(JournalRecordSchema),
}).strict();

function safeAbsolute(root: string, relativePath: string): string {
  const safePath = validateRelativeFilePath(relativePath);
  const base = resolve(root);
  const target = resolve(base, ...safePath.split("/"));
  const tail = relative(base, target);
  if (!tail || tail === ".." || tail.startsWith(`..${sep}`) || isAbsolute(tail)) {
    throw new TypeError("Storage path escapes workspace root");
  }
  return target;
}

function assertAbsoluteRoot(root: string): string {
  if (!isAbsolute(root)) throw new TypeError("Workspace root must be an absolute path");
  const resolved = resolve(root);
  if (parsePath(resolved).root === resolved) throw new TypeError("Workspace root must name a directory below the filesystem root");
  return resolved;
}

async function maybeLstat(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function ensureDirectory(path: string): Promise<void> {
  const stats = await maybeLstat(path);
  if (stats) {
    if (!stats.isDirectory() || stats.isSymbolicLink()) throw new TypeError("Storage directory is not a regular directory");
    return;
  }
  await mkdir(path);
}

async function ensureSafeParents(root: string, relativePath: string, create: boolean): Promise<void> {
  const safePath = validateRelativeFilePath(relativePath);
  const segments = safePath.split("/");
  let current = root;
  for (const segment of segments.slice(0, -1)) {
    current = join(current, segment);
    const stats = await maybeLstat(current);
    if (!stats) {
      if (create) await mkdir(current);
      continue;
    }
    if (!stats.isDirectory() || stats.isSymbolicLink()) throw new TypeError("Storage path contains a non-directory or symbolic link");
  }
}

async function ensureRegularTarget(root: string, relativePath: string): Promise<boolean> {
  const absolute = safeAbsolute(root, relativePath);
  await ensureSafeParents(root, relativePath, false);
  const stats = await maybeLstat(absolute);
  if (!stats) return false;
  if (!stats.isFile() || stats.isSymbolicLink()) throw new TypeError("Storage target is not a regular file");
  return true;
}

async function listWorkspaceFiles(root: string): Promise<Array<{ path: string; absolute: string }>> {
  const rootStats = await maybeLstat(root);
  if (!rootStats) return [];
  if (!rootStats.isDirectory() || rootStats.isSymbolicLink()) throw new TypeError("Workspace root is not a regular directory");
  const files: Array<{ path: string; absolute: string }> = [];

  async function visit(directory: string, relativeBase: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (!relativeBase && entry.name.toLowerCase() === ".apicc") continue;
      const childPath = relativeBase ? `${relativeBase}/${entry.name}` : entry.name;
      const absolute = join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new TypeError("Workspace contains a symbolic link");
      if (entry.isDirectory()) {
        await visit(absolute, childPath);
      } else if (entry.isFile()) {
        files.push({ path: validateRelativeFilePath(childPath), absolute });
      } else {
        throw new TypeError("Workspace contains a non-regular filesystem entry");
      }
    }
  }

  await visit(root, "");
  return files.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
}

interface WorkspaceDefinitionFile { size: number; content?: Buffer }

function hashDefinitionFile(hash: ReturnType<typeof createHash>, path: string, content: Buffer) {
  const pathBytes = Buffer.from(path, "utf8");
  const prefix = Buffer.allocUnsafe(8);
  prefix.writeUInt32BE(pathBytes.length, 0);
  prefix.writeUInt32BE(content.length, 4);
  hash.update(prefix).update(pathBytes).update(content);
}

async function readWorkspaceFiles(root: string, capture?: (path: string, bytes: Buffer) => void): Promise<string> {
  const base = assertAbsoluteRoot(root);
  const files = await listWorkspaceFiles(base);
  if (files.length === 0) return "empty";
  const hash = createHash("sha256");
  for (const file of files) {
    const content = await readFile(file.absolute);
    capture?.(file.path, content);
    hashDefinitionFile(hash, file.path, content);
  }
  return hash.digest("hex");
}

export function calculateWorkspaceRevision(root: string): Promise<string> {
  return readWorkspaceFiles(root);
}

interface WorkspaceDefinitionSnapshot {
  revision: string;
  files: ReadonlyMap<string, WorkspaceDefinitionFile>;
}

export async function captureWorkspaceDefinition(
  root: string,
  retainContent: (path: string) => boolean,
): Promise<WorkspaceDefinitionSnapshot> {
  const files = new Map<string, WorkspaceDefinitionFile>();
  const revision = await readWorkspaceFiles(root, (path, bytes) => {
    files.set(path, { size: bytes.byteLength, ...(retainContent(path) ? { content: bytes } : {}) });
  });
  return { revision, files };
}

export async function verifyWorkspaceDefinition(root: string, snapshot: WorkspaceDefinitionSnapshot): Promise<void> {
  const revision = await calculateWorkspaceRevision(root);
  if (revision !== snapshot.revision) {
    throw new WorkspaceStorageError("unstable", "Workspace changed during the disk read.");
  }
}

export async function assertWorkspaceWriterIdle(root: string): Promise<void> {
  if (await hasLock(assertAbsoluteRoot(root))) throw new WorkspaceStorageError("busy", "Another writer owns the workspace lock.");
}

// A lease can be unreachable during release if its physical root was moved.
// Only an exact, already-released lease from this process can be reclaimed.
type DisplacedLease = { owns(): Promise<boolean>; repair?: () => Promise<void>; releasing?: Promise<void> };
const displacedLeases = new Map<string, Set<DisplacedLease>>();
async function releaseReturnedLease(path: string): Promise<void> {
  const leases = displacedLeases.get(path);
  if (!leases) return;
  for (const lease of leases) {
    if (!lease.releasing && !await lease.owns()) continue;
    const task = lease.releasing ??= (async () => {
      await lease.repair?.();
      if (!await lease.owns()) throw new WorkspaceStorageError("unstable", "Workspace moved while releasing a returned lease.");
      await unlink(path);
    })();
    try { await task; leases.delete(lease); }
    finally { if (lease.releasing === task) delete lease.releasing; }
    break;
  }
  if (!leases.size) displacedLeases.delete(path);
}

async function hasLock(root: string): Promise<boolean> {
  await ensureSafeParents(root, writerLockFilePath(), false);
  const path = safeAbsolute(root, writerLockFilePath());
  await releaseReturnedLease(path);
  return Boolean(await maybeLstat(path));
}

async function acquireLock(root: string, operationId: string): Promise<{ owns: () => Promise<boolean>; release: (repair?: () => Promise<void>) => Promise<void> }> {
  const lockPath = safeAbsolute(root, writerLockFilePath());
  await ensureDirectory(dirname(lockPath));
  await releaseReturnedLease(lockPath);
  const handle = await open(lockPath, "wx");
  const ownership = JSON.stringify({ owner: `${process.pid}@${hostname()}`, operationId }) + "\n";
  let identity: Awaited<ReturnType<typeof handle.stat>> | undefined;
  async function owns(): Promise<boolean> {
    const found = await maybeLstat(lockPath);
    return !!found?.isFile() && !found.isSymbolicLink() && !!identity
      && found.dev === identity.dev && found.ino === identity.ino
      && await readFile(lockPath, "utf8") === ownership;
  }
  try {
    identity = await handle.stat();
    await handle.writeFile(ownership, "utf8");
    await handle.sync();
    await handle.close();
  } catch (error) {
    await handle.close().catch(() => undefined);
    const found = await maybeLstat(lockPath).catch(() => undefined);
    if (identity && found && identity.dev === found.dev && identity.ino === found.ino) await unlink(lockPath).catch(() => undefined);
    throw error;
  }
  let released = false;
  return {
    owns,
    async release(repair) {
      if (released) return;
      released = true;
      if (await owns()) {
        await unlink(lockPath);
      } else {
        const displaced = displacedLeases.get(lockPath) ?? new Set();
        displaced.add({ owns, repair });
        displacedLeases.set(lockPath, displaced);
      }
    },
  };
}

async function acquireWorkspaceWriter(root: string): ReturnType<typeof acquireLock> {
  return acquireLock(root, randomUUID()).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new WorkspaceStorageError("busy", "Another writer owns the workspace lock.");
    throw error;
  });
}

/** Bind an explicit snapshot read to the same exclusive lease as a commit. */
export async function withWorkspaceSnapshotLock<T>(root: string, read: (assertLease: () => Promise<void>) => Promise<T>, assertDirectory?: () => Promise<void>): Promise<T> {
  const base = assertAbsoluteRoot(root);
  await assertDirectory?.();
  const stats = await lstat(base);
  if (!stats.isDirectory() || stats.isSymbolicLink()) throw new TypeError("Workspace root is not a regular directory");
  findWorkspaceFile(base);
  await assertWorkspaceWriterIdle(base);
  const problems = await recoverPendingWriteJournal(base, undefined, assertDirectory);
  if (problems.length) {
    await assertWorkspaceWriterIdle(base);
    throw new WorkspaceStorageError("read-only", "Workspace recovery needs attention.");
  }
  const lock = await acquireWorkspaceWriter(base);
  try {
    const assertLease = async () => {
      await assertDirectory?.();
      if (!(await lock.owns())) throw new WorkspaceStorageError("unstable", "Workspace moved during the disk read.");
    };
    await assertLease();
    // A writer could have left a journal between recovery and lock acquisition.
    const pending = await journalDirectories(base);
    if (!pending || pending.length) throw new WorkspaceStorageError("read-only", "Workspace recovery needs attention.");
    const result = await read(assertLease);
    await assertLease();
    return result;
  } finally {
    await lock.release();
  }
}

function operationRelative(operationId: string, child: string): string {
  if (!UUID_PATTERN.test(operationId)) throw new TypeError("Journal operation id must be a UUID");
  return validateRelativeFilePath(`${writeJournalDirectoryPath()}/${operationId}/${child}`);
}

function manifestPath(operationId: string): string {
  return operationRelative(operationId, "manifest.yaml");
}

function markerPath(operationId: string): string {
  return operationRelative(operationId, "committed");
}

function stagedPath(operationId: string, relativePath: string): string {
  return operationRelative(operationId, `new/${validateRelativeFilePath(relativePath)}`);
}

function backupPath(operationId: string, relativePath: string): string {
  return operationRelative(operationId, `backups/${validateRelativeFilePath(relativePath)}`);
}

async function writeStagedFile(root: string, relativePath: string, content: string): Promise<void> {
  const absolute = safeAbsolute(root, relativePath);
  await ensureSafeParents(root, relativePath, true);
  await writeFile(absolute, content, { flag: "wx" });
}

async function validateBackupSource(root: string, operationId: string, record: JournalFileRecord): Promise<void> {
  const relativePath = backupPath(operationId, record.path);
  await ensureSafeParents(root, relativePath, false);
  const backup = safeAbsolute(root, relativePath);
  const stats = await lstat(backup);
  if (!stats.isFile() || stats.isSymbolicLink()) throw new TypeError("Journal backup is not a regular file");
}

async function preflightBackups(root: string, operationId: string, records: readonly JournalFileRecord[]): Promise<void> {
  for (const record of records) {
    if (record.existed) await validateBackupSource(root, operationId, record);
  }
}

async function readManifest(root: string, operationId: string): Promise<WriteJournalManifest | undefined> {
  const path = manifestPath(operationId);
  try {
    const absolute = safeAbsolute(root, path);
    const stats = await lstat(absolute);
    if (!stats.isFile() || stats.isSymbolicLink()) return undefined;
    const parsed = JournalManifestSchema.safeParse(parse(await readFile(absolute, "utf8")));
    if (!parsed.success || parsed.data.operationId !== operationId) return undefined;
    const paths = new Set<string>();
    for (const record of parsed.data.files) {
      const safePath = validateManagedWorkspaceFilePath(record.path);
      if (paths.has(safePath)) return undefined;
      paths.add(safePath);
    }
    // An interrupted write must not overwrite a different root or create a second one.
    const target = selectWorkspaceFile(paths);
    const existing = findWorkspaceFile(root);
    if (target && existing && target !== existing) return undefined;
    return parsed.data;
  } catch {
    return undefined;
  }
}

async function restoreTarget(root: string, operationId: string, record: JournalFileRecord): Promise<void> {
  const target = safeAbsolute(root, record.path);
  await ensureSafeParents(root, record.path, true);
  const exists = await ensureRegularTarget(root, record.path);
  if (!record.existed) {
    if (exists) await unlink(target);
    return;
  }

  await validateBackupSource(root, operationId, record);
  const backup = safeAbsolute(root, backupPath(operationId, record.path));
  const directory = dirname(target);
  let temporary: string | undefined;
  for (let attempt = 0; attempt < 3 && !temporary; attempt += 1) {
    const candidate = join(directory, `.apicc-restore-${operationId}-${randomUUID()}`);
    try {
      await copyFile(backup, candidate, 1);
      temporary = candidate;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  if (!temporary) throw new Error("Could not prepare workspace recovery file");
  try {
    await rename(temporary, target);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
}

function manifestFor(operationId: string, records: JournalFileRecord[]): WriteJournalManifest {
  return { version: 1, operationId, files: records };
}

async function validMarker(root: string, operationId: string): Promise<boolean> {
  try {
    const path = safeAbsolute(root, markerPath(operationId));
    const stats = await lstat(path);
    if (!stats.isFile() || stats.isSymbolicLink()) return false;
    return (await readFile(path, "utf8")) === `${operationId}\n`;
  } catch {
    return false;
  }
}

async function journalDirectories(root: string): Promise<string[] | undefined> {
  const relativePath = writeJournalDirectoryPath();
  const absolute = safeAbsolute(root, relativePath);
  try {
    await ensureSafeParents(root, relativePath, false);
    const stats = await lstat(absolute);
    if (!stats.isDirectory() || stats.isSymbolicLink()) return undefined;
    return (await readdir(absolute, { withFileTypes: true }))
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    return undefined;
  }
}

export async function recoverPendingWriteJournal(
  root: string,
  faultInjector?: LoadFaultInjector,
  assertDirectory?: () => Promise<void>,
): Promise<LoadProblem[]> {
  const base = assertAbsoluteRoot(root);
  await assertDirectory?.();
  const problems: LoadProblem[] = [];
  let directories = await journalDirectories(base);
  if (directories === undefined) {
    return [{ file: writeJournalDirectoryPath(), message: "Write journal directory is not readable or is unsafe." }];
  }
  if (directories.length === 0) return problems;
  if (await hasLock(base)) {
    return [{ file: writerLockFilePath(), message: "Another writer owns the workspace lock." }];
  }

  const recoveryId = randomUUID();
  let lock: Awaited<ReturnType<typeof acquireLock>> | undefined;
  try {
    lock = await acquireLock(base, recoveryId);
  } catch {
    return [{ file: writerLockFilePath(), message: "Workspace recovery could not acquire the writer lock." }];
  }
  try {
    const assertRecoveryLease = async () => {
      await assertDirectory?.();
      if (!(await lock!.owns())) throw new WorkspaceStorageError("unstable", "Workspace moved during journal recovery.");
    };
    await assertRecoveryLease();
    directories = await journalDirectories(base);
    if (!directories) {
      problems.push({ file: writeJournalDirectoryPath(), message: "Write journal directory is not readable or is unsafe." });
      return problems;
    }
    for (const operationId of directories) {
      if (!UUID_PATTERN.test(operationId)) {
        problems.push({ file: writeJournalDirectoryPath(), message: "Write journal contains an unrecognized operation directory." });
        continue;
      }
      const operationPath = operationRelative(operationId, "manifest.yaml").slice(0, -"/manifest.yaml".length);
      const operationAbsolute = safeAbsolute(base, operationPath);
      const opStats = await maybeLstat(operationAbsolute);
      if (!opStats || !opStats.isDirectory() || opStats.isSymbolicLink()) {
        problems.push({ file: operationPath, message: "Write journal entry is not a regular directory." });
        continue;
      }
      const manifest = await readManifest(base, operationId);
      if (!manifest) {
        problems.push({ file: operationPath, message: "Write journal manifest is missing or invalid." });
        continue;
      }
      if (await validMarker(base, operationId)) {
        await assertRecoveryLease();
        try {
          await rm(operationAbsolute, { recursive: true, force: false });
        } catch {
          problems.push({ file: operationPath, message: "Completed write journal could not be cleaned." });
        }
        continue;
      }

      try {
        await preflightBackups(base, operationId, manifest.files);
        for (const record of [...manifest.files].reverse()) {
          await faultInjector?.("before-recovery-restore", record.path);
          await assertRecoveryLease();
          await restoreTarget(base, operationId, record);
        }
        await assertRecoveryLease();
        await rm(operationAbsolute, { recursive: true, force: false });
      } catch {
        problems.push({ file: operationPath, message: "Interrupted write could not be recovered; original files and journal were retained." });
      }
    }
  } finally {
    await lock.release().catch(() => undefined);
  }
  return problems;
}

function assertPlan(plan: WorkspaceWritePlan, deletions: readonly string[]): Array<{ path: string; action: "replace" | "delete"; content?: string }> {
  if (!plan || !(plan.files instanceof Map)) throw new TypeError("Write plan must contain a file map");
  const replacements = new Map<string, string>();
  const foldedPaths = new Set<string>();
  for (const [untrustedPath, content] of plan.files) {
    const path = validateManagedWorkspaceFilePath(untrustedPath);
    const folded = isWorkspaceFilePath(path) ? workspaceFilePath() : path.toLowerCase();
    if (foldedPaths.has(folded)) throw new TypeError("Write plan contains duplicate filesystem paths");
    foldedPaths.add(folded);
    if (typeof content !== "string") throw new TypeError("Write plan file content must be text");
    validateSerializedWorkspaceFile(path, content);
    replacements.set(path, content);
  }
  const deletePaths = new Set<string>();
  for (const untrustedPath of deletions) {
    const path = validateManagedWorkspaceFilePath(untrustedPath);
    const folded = isWorkspaceFilePath(path) ? workspaceFilePath() : path.toLowerCase();
    if (foldedPaths.has(folded) || deletePaths.has(folded)) throw new TypeError("Write plan contains duplicate or conflicting paths");
    foldedPaths.add(folded);
    deletePaths.add(folded);
  }
  const actions: Array<{ path: string; action: "replace" | "delete"; content?: string }> = [];
  for (const [path, content] of replacements) actions.push({ path, action: "replace", content });
  for (const path of deletions) actions.push({ path: validateRelativeFilePath(path), action: "delete" });
  return actions.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
}

/** Validate the whole candidate before filtering so a preserved path cannot be deleted or shadowed. */
export function changedWorkspaceFiles(plan: WorkspaceWritePlan, baseline: WorkspaceWritePlan, deletions: readonly string[]): WorkspaceWritePlan {
  assertPlan(plan, deletions);
  // Canonical equality retains the original bytes, including comments and omitted defaults.
  return { files: new Map([...plan.files].filter(([path, content]) => baseline.files.get(path) !== content)) };
}

async function checkWritableRoot(root: string, assertDirectory?: () => Promise<void>): Promise<void> {
  const revision = await calculateWorkspaceRevision(root);
  if (revision === "empty") {
    const recoveryProblems = await recoverPendingWriteJournal(root, undefined, assertDirectory);
    if (recoveryProblems.length > 0) {
      await assertWorkspaceWriterIdle(root);
      throw new WorkspaceStorageError("read-only", "Workspace has unresolved load or recovery problems and is read-only");
    }
    return;
  }
  const { decodeContractWorkspace } = await import("./contractFiles.js");
  const state = await decodeContractWorkspace(root, { assertDirectory });
  if (state.readOnly) {
    await assertWorkspaceWriterIdle(root);
    throw new WorkspaceStorageError("read-only", "Workspace has unresolved load or recovery problems and is read-only");
  }
}

export async function commitWritePlan(
  root: string,
  plan: WorkspaceWritePlan,
  options: SaveOptions,
): Promise<{ revision: string }> {
  const base = assertAbsoluteRoot(root);
  const actions = assertPlan(plan, options.deletions);
  await options.assertDirectory?.();
  await checkWritableRoot(base, options.assertDirectory);
  const beforeLockRevision = await calculateWorkspaceRevision(base);
  if (beforeLockRevision !== options.expectedRevision) throw new WorkspaceStorageError("revision-conflict", "Workspace revision conflict");

  const prospectiveFiles = new Map<string, Buffer>();
  for (const file of await listWorkspaceFiles(base)) {
    prospectiveFiles.set(file.path, await readFile(file.absolute));
  }
  // The encoder emits one canonical name. Journal the actual destination of an
  // existing workspace so backups, rollback, and revision hashes agree on disk.
  const existing = selectWorkspaceFile(prospectiveFiles.keys());
  if (existing) for (const action of actions) {
    if (action.action === "replace" && action.path === workspaceFilePath()) action.path = existing;
  }
  const originalFiles = new Map(prospectiveFiles);
  const originalBytes = new Map(actions.map(action => [action.path, prospectiveFiles.get(action.path)]));
  for (const action of actions) {
    if (action.action === "delete") prospectiveFiles.delete(action.path);
    else prospectiveFiles.set(action.path, Buffer.from(action.content!, "utf8"));
  }
  const plannedBytes = new Map(actions.map(action => [action.path, prospectiveFiles.get(action.path)]));
  const { validateProspectiveContractFiles } = await import("./contractFiles.js");
  const prospective = await validateProspectiveContractFiles(prospectiveFiles);
  if (prospective.readOnly) throw new Error("Write plan does not produce a structurally valid workspace");
  const plannedRevision = options.assertDirectory ? (() => {
    if (!prospectiveFiles.size) return "empty";
    const hash = createHash("sha256");
    for (const path of [...prospectiveFiles.keys()].sort()) hashDefinitionFile(hash, path, prospectiveFiles.get(path)!);
    return hash.digest("hex");
  })() : undefined;

  await mkdir(base, { recursive: true });
  const rootStats = await lstat(base);
  if (!rootStats.isDirectory() || rootStats.isSymbolicLink()) throw new TypeError("Workspace root is not a regular directory");
  await options.assertDirectory?.();
  const lock = await acquireWorkspaceWriter(base);
  const operationId = randomUUID();
  const operationPath = operationRelative(operationId, "manifest.yaml").slice(0, -"/manifest.yaml".length);
  const operationAbsolute = safeAbsolute(base, operationPath);
  let journalCreated = false;
  let manifestWritten = false;
  let committed = false;
  const applied: JournalFileRecord[] = [];
  const stagedRecords: JournalFileRecord[] = [];
  const assertWriteLease = async () => {
    await options.assertDirectory?.();
    if (!(await lock.owns())) throw new WorkspaceStorageError("unstable", "Workspace moved during the disk write.");
  };
  const matchesBytes = async (path: string, expected: Buffer | undefined) => {
    const current = await ensureRegularTarget(base, path);
    if (!current || !expected) return !current && !expected;
    return (await readFile(safeAbsolute(base, path))).equals(expected);
  };
  const assertRevision = () => { throw new WorkspaceStorageError("revision-conflict", "Workspace revision conflict"); };
  const repairReturnedJournal = async () => {
    if (!journalCreated) return;
    await assertWriteLease();
    if (!committed && manifestWritten) {
      for (const record of [...applied].reverse()) {
        await assertWriteLease();
        if (await matchesBytes(record.path, plannedBytes.get(record.path))) {
          await restoreTarget(base, operationId, record);
        }
      }
    }
    await assertWriteLease();
    await rm(operationAbsolute, { recursive: true, force: true });
  };

  let checkingDependencies = false;
  try {
    await assertWriteLease();
    const currentRevision = await calculateWorkspaceRevision(base);
    if (currentRevision !== options.expectedRevision) throw new WorkspaceStorageError("revision-conflict", "Workspace revision conflict");
    for (const action of actions) await ensureRegularTarget(base, action.path);
    await assertWriteLease();
    checkingDependencies = true;
    options.assertDependencies?.();
    checkingDependencies = false;

    const journalRoot = safeAbsolute(base, writeJournalDirectoryPath());
    await ensureDirectory(dirname(journalRoot));
    await ensureDirectory(journalRoot);
    await mkdir(operationAbsolute);
    journalCreated = true;

    for (const action of actions) {
      await assertWriteLease();
      const existed = await ensureRegularTarget(base, action.path);
      const record: JournalFileRecord = { path: action.path, action: action.action, existed };
      stagedRecords.push(record);
      if (existed) {
        const oldBytes = await readFile(safeAbsolute(base, action.path));
        await writeStagedFile(base, backupPath(operationId, action.path), oldBytes.toString("base64"));
        // Restore the exact original bytes, including non-UTF-8 files.
        await writeFile(safeAbsolute(base, backupPath(operationId, action.path)), oldBytes, { flag: "w" });
      }
      if (action.action === "replace") {
        await writeStagedFile(base, stagedPath(operationId, action.path), action.content!);
      }
    }
    const manifest = manifestFor(operationId, stagedRecords);
    await writeStagedFile(base, manifestPath(operationId), stringify(manifest));
    manifestWritten = true;
    await options.faultInjector?.("after-staging");
    if (findWorkspaceFile(base) !== existing) assertRevision();
    if (options.assertDirectory && await calculateWorkspaceRevision(base) !== options.expectedRevision) {
      assertRevision();
    }

    for (const record of stagedRecords) {
      await assertWriteLease();
      if (options.assertDirectory && !await matchesBytes(record.path, originalBytes.get(record.path))) assertRevision();
      const target = safeAbsolute(base, record.path);
      if (record.action === "replace") {
        await ensureSafeParents(base, record.path, true);
        await assertWriteLease();
        await rename(safeAbsolute(base, stagedPath(operationId, record.path)), target);
        applied.push(record);
        await options.faultInjector?.("after-replace", record.path);
      } else {
        const existedNow = await ensureRegularTarget(base, record.path);
        if (existedNow) { await assertWriteLease(); await unlink(target); }
        applied.push(record);
        await options.faultInjector?.("after-delete", record.path);
      }
    }

    await options.faultInjector?.("before-revision-calculation");
    await assertWriteLease();
    let revision = await calculateWorkspaceRevision(base);
    await options.faultInjector?.("before-committed-marker");
    if (findWorkspaceFile(base) !== selectWorkspaceFile(prospectiveFiles.keys())) assertRevision();
    if (plannedRevision !== undefined) {
      if (options.faultInjector) revision = await calculateWorkspaceRevision(base);
      if (revision !== plannedRevision) assertRevision();
    }
    await assertWriteLease();
    await writeStagedFile(base, markerPath(operationId), `${operationId}\n`);
    committed = true;
    // A completed definition transaction must never roll back because history is unavailable.
    // A subsequent observation records an unattributed gap instead of inventing a successful edit.
    try {
      const {recordProjectRevision}=await import("./projectRevisions.js");
      const changed = new Set(actions.map(action=>action.path.split("/").slice(0,4).join("/")));
      const previous=originalFiles.size && actions.some(a=>a.path.startsWith("groups/") && a.path.includes("/projects/"))
        ? await validateProspectiveContractFiles(originalFiles).catch(()=>undefined) : undefined;
      const workspaceId=prospective.workspace.id;
      for (const group of prospective.workspace.groups) for (const project of group.projects) {
        const path=`groups/${group.id}/projects/${project.id}`;
        if (!changed.has(path)) continue;
        const locator={workspaceId,groupId:group.id,projectId:project.id};
        const prior=previous && !previous.readOnly && previous.workspace.id===workspaceId
          ? previous.workspace.groups.find(g=>g.id===group.id)?.projects.find(p=>p.id===project.id) : undefined;
        const source=options.revisionSource?.source ?? (!prior ? "import" :
          actions.some(action=>action.action==="delete" && action.path.startsWith(path+"/")) ? "delete":"edit");
        try {
          if(prior) await recordProjectRevision(base,locator,prior,assertWriteLease);
          await recordProjectRevision(base,locator,project,assertWriteLease,source,options.revisionSource?.ref);
        } catch { /* Independent projects can still record their versions. */ }
      }
    } catch { /* The definition remains authoritative. */ }
    await assertWriteLease().then(() => rm(operationAbsolute, { recursive: true, force: false })).catch(() => undefined);
    return { revision };
  } catch (error) {
    if (checkingDependencies) throw error;
    // If the root moved, leave its own journal with that directory. Never
    // restore or remove staged files through a path now held by another root.
    await assertWriteLease();
    if (journalCreated && manifestWritten && applied.length > 0) {
      try {
        for (const record of [...applied].reverse()) {
          await options.faultInjector?.("before-rollback-restore", record.path);
          await assertWriteLease();
          if (options.assertDirectory && !await matchesBytes(record.path, plannedBytes.get(record.path))) continue;
          await restoreTarget(base, operationId, record);
        }
      } catch {
        throw new Error("Workspace write failed and rollback failed; recovery is required.");
      }
    }
    if (journalCreated) { await assertWriteLease(); await rm(operationAbsolute, { recursive: true, force: true }).catch(() => undefined); }
    if (error instanceof Error && error.message === "Workspace revision conflict") throw error;
    throw new Error("Workspace write failed; no success was recorded.");
  } finally {
    await lock.release(journalCreated ? repairReturnedJournal : undefined).catch(() => undefined);
  }
}

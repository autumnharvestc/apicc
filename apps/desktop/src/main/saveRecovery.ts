import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { ApiAsset, ApiRequest } from "@apitern/core";
import { sameProjectSaveValue } from "@apitern/core/collaboration/project-save";
import { PendingApiEditSchema, RecoveryScopeSchema, type InterruptedSave, type PendingApiEdit, type RecoveryScope } from "../shared/saveRecovery.js";
import { resolveWorkspaceDirectory } from "./workspaceDirectory.js";

type SecureStorage = {
  isEncryptionAvailable(): boolean;
  getSelectedStorageBackend?(): string;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
};
const RecordSchema = PendingApiEditSchema.extend({ owner: z.string().length(64), id: z.string().uuid() }).strict();

async function keyFor(value: RecoveryScope) {
  const scope = RecoveryScopeSchema.parse(value);
  const keys: unknown[] = [scope];
  if (scope.kind === "local") {
    const { device, inode } = await resolveWorkspaceDirectory(scope.root);
    if (!inode) throw new Error("workspace-identity-unavailable");
    keys.push(device.toString(), inode.toString());
  }
  return createHash("sha256").update(JSON.stringify(keys)).digest("hex");
}

function matches(edit: PendingApiEdit, latest: ApiAsset) {
  const { unit, submitted } = edit;
  if (unit === "request") return sameProjectSaveValue(submitted.contract.request, latest.contract.request);
  if (unit === "api") return sameProjectSaveValue(submitted, latest);
  const selected = (asset: ApiAsset) => asset.cases.find(item => item.id === unit.caseId && item.scope === unit.scope);
  const removed = edit.baseline.cases.filter(item => !submitted.cases.some(after => after.id === item.id && after.scope === item.scope));
  return !!selected(submitted) && sameProjectSaveValue(selected(submitted), selected(latest))
    && removed.every(item => !latest.cases.some(after => after.id === item.id && after.scope === item.scope));
}

function retainCurrentAccess(edit: ApiAsset, latest: ApiAsset) {
  function retain(request: ApiRequest, current?: ApiRequest) {
    request.auth = current?.auth ?? { kind: "none" };
    request.cookies = current?.cookies ?? [];
    for (const field of ["headers", "query", "pathParams"] as const) {
      const sensitive = (param: ApiRequest["headers"][number]) => param.kind === "componentRef"
        ? param.value !== undefined
        : /auth|cookie|token|secret|credential|password|access.?key|api.?key|signature|session/i.test(param.name);
      const existing = current?.[field] ?? [];
      if (request[field].some(sensitive) || existing.some(sensitive)) request[field] = existing;
    }
  }
  retain(edit.contract.request, latest.contract.request);
  for (const item of edit.cases) {
    if (!item.requestOverride) continue;
    const current = latest.cases.find(row => row.id === item.id && row.scope === item.scope);
    retain(item.requestOverride, current?.requestOverride);
  }
}

/** A crash can strand a save between the last trusted read and its receipt.
 * Store only validated contract definitions. Login bindings, resolved secrets,
 * debug values and execution authorizations are never part of a record. */
export function createSaveRecovery({ directory, storage }: { directory: string; storage: SecureStorage }) {
  const available = () => storage.isEncryptionAvailable() && storage.getSelectedStorageBackend?.() !== "basic_text";
  const path = (owner: string, id: string) => join(directory, owner + "." + z.string().uuid().parse(id) + ".pending");
  const current = new Set<string>();
  async function forget(scope: RecoveryScope, id: string) {
    const file = path(await keyFor(scope), id);
    await unlink(file).catch((e: NodeJS.ErrnoException) => { if (e.code !== "ENOENT") throw e; });
    current.delete(file);
  }
  async function begin(scope: RecoveryScope, edit: PendingApiEdit, id: string) {
    if (!available()) return;
    const owner = await keyFor(scope);
    const record = RecordSchema.parse({ ...edit, owner, id });
    const target = scope.kind === "local" ? scope.locator : scope.target;
    if (record.baseline.contract.id !== target.apiId || record.submitted.contract.id !== target.apiId) throw Error("save-target-changed");
    const payload = storage.encryptString(JSON.stringify(record));
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(path(owner, id), payload, { mode: 0o600, flag: "wx", flush: true });
  }
  async function track(scope: RecoveryScope, edit: PendingApiEdit, id: string = randomUUID()) {
    // Recovery is optional on machines without an OS key store. Never fall
    // back to a plaintext journal or interfere with the actual project CAS.
    try {
      if (!available()) return;
      const owner = await keyFor(scope);
      const file = path(owner, id);
      if (current.has(file)) return;
      await begin(scope, edit, id);
      current.add(file);
      return async () => {
        await unlink(file).catch(() => {});
        current.delete(file);
      };
    } catch { return; }
  }
  async function read(scope: RecoveryScope, verify: () => Promise<ApiAsset>): Promise<InterruptedSave[]> {
    if (!available()) return [];
    const names = await readdir(directory).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
      return [];
    });
    if (!names.length) return [];
    const owner = await keyFor(scope);
    const records = names.filter(name => name.startsWith(owner + ".") && name.endsWith(".pending") && !current.has(join(directory, name)));
    if (!records.length) return [];
    const latest = await verify();
    const target = scope.kind === "local" ? scope.locator : scope.target;
    if (latest.contract.id !== target.apiId || await keyFor(scope) !== owner) throw Error("save-target-changed");
    const result: InterruptedSave[] = [];
    for (const name of records) {
      try {
        const encrypted = await readFile(join(directory, name));
        const record = RecordSchema.parse(JSON.parse(storage.decryptString(encrypted)));
        if (record.owner !== owner || path(owner, record.id) !== join(directory, name)
          || record.baseline.contract.id !== target.apiId || record.submitted.contract.id !== target.apiId) continue;
        const { id, baseline, submitted, unit } = record;
        const matched = matches(record, latest);
        retainCurrentAccess(baseline, latest);
        retainCurrentAccess(submitted, latest);
        result.push({ id, baseline, submitted, unit, latest, matched });
      } catch { /* Partial, corrupted and foreign key-store records cannot be restored. */ }
    }
    return result;
  }
  return { begin, read, forget, track };
}
export type SaveRecovery = ReturnType<typeof createSaveRecovery>;

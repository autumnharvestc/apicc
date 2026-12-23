import { expect, it, vi } from "vitest";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createSaveRecovery } from "../../src/main/saveRecovery.js";
import { IDS, makeTempRoot, makeWorkspace, persistWorkspace, projectOne } from "./helpers/contract-assets.js";
import { createIpcDeps } from "../../src/main/ipc.js";
import { createSession } from "../../src/main/session.js";
import { IpcChannel } from "../../src/shared/channels.js";

const target = { collectionId: IDS.collectionOne, folderIds: [], apiId: IDS.sharedApi };
const locator = { ...target, projectId: IDS.projectOne, workspaceId: IDS.workspace, groupId: IDS.groupOne };
const scope = { kind: "online" as const, target, projectId: IDS.projectOne, context: { serverId: "https://example.test/api/v1",
  ownerId: "7", scope: { workspaceId: "8", groupId: "9", projectId: "10" } } };
const baseline = projectOne(makeWorkspace()).collections[0]!.apis[0]!;
const submitted = structuredClone(baseline);
submitted.contract.request.path = "/not-in-clear-text";
const edit = { unit: "request" as const, baseline, submitted };
function fakeSecureStorage() {
  const values = new Map<string, string>();
  return { isEncryptionAvailable: () => true,
    encryptString: vi.fn((value: string) => { const id = crypto.randomUUID(); values.set(id, value); return Buffer.from(id); }),
    decryptString: vi.fn((data: Buffer) => values.get(data.toString()) ?? "") };
}
it("uses fresh local definitions on reopening and clears a confirmed save without replaying a write", async () => {
  const temp = await makeTempRoot("apicc-interrupt-"), store = await makeTempRoot("apicc-journal-");
  const storage = fakeSecureStorage();
  const open = () => {
    const saveRecovery = createSaveRecovery({ directory: store.path, storage });
    const session = createSession({ saveRecovery });
    const bridge = createIpcDeps({ session, saveRecovery, pickDirectory: async () => "", saveFile: async () => "" });
    return { bridge, saveRecovery, session };
  };
  try {
    await persistWorkspace(temp.path, makeWorkspace());
    const first = open(), second = open();
    const { root } = await first.bridge.handle(IpcChannel.WsOpen, {}, temp.path);
    const local = { kind: "local" as const, root, locator };
    const old = await first.bridge.handle(IpcChannel.ApiGet, {}, locator);
    const id = crypto.randomUUID();
    await first.saveRecovery.track(local, edit, id);
    await second.bridge.handle(IpcChannel.WsOpen, {}, temp.path);
    await expect(second.bridge.handle(IpcChannel.ApiSaveRecovery, {}, { scope: local })).resolves.toMatchObject([{ id, matched: false }]);
    const writing = first.session.saveRequestDraft(locator, submitted.contract.request, old.sourceApiRevision);
    const verifying = first.session.verifyInterruptedApi(root, locator);
    const [, verified] = await Promise.all([writing, verifying]);
    expect(verified.contract.request.path).toEqual(submitted.contract.request.path);
    expect(storage.encryptString).toHaveBeenCalledTimes(2);
    expect(await readdir(store.path)).toHaveLength(1);
    await expect(second.bridge.handle(IpcChannel.ApiSaveRecovery, {}, { scope: local })).resolves.toMatchObject([{ id, matched: true }]);
    await expect(second.bridge.handle(IpcChannel.ApiSaveRecovery, {}, { scope: local, forget: id })).resolves.toEqual([]);
    expect(await readdir(store.path)).toEqual([]);
  } finally { await temp.dispose(); await store.dispose(); }
});
it("keeps an interrupted edit encrypted, verifies a fresh read and never returns it to another member or project", async () => {
  const temp = await makeTempRoot("apicc-interrupt-");
  const storage = fakeSecureStorage();
  const directory = join(temp.path, "journal");
  const open = () => createSaveRecovery({ directory, storage });
  try {
    const initial = open(), id = crypto.randomUUID();
    await initial.begin(scope, edit, id);
    const files = await readdir(directory);
    expect(files).toHaveLength(1);
    expect(await readFile(join(directory, files[0]!), "utf8")).not.toContain("not-in-clear-text");
    const check = vi.fn(async () => baseline);
    const after = open();
    expect(await after.read({ ...scope, context: { ...scope.context, ownerId: "8" } }, check)).toEqual([]);
    expect(await after.read({ ...scope, projectId: crypto.randomUUID() }, check)).toEqual([]);
    expect(check).not.toHaveBeenCalled();
    await expect(after.read(scope, check)).resolves.toMatchObject([{ id, matched: false, submitted }]);
    expect(check).toHaveBeenCalledOnce();
    await expect(after.read(scope, async () => { throw Error("access lost"); })).rejects.toThrow("access lost");
    await expect(after.read(scope, async () => submitted)).resolves.toMatchObject([{ id, matched: true }]);
    await after.forget(scope, id);
    expect(await readdir(directory)).toEqual([]);
  } finally { await temp.dispose(); }
});
it("rejects a different physical local workspace and ignores corrupt records without plaintext fallback", async () => {
  const temp = await makeTempRoot("apicc-interrupt-");
  const directory = join(temp.path, "journal"), storage = fakeSecureStorage();
  const local = { kind: "local" as const, root: temp.path, locator };
  try {
    const id = crypto.randomUUID(), recovery = createSaveRecovery({ directory, storage });
    await recovery.begin(local, edit, id);
    await expect(recovery.read({ ...local, root: directory }, async () => baseline)).resolves.toEqual([]);
    await expect(recovery.read(local, async () => baseline)).resolves.toHaveLength(1);
    const file = (await readdir(directory))[0]!;
    await writeFile(join(directory, file), "corrupted");
    await expect(recovery.read(local, async () => baseline)).resolves.toEqual([]);
    await recovery.forget(local, id);
    for (const unavailable of [{ isEncryptionAvailable: () => false }, { getSelectedStorageBackend: () => "basic_text" }]) {
      const disabled = createSaveRecovery({ directory, storage: { ...storage, ...unavailable } });
      await disabled.begin(local, edit, crypto.randomUUID());
      expect(await readdir(directory)).toEqual([]);
    }
  } finally { await temp.dispose(); }
});
it("allows only an explicit recovery of draft fields, never restored credentials or a stale authorization header", async () => {
  const temp = await makeTempRoot("apicc-interrupt-");
  const directory = join(temp.path, "journal"), storage = fakeSecureStorage();
  const draft = structuredClone(submitted);
  draft.contract.request.auth = { kind: "bearer", token: { id: "old-credential", policy: "shared" } };
  draft.contract.request.headers = [{ kind: "inline", name: "Authorization", value: "Bearer private-token", description: "",
    required: true, enabled: true, id: crypto.randomUUID(), schema: { kind: "scalar", type: "string" } }];
  const after = structuredClone(baseline);
  after.contract.request.auth = { kind: "bearer", token: { id: "new-credential", policy: "shared" } };
  try {
    const recovery = createSaveRecovery({ directory, storage });
    await recovery.begin(scope, { ...edit, submitted: draft }, crypto.randomUUID());
    const result = await recovery.read(scope, async () => after);
    expect(result[0]?.submitted.contract.request.auth).toEqual(after.contract.request.auth);
    expect(result[0]?.submitted.contract.request.headers).toEqual(after.contract.request.headers);
    expect(JSON.stringify(result)).not.toContain("private-token");
    expect(JSON.stringify(result)).not.toContain("old-credential");
    expect(result[0]?.submitted.contract.request.path).toBe("/not-in-clear-text");
  } finally { await temp.dispose(); }
});

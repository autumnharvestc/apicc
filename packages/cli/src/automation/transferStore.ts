import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, randomUUID } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve, toNamespacedPath } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";

type Kind = "workspace" | "merge" | "artifact" | "ai-preview" | "ai-candidate";
export const digest = (s: string | Uint8Array) => createHash("sha256").update(s).digest("hex");
const row = z.object({ expires: z.number().int().positive(), iv: z.instanceof(Uint8Array),
  tag: z.instanceof(Uint8Array), payload: z.instanceof(Uint8Array) });
const budget = 8 * 1024 * 1024;

function connect(root: string, scope: string) {
  const base = resolve(root), directory = join(base, "transfer-v1"), path = join(directory, scope + ".sqlite");
  for (const dir of [base, directory]) {
    mkdirSync(dir, { mode: 0o700, recursive: true });
    const stat = lstatSync(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(dir) !== dir) throw new Error("transfer-storage");
  }
  try { closeSync(openSync(path, "wx", 0o600)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new Error("transfer-storage");
  const sqlite: typeof import("node:sqlite") = createRequire(import.meta.url)("node:sqlite");
  return new sqlite.DatabaseSync(toNamespacedPath(path));
}

/** A short-lived receipt, never an OS path. Its random identifier is not stored beside the encrypted payload. */
export function transferStore(root: string, owner: unknown, kind: Kind) {
  const scope = digest(JSON.stringify([owner, kind]));
  const key = (id: string) => Buffer.from(hkdfSync("sha256", Buffer.from(id), Buffer.from(scope), "apicc.transfer.v1", 32));
  function use<T>(fn: (db: DatabaseSync) => T): T {
    let db: DatabaseSync | undefined;
    try {
      db = connect(root, scope);
      db.exec("PRAGMA busy_timeout=2000; PRAGMA secure_delete=ON; PRAGMA trusted_schema=OFF; BEGIN IMMEDIATE");
      db.exec("CREATE TABLE IF NOT EXISTS items (slot TEXT PRIMARY KEY, expires INTEGER, iv BLOB, tag BLOB, payload BLOB) STRICT");
      db.prepare("DELETE FROM items WHERE expires<=?").run(Date.now());
      const output = fn(db);
      db.exec("COMMIT");
      return output;
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("transfer-")) throw error;
      throw new Error("transfer-storage");
    } finally { db?.close(); }
  }
  function decode(id: string, raw: unknown) {
    try {
      const entry = row.parse(raw);
      const cipher = createDecipheriv("aes-256-gcm", key(id), entry.iv);
      cipher.setAAD(Buffer.from(String(entry.expires)));
      cipher.setAuthTag(entry.tag);
      const data = Buffer.concat([cipher.update(entry.payload), cipher.final()]);
      return { value: JSON.parse(data.toString("utf8")) as unknown, expiresAt: new Date(entry.expires).toISOString() };
    } catch { throw new Error("transfer-unavailable"); }
  }
  function load(id: string, consume: boolean) {
    const slot = digest(id);
    const raw = use(db => {
      const entry = db.prepare("SELECT expires,iv,tag,payload FROM items WHERE slot=? AND length(payload)<=?").get(slot, budget);
      if (entry && consume) db.prepare("DELETE FROM items WHERE slot=?").run(slot);
      return entry;
    });
    return decode(id, raw);
  }
  return {
    put(value: unknown) {
      const id = randomUUID(), data = Buffer.from(JSON.stringify(value));
      if (data.length > budget) throw new Error("transfer-budget");
      const iv = randomBytes(12), expires = Date.now() + 900000;
      const cipher = createCipheriv("aes-256-gcm", key(id), iv);
      cipher.setAAD(Buffer.from(String(expires)));
      const bytes = Buffer.concat([cipher.update(data), cipher.final()]);
      use(db => {
        const totals = db.prepare("SELECT count(*) AS n, sum(length(payload)) AS bytes FROM items").get()!;
        if (Number(totals.n) >= 32 || Number(totals.bytes) + bytes.length > 32 * 1024 * 1024) throw new Error("transfer-budget");
        db.prepare("INSERT INTO items VALUES (?,?,?,?,?)").run(digest(id), expires, iv, cipher.getAuthTag(), bytes);
      });
      return { id, expiresAt: new Date(expires).toISOString() };
    },
    get: (id: string) => load(id, false),
    consume: (id: string) => load(id, true),
    revokeArtifacts(ids: readonly string[]) {
      if (kind !== "artifact" || !ids.length || ids.length > 32 || new Set(ids).size !== ids.length)
        throw new Error("transfer-unavailable");
      use(db => {
        const read = db.prepare("SELECT expires,iv,tag,payload FROM items WHERE slot=? AND length(payload)<=?");
        const remove = db.prepare("DELETE FROM items WHERE slot=?");
        // Check every selection in this partition before removing any, within the same transaction.
        for (const id of ids) decode(id, read.get(digest(id), budget));
        for (const id of ids) remove.run(digest(id));
      });
    },
  };
}

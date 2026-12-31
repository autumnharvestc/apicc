import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { normalizeOnlineBaseUrl } from "../../shared/online/ownership.js";

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  getSelectedStorageBackend?(): string;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export interface TokenStoreDeps {
  dir: string;
  storage: SafeStorageLike;
  fileName?: string;
  platform?: NodeJS.Platform;
}

const Hint = z.object({ username:z.string(), method:z.enum(["password","oidc"]), preferredRemember:z.boolean().optional() }).strict();
type LoginHint = z.infer<typeof Hint>;
export interface TokenStore {
  save(baseUrl: string, token: string): void;
  load(baseUrl: string): string | null;
  clear(baseUrl: string): void;
  removeLegacyKey?(raw: string): void;
  available?(): boolean;
  getHint?(baseUrl: string): LoginHint | undefined;
  setHint?(baseUrl: string, hint?: LoginHint): void;
}

const RecordSchema = z.object({ encrypted:z.literal(true), token:z.string().min(1), checksum:z.string().min(1) });
const Envelope = z.object({ version:z.literal(2), baseUrl:z.string(), token:z.string().min(1) }).strict();
type Records = { servers:Record<string,z.infer<typeof RecordSchema>>; hints:Record<string, LoginHint> };
const sum = (value:string) => createHash("sha256").update(value,"utf8").digest("hex");
const unavailable = () => Error("secure-storage-unavailable");

export function createTokenStore({dir,storage,fileName,platform=process.platform}:TokenStoreDeps): TokenStore {
  const file = join(dir,fileName ?? "online-token.json");
  function available() {
    try {
      if (!storage.isEncryptionAvailable()) return false;
      return platform !== "linux" || ["gnome_libsecret","kwallet","kwallet5","kwallet6"].includes(storage.getSelectedStorageBackend?.() ?? "");
    } catch { return false; }
  }

  // Never truncate another server's credentials if a write fails during rotation.
  function write(all:Records) {
    const temp = file+"."+randomUUID()+".tmp";
    try {
      if (!Object.keys(all.servers).length && !Object.keys(all.hints).length) {
        rmSync(file,{force:true});
        return;
      }
      writeFileSync(temp,JSON.stringify(all),{encoding:"utf8",mode:0o600,flag:"wx",flush:true});
      renameSync(temp,file);
    } catch {
      try { rmSync(temp,{force:true}); } catch { /* best effort cleanup, protected records only */ }
      throw unavailable();
    }
  }

  function read(literalKeys=false): Records {
    const all:Records = {servers:Object.create(null),hints:Object.create(null)};
    if (!existsSync(file)) return all;
    let text:string;
    try { text = readFileSync(file,"utf8"); } catch { throw unavailable(); }
    let root:unknown;
    try { root = JSON.parse(text); } catch { console.warn("session-storage-invalid"); return all; }
    const parsed = z.object({servers:z.record(z.string(),z.unknown()),hints:z.record(z.string(),z.unknown()).optional()}).safeParse(root);
    if (!parsed.success) {
      console.warn("session-storage-invalid");
      if (root && typeof root==="object" && "encrypted" in root && root.encrypted===false) write(all);
      return all;
    }
    let scrub=false;
    const seen = new Set<string>();
    for (const [key,value] of Object.entries(parsed.data.servers)) {
      const record = RecordSchema.safeParse(value);
      if (!record.success) { scrub=true; continue; } // including every historical plaintext fallback
      if (literalKeys) { all.servers[key]=record.data; continue; }
      let baseUrl:string;
      try { baseUrl=normalizeOnlineBaseUrl(key); } catch { scrub=true; continue; }
      // Multiple legacy aliases must not silently select another account.
      if (seen.has(baseUrl)) { delete all.servers[baseUrl]; scrub=true; continue; }
      seen.add(baseUrl);
      all.servers[baseUrl]=record.data;
      if (key!==baseUrl) scrub=true;
    }
    for (const [key,value] of Object.entries(parsed.data.hints ?? {})) {
      const hint = Hint.safeParse(value);
      if (hint.success && (literalKeys || /^https?:\/\//.test(key))) all.hints[key]=hint.data;
    }
    if (scrub) write(all);
    return all;
  }

  return {
    available,
    removeLegacyKey(raw) {
      // Keep unrelated encrypted rows byte-for-byte, including old aliases.
      // Do not decrypt, normalize, migrate or dispatch to an invalid address.
      const all=read(true);
      if (!all.servers[raw] && !all.hints[raw]) return;
      delete all.servers[raw];
      delete all.hints[raw];
      write(all);
    },
    save(raw,token) {
      const baseUrl=normalizeOnlineBaseUrl(raw);
      if (!available() || !token) throw unavailable();
      const clear = JSON.stringify({version:2,baseUrl,token});
      let encrypted:Buffer;
      try {
        encrypted = storage.encryptString(clear);
        if (!encrypted.length) throw unavailable();
      } catch { throw unavailable(); }
      const all=read();
      all.servers[baseUrl]={encrypted:true,token:encrypted.toString("base64"),checksum:sum(clear)};
      write(all);
    },
    load(raw) {
      try {
        const baseUrl=normalizeOnlineBaseUrl(raw);
        const value=read().servers[baseUrl];
        if (!value || !available()) return null;
        const clear = storage.decryptString(Buffer.from(value.token,"base64"));
        if (sum(clear)!==value.checksum) throw unavailable();
        // The previous protected file contained a bare access token. Its server
        // still verifies it via /me and it cannot become a refresh credential.
        if (!clear.startsWith("{")) return clear || null;
        const envelope=Envelope.parse(JSON.parse(clear));
        return envelope.baseUrl===baseUrl ? envelope.token : null;
      } catch { console.warn("session-storage-unreadable"); return null; }
    },
    clear(raw) {
      const baseUrl=normalizeOnlineBaseUrl(raw);
      const all=read();
      if (!all.servers[baseUrl]) return;
      delete all.servers[baseUrl];
      write(all);
    },
    getHint(raw) {
      try { return read().hints[normalizeOnlineBaseUrl(raw)]; }
      catch { return undefined; }
    },
    setHint(raw,hint) {
      const baseUrl=normalizeOnlineBaseUrl(raw);
      const all=read();
      if (hint) all.hints[baseUrl]=Hint.parse(hint);
      else delete all.hints[baseUrl];
      write(all);
    },
  };
}

import { createHash, randomUUID } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve, toNamespacedPath } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { compileStressPlan, createProjectSnapshot, decodeContractProjectFiles, encodeContractProjectFiles,
  type ContractProject, type SavedStressPlan } from "@apitern/core";
import { loadSyncState } from "@apitern/core/sync";
import { AssetDeltaSchema } from "../contract/assets.js";

const hash = (input:unknown) => createHash("sha256").update(JSON.stringify(input)).digest("hex");
const itemSchema = z.object({
  kind:z.string(), action:z.string(), id:z.string(),
  fields:z.array(z.object({field:z.string(),before:z.string().optional(),after:z.string().optional()}).strict()),
  dependencies:z.array(z.string()), impacts:z.array(z.string()),
}).strict();
export type ChangeItem = z.infer<typeof itemSchema>;
const proposalSchema = z.object({
  proposalId:z.string().uuid(), previousProposalId:z.string().uuid().optional(),
  created:z.string(), revision:z.string(), after:z.string(),
  generation:z.string(), sourceProjectRef:z.string().optional(), sourceRevision:z.string().optional(),
  sourceOwner:z.object({workspaceId:z.string(),groupId:z.string(),projectId:z.string()}).strict().optional(),
  edits:z.array(z.unknown()), changes:z.array(itemSchema), delta:AssetDeltaSchema.pick({changes:true,deletes:true}),
}).strict();
type Proposal = z.infer<typeof proposalSchema>;
const rowSchema=z.object({
  payload:z.string(), confirmation:z.string(), status:z.enum(["draft","unknown","applied","conflict"]),
  verifiedRevision:z.string().nullable(),
});
export type StoredProposal = Proposal & Omit<z.infer<typeof rowSchema>,"payload">;

function safePath(path:string,directory:boolean) {
  const stat=lstatSync(path,{throwIfNoEntry:false});
  if (!stat) return false;
  const canonical=(value:string)=>process.platform==="win32"?value.toLowerCase():value;
  if (stat.isSymbolicLink() || canonical(path)!==canonical(realpathSync(path))
    || (directory?!stat.isDirectory():!stat.isFile()||stat.nlink!==1)) throw new Error("change-storage-unavailable");
  return true;
}

/** Private owner partition. No workspace file, server descriptor or draft path is accepted from the client. */
export function projectProposals(privateRoot:string, preferenceKey:string, contractId:string) {
  const scope=hash([preferenceKey,contractId]);
  const access=<T>(fn:(db:DatabaseSync)=>T):T=>{
    const root=resolve(privateRoot), dir=join(root,"change-proposals-v1");
    for(const path of [root,dir]){
      mkdirSync(path,{recursive:true,mode:0o700});
      if (!safePath(path,true)) throw new Error("change-storage-unavailable");
    }
    const file=join(dir,scope+".sqlite");
    if (!safePath(file,false)) {
      try { closeSync(openSync(file,"wx",0o600)); }
      catch(e) { if((e as NodeJS.ErrnoException).code!=="EEXIST"||!safePath(file,false)) throw new Error("change-storage-unavailable"); }
    }
    const sqlite:typeof import("node:sqlite")=createRequire(import.meta.url)("node:sqlite");
    const db=new sqlite.DatabaseSync(toNamespacedPath(file));
    try {
      db.exec("PRAGMA busy_timeout=2000; PRAGMA secure_delete=ON; PRAGMA trusted_schema=OFF; BEGIN IMMEDIATE");
      db.exec("CREATE TABLE IF NOT EXISTS proposals(scope TEXT,id TEXT PRIMARY KEY,payload TEXT,confirmation TEXT,status TEXT,verifiedRevision TEXT) STRICT");
      if(db.prepare("SELECT 1 FROM proposals WHERE scope<>?").get(scope)) throw new Error("change-storage-unavailable");
      const result=fn(db);
      db.exec("COMMIT");
      return result;
    } finally {db.close();}
  };
  const decode=(row:unknown):StoredProposal=>{
    if (!row) throw new Error("change-unavailable");
    const {payload,...receipt}=rowSchema.parse(row);
    const data=proposalSchema.parse(JSON.parse(payload));
    if (hash([scope,data])!==receipt.confirmation) throw new Error("change-unavailable");
    return {...data,...receipt};
  };
  function get(id:string) {
    const proposal=access(db=>decode(db.prepare(
      "SELECT payload,confirmation,status,verifiedRevision FROM proposals WHERE scope=? AND id=?").get(scope,id)));
    if (proposal.proposalId!==id) throw new Error("change-unavailable");
    return proposal;
  }
  function transition(draft:StoredProposal,status:"unknown"|"conflict"|"applied",revision?:string,expected=status==="applied"?"unknown":"draft") {
    const changed=access(db=>db.prepare(
      "UPDATE proposals SET status=?,verifiedRevision=? WHERE scope=? AND id=? AND confirmation=? AND status=?")
      .run(status,revision??null,scope,draft.proposalId,draft.confirmation,expected));
    if(!changed.changes && get(draft.proposalId).status!==status) throw new Error("change-state-conflict");
    return changed.changes===1;
  }
  return {
    get,
    list:()=>access(db=>db.prepare(
      "SELECT payload,confirmation,status,verifiedRevision FROM proposals WHERE scope=? ORDER BY rowid DESC").all(scope).map(decode)),
    create(input:Omit<Proposal,"proposalId"|"created">) {
      const draft=proposalSchema.parse({...input,proposalId:randomUUID(),created:new Date().toISOString()});
      const confirmation=hash([scope,draft]);
      const payload=JSON.stringify(draft);
      if (Buffer.byteLength(payload)>8*1024*1024) throw new Error("change-budget");
      access(db=>{
        const size=db.prepare("SELECT count(*) AS n,sum(length(CAST(payload AS BLOB))) AS bytes FROM proposals").get()!;
        if(Number(size.n)>=128||Number(size.bytes)+Buffer.byteLength(payload)>64*1024*1024) throw new Error("change-budget");
        db.prepare("INSERT INTO proposals VALUES(?,?,?,?, 'draft',NULL)").run(scope,draft.proposalId,payload,confirmation);
      });
      return get(draft.proposalId);
    },
    discard(id:string) {
      if(!access(db=>db.prepare("DELETE FROM proposals WHERE scope=? AND id=? AND status<>'unknown'").run(scope,id)).changes)
        throw new Error("change-unavailable");
    },
    // Commit the uncertain state BEFORE dispatch. Only the winner may send a write.
    claim:(draft:StoredProposal)=>transition(draft,"unknown"),
    conflict:(draft:StoredProposal)=>transition(draft,"conflict"),
    reject:(draft:StoredProposal)=>transition(draft,"conflict",undefined,"unknown"),
    verify:(draft:StoredProposal,revision:string)=>transition(draft,"applied",revision),
  };
}

export function projectChangeDelta(before:ContractProject,after:ContractProject) {
  const old=encodeContractProjectFiles(before).files, next=encodeContractProjectFiles(after).files;
  return {
    changes:[...next].filter(([path,content])=>old.get(path)!==content).map(([path,content])=>({path,content})),
    deletes:[...old.keys()].filter(path=>!next.has(path)),
  };
}

/** Personal stress plans and module synchronization are outside the contract file delta. */
export async function assertLocalChangeDependencies(root:string,groupId:string,before:ContractProject,
  after:ContractProject,changes:ChangeItem[],plans:SavedStressPlan[]) {
  const previous=createProjectSnapshot(before),candidate=createProjectSnapshot(after);
  for(const item of plans) {
    try {compileStressPlan(previous,item.plan);} catch {continue;}
    try {compileStressPlan(candidate,item.plan);} catch {throw new Error("change-local-plan");}
  }
  const affected=new Set<string>();
  for(const item of changes) {
    if(item.action==="move") {
      const from=item.fields.find(field=>field.field==="parent")?.before;
      if(from) affected.add(from.split("/")[0]!);
    }
    if(item.action==="delete"&&item.kind==="collection") affected.add(item.id);
  }
  if(!affected.size) return;
  const sync=await loadSyncState(root,{groupId,projectId:before.id});
  if(sync?.sources.some(item=>affected.has(item.source.moduleId))) throw new Error("change-sync-bound");
}

/** Decode and validate the exact file delta shown at preview, checking identity and round trip. */
export async function proposalCandidate(before:ContractProject,draft:Pick<Proposal,"after"|"delta">) {
  const files=new Map(encodeContractProjectFiles(before).files);
  for(const path of draft.delta.deletes) files.delete(path);
  for(const {path,content} of draft.delta.changes) files.set(path,content);
  const decoded=await decodeContractProjectFiles(files);
  if(!decoded.project||decoded.project.id!==before.id||decoded.readOnly||decoded.problems.length
    ||createProjectSnapshot(decoded.project).definitionRevision!==draft.after
    ||hash(projectChangeDelta(before,decoded.project))!==hash(draft.delta))
    throw new Error("change-invalid-candidate");
  return decoded.project;
}

import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { gzip, gunzip } from "node:zlib";
import { promisify } from "node:util";
import { z } from "zod";
import { createProjectSnapshot } from "../assets/snapshot.js";
import { ContractProjectSchema, type ContractProject } from "../contract/workspace.js";
import { calculateWorkspaceRevision, withWorkspaceSnapshotLock } from "./writeJournal.js";

const encode = promisify(gzip);
const decode = promisify(gunzip);
const maxBytes = 256 * 1024 * 1024;
const retentionDays = 90;
const entrySchema = z.object({
  version:z.string().regex(/^[1-9]\d{0,14}$/), actor:z.string().nullable(), source:z.string(),
  sourceRef:z.string().nullable(), createdAt:z.string().datetime(), manifestHash:z.string().regex(/^[a-f0-9]{64}$/),
  retentionDays:z.number(), checkpoint:z.string().nullable(), note:z.string().nullable(),
  bytes:z.number().int().min(1).max(maxBytes), file:z.string().uuid(),
}).strict();
type Entry = z.infer<typeof entrySchema>;
type RevisionLocator = {workspaceId:string;groupId:string;projectId:string;library?:true};
function namespace({workspaceId,groupId,projectId,library}:RevisionLocator) {
  return createHash("sha256").update(JSON.stringify([workspaceId,groupId,projectId,...(library?["stress-library"]:[])])).digest("hex");
}
type Lease = () => Promise<void>;
export type RevisionSource = {source:"import"|"sync"|"rollback"|"restore";ref?:string};

async function directory(root:string,id:string,lease:Lease) {
  z.string().regex(/^[a-f0-9]{64}$/).parse(id);
  let target=root;
  for(const part of [".apicc","revisions",id]) {
    target=join(target,part);
    await lease();
    await mkdir(target,{mode:0o700}).catch((e:NodeJS.ErrnoException)=>{if(e.code!=="EEXIST") throw e;});
    const stat=await lstat(target);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error("unsafe-revision-directory");
  }
  return target;
}
async function regular(path:string,limit:number) {
  const stat=await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink!==1 || stat.size>limit) throw Error("invalid-revision-file");
  return readFile(path);
}
async function openIndex(root:string,id:string,lease:Lease) {
  const dir=await directory(root,id,lease);
  const path=join(dir,"index.json");
  const raw=await regular(path,2*1024*1024).catch((e:NodeJS.ErrnoException)=>{
    if(e.code==="ENOENT")return undefined;
    throw e;
  });
  const entries=raw?z.array(entrySchema).max(100).parse(JSON.parse(raw.toString())):[];
  if (entries.some((item,i)=>i>0 && Number(item.version)>=Number(entries[i-1]!.version))) throw Error("invalid-revision-index");
  async function publish(name:string,bytes:Buffer) {
    await directory(root,id,lease);
    const temp=join(dir,randomUUID()+".tmp");
    const handle=await open(temp,"wx",0o600);
    try {
      try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
      await directory(root,id,lease);
      await rename(temp,join(dir,name));
    } catch(error) { await lease(); await unlink(temp).catch(()=>{}); throw error; }
  }
  async function save(rows=entries) {
    const bytes=Buffer.from(JSON.stringify(rows));
    if(bytes.length>2*1024*1024) throw Error("revision-capacity");
    await publish("index.json",bytes);
  }
  return {dir,entries,publish,save};
}

/** Must run under the workspace lease. The index is published after the definition commit marker.
 * If interrupted in between, the next observation records the actual disk content without attributing it. */
export async function recordProjectRevision(root:string,locator:RevisionLocator,project:ContractProject,lease:Lease,source?:string,ref?:string) {
  if(locator.projectId!==project.id) throw Error("revision-project-unavailable");
  const key=namespace(locator);
  const {entries,publish,dir,save}=await openIndex(root,key,lease);
  const manifestHash=createProjectSnapshot(project).definitionRevision;
  const cutoff=Date.now()-retentionDays*86400000;
  async function removeExpired(rows:Entry[]){
    for(const old of entries)if(!rows.includes(old)){
      await directory(root,key,lease);
      await unlink(join(dir,old.file+".gz")).catch(()=>{});
    }
  }
  if(entries[0]?.manifestHash===manifestHash){
    const kept=entries.filter((row,i)=>i===0||row.checkpoint||Date.parse(row.createdAt)>=cutoff);
    if(kept.length!==entries.length){await save(kept); await removeExpired(kept);}
    return kept;
  }
  const data=Buffer.from(JSON.stringify(project));
  if(data.length>maxBytes) throw Error("revision-capacity");
  const bytes=await encode(data);
  const next=entrySchema.parse({
    version:String(Number(entries[0]?.version??0)+1), actor:source?"本机":null, source:source??(entries.length?"external":"observed"),
    sourceRef:ref??null, createdAt:new Date().toISOString(), manifestHash, retentionDays, checkpoint:null,note:null,
    bytes:bytes.length,file:randomUUID()
  });
  const pinned=entries.filter(x=>x.checkpoint);
  let size=pinned.reduce((n,x)=>n+x.bytes,bytes.length);
  let count=pinned.length+1;
  if(size>maxBytes||count>100) throw Error("revision-capacity");
  const kept=entries.filter(row=>{
    if(row.checkpoint) return true;
    if(count>=100 || size+row.bytes>maxBytes || Date.parse(row.createdAt)<cutoff) return false;
    size+=row.bytes; count++;
    return true;
  });
  const rows=[next,...kept];
  await publish(next.file+".gz",bytes);
  // Only an index write failure may roll back the new blob. A later lease loss
  // during garbage collection must never invalidate the published index.
  await save(rows).catch(async error=>{await lease();await unlink(join(dir,next.file+".gz")).catch(()=>{});throw error;});
  await removeExpired(rows);
  return rows;

}

export function projectRevisions(root:string,locator:RevisionLocator,assertDirectory?:Lease) {
  const {projectId,groupId,workspaceId}=locator;
  const key=namespace(locator);
  function locked<T>(fn:(index:Awaited<ReturnType<typeof openIndex>>,lease:Lease)=>Promise<T>) {
    return withWorkspaceSnapshotLock(root,async lease=>fn(await openIndex(root,key,lease),lease),assertDirectory);
  }
  function pin(version:string,name:string,note?:string,remove=false) {
    return locked(async ({entries,save})=>{
      const row=entries.find(x=>x.version===version);
      if(!row || !name.trim() || name.length>100 || (note?.length??0)>500 || (remove?row.checkpoint!==name:!!row.checkpoint))
        throw Error("checkpoint-conflict");
      if(!remove && entries.filter(x=>x.checkpoint).length>=99) throw Error("revision-capacity");
      row.checkpoint=remove?null:name.trim();
      row.note=remove?null:note??null;
      await save();
    });
  }
  return {
    /** The desktop holds the same workspace lease for both the sidecar and its index.
     * A separate namespace avoids identifying an imported plan with its local copy. */
    async observeLibrary(plans:NonNullable<ContractProject["stressPlans"]>,lease:Lease,source?:"edit"|"delete"|"restore") {
      if(!locator.library) throw Error("revision-invalid-owner");
      const project=ContractProjectSchema.parse({id:projectId,name:"",globals:{},stressPlans:plans});
      return (await recordProjectRevision(root,locator,project,lease,source)).map(({bytes,file,...metadata})=>metadata);
    },
    /** The caller has already verified the committed files under this workspace
     * lease. Repair only this missing append, never a later or unrelated head. */
    async recordRestore(project: ContractProject, lease: Lease, previous: string, source: string) {
      const { entries } = await openIndex(root,key,lease);
      const digest = createProjectSnapshot(project).definitionRevision;
      const head = entries[0];
      if (head?.manifestHash === digest && head.source === "restore" && head.sourceRef === source) return head.version;
      if (project.id !== projectId || !head?.checkpoint || head.version !== previous || head.manifestHash === digest)
        throw Error("revision-conflict");
      const [entry] = await recordProjectRevision(root,locator,project,lease,"restore",source);
      if (!entry || entry.source !== "restore" || entry.sourceRef !== source || entry.manifestHash !== digest)
        throw Error("revision-conflict");
      return entry.version;
    },
    // A full quota must not prevent releasing a previously pinned revision.
    // Never use this unobserved list as a write baseline.
    retained(){
      return locked(async({entries})=>entries.map(({bytes,file,...metadata})=>metadata));
    },
    async list() {
      if(locator.library)throw Error("revision-invalid-owner");
      const {readStableContractWorkspace}=await import("./contractFiles.js");
      const disk=await readStableContractWorkspace(root,assertDirectory);
      if(disk.workspace.id!==workspaceId) throw Error("revision-project-unavailable");
      const project=disk.workspace.groups.find(group=>group.id===groupId)?.projects.find(p=>p.id===projectId);
      if(!project) throw Error("revision-project-unavailable");
      return withWorkspaceSnapshotLock(root,async lease=>{
        if(await calculateWorkspaceRevision(root)!==disk.revision) throw Error("revision-conflict");
        return (await recordProjectRevision(root,{workspaceId,groupId,projectId},project,lease)).map(({bytes,file,...meta})=>meta);
      },assertDirectory);
    },
    pin, unpin:(version:string,name:string)=>pin(version,name,undefined,true),
    read(version:string) {
      return locked(async({dir,entries})=>{
        const row=entries.find(entry=>entry.version===version);
        if(!row) throw Error("revision-unavailable");
        const data=await regular(join(dir,row.file+".gz"),maxBytes);
        if(data.length!==row.bytes) throw Error("invalid-revision-file");
        const project=ContractProjectSchema.parse(JSON.parse((await decode(data,{maxOutputLength:maxBytes})).toString()));
        if(project.id!==projectId||createProjectSnapshot(project).definitionRevision!==row.manifestHash) throw Error("invalid-revision-file");
        return project;
      });
    }
  };
}

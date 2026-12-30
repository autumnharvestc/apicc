import { createHash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { createSystemSecretStore, defaultCredentialPrivateRoot, type ApiRequest, type AuthBinding,
  type ContractFolder, type ContractProject, type CredentialScope, type SecretStore } from "@apitern/core";
import { ExecutionLocationSchema, ProjectRelativePathSchema, type ExecutionLocation } from "../contract/task.js";
import { MaterialRefSchema } from "../contract/materials.js";
import type { ProjectExecutionAgents } from "../contract/runtime.js";

export const ChangeMaterialEditSchema=z.object({
  kind:z.literal("material"),action:z.literal("bind"),apiId:z.string().uuid(),
  case:z.object({scope:z.string().min(1),id:z.string().min(1)}).strict().optional(),
  entryId:z.string().min(1).optional(),selectionRef:z.string().regex(/^[a-f0-9]{64}$/),location:ExecutionLocationSchema,
}).strict();
type Edit=z.infer<typeof ChangeMaterialEditSchema>;
type Credential=Exclude<AuthBinding,{kind:"none"|"componentRef"}>;
type Binding={kind:"credential";auth:Credential}|{kind:"attachment";file:{path:string}};
type Metadata={status:"indexed"|"available"|"missing"|"unavailable";version?:string;reason?:string};
type Item=Metadata & {kind:Binding["kind"];materialRef:string;selectionRef?:string;authKind?:string};
export type SelectedChangeMaterial={binding:Binding;item:Item};
type OnlineItem={kind:"credential"|"attachment";materialRef:string;version:string;status:string;hash?:string;paths?:string[]};
type Source={kind:"local";root:string;store?:SecretStore;credentialPrivateRoot?:string}
  |{kind:"online";items:OnlineItem[];bindingVersion:string;agents?:ProjectExecutionAgents};
export type ChangeMaterialContext={
  key:string;revision:string;owner:CredentialScope;project:ContractProject;source:Source;
};
const digest=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const unavailable=():never=>{throw Error("change-material-unavailable");};
const badLocation=():never=>{throw Error("change-material-location");};

function declared(project:ContractProject) {
  const all=new Map<string,Binding>();
  function add(item:Binding){all.set(JSON.stringify(item),item);}
  function auth(value?:AuthBinding) {
    if(value&&value.kind!=="none"&&value.kind!=="componentRef") add({kind:"credential",auth:value});
  }
  function request(req:ApiRequest) {
    auth(req.auth);
    if(req.protocol!=="http") return;
    const file=(item:{path:string;sampleBytes?:number})=>{
      if(item.sampleBytes===undefined) add({kind:"attachment",file:{path:item.path}});
    };
    if(req.body.kind==="binary") file(req.body.file);
    if(req.body.kind==="multipart") for(const entry of req.body.entries) if(entry.kind==="file") file(entry.file);
  }
  function visit(node:ContractFolder) {
    auth(node.settings?.auth);
    for(const api of node.apis) {
      request(api.contract.request);
      for(const row of api.cases) if(row.requestOverride) request(row.requestOverride);
    }
    node.folders.forEach(visit);
  }
  project.collections.forEach(visit);
  return {all,add};
}

async function localFile(root:string,path:string):Promise<Metadata> {
  const blocked:Metadata={status:"unavailable",reason:"unsafe-local-path"};
  if(!ProjectRelativePathSchema.safeParse(path).success) return blocked;
  try {
    const parts=path.split("/");
    let file=await realpath(root);
    for(const [index,part] of parts.entries()){
      file=join(file,part);
      const stat=await lstat(file,{bigint:true});
      if(stat.isSymbolicLink()) return blocked;
      if(index===parts.length-1){
        if(!stat.isFile()||stat.nlink!==1n) return blocked;
        const version=digest([stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].map(String));
        return {status:"available",version};
      }
      if(!stat.isDirectory()) return blocked;
    }
  } catch(error) {
    if((error as NodeJS.ErrnoException).code==="ENOENT") return {status:"missing",reason:"file-missing"};
    return {status:"unavailable",reason:"file-unavailable"};
  }
  return blocked;
}
const secretRef=(auth:Credential)=>auth.kind==="bearer"?auth.token:auth.kind==="basic"?auth.password:auth.value;

/** Only the public item may leave the host. The bindings may contain local file references and auth settings. */
export async function changeMaterialInventory(ctx:ChangeMaterialContext,location:ExecutionLocation) {
  const {source,key,revision,owner,project}=ctx;
  const {all,add}=declared(project);
  let runtime:unknown;
  if(location.kind==="agent") {
    if(source.kind!=="online") return badLocation();
    const agent=source.agents?.agents.find(row=>row.id===location.agentId);
    if(!agent||agent.availability!=="available"||!agent.acceptingJobs||!agent.runtime||agent.configuration.status!=="applied")
      return badLocation();
    runtime=[agent.runtime.sessionId,agent.policyVersion];
  }
  if(source.kind==="online"){
    const known=new Set(Array.from(all.values(),b=>b.kind==="credential"?secretRef(b.auth).id:undefined));
    for(const item of source.items) {
      if(item.kind==="credential"&&!known.has(item.materialRef))
        add({kind:"credential",auth:{kind:"bearer",token:{id:item.materialRef,policy:"test-auto"}}});
      if(item.kind==="attachment") for(const path of item.paths??[]) add({kind:"attachment",file:{path}});
    }
  }
  const items:Item[]=[];
  const resolved=new Map<string,SelectedChangeMaterial>();
  let store=source.kind==="local"?source.store:undefined;
  for(const binding of all.values()){
    const kind=binding.kind;
    let materialRef:string;
    let metadata:Metadata;
    let versionCheck:unknown;
    if(binding.kind==="credential"){
      const ref=secretRef(binding.auth);
      if(!MaterialRefSchema.safeParse(ref.id).success) continue;
      materialRef=ref.id;
      if(ref.policy!=="test-auto") metadata={status:"unavailable",reason:"unsupported-policy"};
      else if(source.kind==="local"){
        store??=createSystemSecretStore({privateRoot:source.credentialPrivateRoot??defaultCredentialPrivateRoot()});
        try {
          const entry=await store.metadata?.(owner,ref);
          metadata=entry?.state==="indexed"?{status:"indexed",version:entry.version,reason:"runtime-check-required"}:
            entry?.state==="missing"?{status:"missing",reason:"credential-missing"}:{status:"unavailable",reason:"metadata-unavailable"};
        } catch {metadata={status:"unavailable",reason:"metadata-unavailable"};}
      } else {
        const credential=source.items.find(row=>row.kind==="credential"&&row.materialRef===materialRef);
        metadata=credential?.status==="available"?{status:"available",version:credential.version}:
          !credential||credential.status==="missing"?{status:"missing",reason:"credential-missing"}:
          {status:"unavailable",reason:"credential-unavailable"};
      }
    } else {
      const {path}=binding.file;
      materialRef="file."+digest([key,path]);
      if(source.kind==="local") metadata=await localFile(source.root,path);
      else {
        const file=source.items.find(row=>row.kind==="attachment"&&row.paths?.includes(path));
        if(!file) metadata={status:"missing",reason:"attachment-unbound"};
        else {
          materialRef=file.materialRef;
          versionCheck=[source.bindingVersion,file.hash];
          metadata=file.status==="available"?{status:"available",version:file.version}:
            {status:"unavailable",reason:"attachment-unavailable"};
        }
      }
    }
    const item:Item={kind,materialRef,...metadata,...(binding.kind==="credential"&&{authKind:binding.auth.kind})};
    if(metadata.version&&(metadata.status==="available"||metadata.status==="indexed")) {
      item.selectionRef=digest([key,project.id,revision,location,runtime,materialRef,binding,metadata.version,versionCheck]);
      resolved.set(item.selectionRef,{binding,item});
    }
    items.push(item);
  }
  return {items,resolved};
}

export function proposalMaterialEdits(edits:unknown[]) {
  return edits.filter(edit=>!!edit&&typeof edit==="object"&&"kind" in edit&&edit.kind==="material")
    .map(row=>ChangeMaterialEditSchema.parse(row));
}
export async function selectChangeMaterials(ctx:ChangeMaterialContext,edits:Edit[]) {
  const location=edits[0]?.location;
  if(!location) return new Map<string,SelectedChangeMaterial>();
  if(edits.some(edit=>JSON.stringify(edit.location)!==JSON.stringify(location))) return badLocation();
  const {resolved}=await changeMaterialInventory(ctx,location);
  return new Map(edits.map(({selectionRef})=>[selectionRef,resolved.get(selectionRef)??unavailable()]));
}

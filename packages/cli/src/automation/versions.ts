import {createHash} from "node:crypto";
import {z} from "zod";
import {ContractProjectSchema,createProjectSnapshot,decodeContractProjectFiles,listContractWorkspaceDefinitionFiles,
  projectRevisions,redactAiText,type ContractProject} from "@apitern/core";
import {revisionChanges,revisionDraft,revisionItems,type RevisionChange} from "@apitern/execution/client/directory";
import {AssetDeltaSchema,ProjectAssetsSchema} from "@apitern/execution/contract";
import {assertLocalChangeDependencies,projectChangeDelta} from "@apitern/execution/host";
import {executionCapabilityFor} from "../mcp/executionCapabilities.js";
import {loadWorkspace,assertWorkspaceUsable} from "../workspace.js";
import {readLocalStressPlans} from "./stressCatalog.js";
import {projectReference,selectedProject} from "./scope.js";
import type {Operation,OperationContext} from "./operations.js";

const version=z.string().regex(/^[1-9]\d{0,18}$/);
const id=z.string().min(1).max(100);
const hash=(x:unknown)=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const text=(s?:string|null)=>s?redactAiText(s):undefined;
const entry=z.object({version,actor:z.string().nullish(),createdAt:z.string().datetime(),source:z.string().max(36),
  sourceRef:z.string().nullish(),checkpoint:z.string().nullish(),note:z.string().nullish(),manifestHash:z.string().regex(/^[a-f0-9]{64}$/),
  retentionDays:z.number().int()}).strict();
const ref=z.string().regex(/^object:[a-f0-9]{64}$/);
const selector=z.object({version,objectRef:ref.optional()});
const checkpoint=z.object({version,name:z.string().trim().min(1).max(100)});
const approval=selector.extend({confirmation:z.string().regex(/^[a-f0-9]{64}$/),revision:z.string().min(1).max(256)});

async function history(ctx:OperationContext){
  const {source,project,signal}=ctx;
  const cap=executionCapabilityFor(source);
  await cap.authenticate(signal);
  const {workspaceId,groupId,projectId}=project;
  const current=ContractProjectSchema.parse(project.snapshot.project);
  const projectRef=projectReference(source,project);
  const owner={workspaceId,groupId,projectId};
  const local=cap.kind==="local"?projectRevisions(cap.root,owner):undefined;
  const request=cap.kind==="online"?cap.projectRequest?.(projectId,signal):undefined;
  if(!local&&!request)throw Error("version-unavailable");
  const api="workspaces/"+workspaceId+"/projects/"+projectId+"/revisions";
  const groupQuery="?expectedGroupId="+encodeURIComponent(groupId);
  const origins=new Map<string,string>();
  const origin=(version:string)=>origins.has(version)?{sourceGroupId:origins.get(version),currentGroupId:groupId}:{};
  const read=async (v:string)=>{
    signal.throwIfAborted();
    if(local)return local.read(v);
    const stored=await request!("GET",api+"/"+v+groupQuery,undefined,ProjectAssetsSchema);
    // A revision keeps its source group. Require the current authenticated
    // binding, project identity and decoded contract before exposing it.
    if(project.binding.kind!=="online" || project.binding.groupId!==groupId ||
      stored.version!==v||stored.contractProjectId!==current.id||
      stored.projectId!==projectId||stored.workspaceId!==workspaceId||stored.format!=="contract-files-v1")throw Error("version-scope");
    const view=await decodeContractProjectFiles(new Map(stored.files.map(f=>[f.path,f.content])));
    if(!view.project||view.project.id!==current.id||view.readOnly||view.problems.length)throw Error("version-unavailable");
    origins.set(v,stored.groupId);
    return view.project;
  };
  const objectRef=(key:string)=>"object:"+hash([projectRef,current.id,key]);
  const changes=(before:ContractProject,after:ContractProject)=>{
    // Never expose the internal serialized revision keys. Include removed users
    // of an asset, preferring the current name when an object was also renamed.
    const byKey=new Map([...revisionItems(before),...revisionItems(after)].map(row=>[row.key,row]));
    return revisionChanges(before,after).map((item:RevisionChange)=>{
      const impacts=item.affected.map(key=>{
        const row=byKey.get(key);
        if(!row)throw Error("version-object");
        return {kind:row.asset,id:row.id,name:text(row.name),directory:text(row.location),objectRef:objectRef(key)};
      });
      return {kind:item.asset,id:item.id,objectRef:objectRef(item.key),name:text(item.name),change:item.change,
        affected:impacts.map(row=>row.objectRef),impacts,fields:item.fields.map(f=>({field:text(f.path),risk:f.risk}))};
    });
  };
  const preview=async(args:z.infer<typeof selector>)=>{
    const old=await read(args.version);
    const obj=args.objectRef?revisionItems(old).find(item=>objectRef(item.key)===args.objectRef):undefined;
    if(args.objectRef&&!obj)throw Error("version-object");
    const draft=obj?revisionDraft(current,old,obj.key,obj.name):old;
    const after=createProjectSnapshot(draft).definitionRevision;
    const revision=project.revision;
    const confirmation=hash(["restore-v1",projectRef,revision,args.version,args.objectRef,after,
      cap.kind==="online"?cap.generation:"local"]);
    return {draft,after,items:changes(current,draft),approval:{revision,version:args.version,objectRef:args.objectRef,confirmation}};
  };
  async function restore(args:z.infer<typeof approval>){
    if(args.revision!==project.revision)throw Error("version-conflict");
    const {draft,after,items,approval:actual}=await preview(args);
    if(actual.confirmation!==args.confirmation)throw Error("version-confirmation");
    if(!items.length)throw Error("version-unchanged");
    const ref=args.version;
    if(cap.kind==="local"){
      const disk=await loadWorkspace(ctx.registry,cap.root);
      assertWorkspaceUsable(disk);
      const projects=disk.workspace.groups.find(g=>g.id===groupId)?.projects;
      const existing=projects?.find(p=>p.id===projectId);
      if(!projects||!existing||disk.workspace.id!==workspaceId||createProjectSnapshot(existing).definitionRevision!==project.revision)
        throw Error("version-conflict");
      const all=listContractWorkspaceDefinitionFiles(disk.workspace);
      const removed=current.collections.filter(c=>!draft.collections.some(d=>d.id===c.id));
      await assertLocalChangeDependencies(cap.root,groupId,current,draft,
        removed.map(c=>({kind:"collection",action:"delete",id:c.id,fields:[],dependencies:[],impacts:[]})),
        await readLocalStressPlans(cap.root,project,signal));
      projects[projects.indexOf(existing)]=draft;
      const keep=new Set(listContractWorkspaceDefinitionFiles(disk.workspace));
      signal.throwIfAborted();ctx.onDispatch?.();
      const save={expectedRevision:disk.revision,preserveUnchanged:true,
        deletions:all.filter(file=>!keep.has(file)),revisionSource:{source:"restore" as const,ref}};
      await ctx.registry.getStorage()!.save(cap.root,disk.workspace,save);
    }else{
      if(project.binding.kind!=="online")throw Error("version-scope");
      const expectedVersion=project.binding.projectVersion;
      const delta=AssetDeltaSchema.parse({...projectChangeDelta(current,draft),expectedVersion,expectedGroupId:groupId,
        format:"contract-files-v1",contractProjectId:current.id});
      signal.throwIfAborted();ctx.onDispatch?.();
      const saved=await request!("POST",api+"/"+ref+"/restore",{expectedVersion,expectedGroupId:groupId,...(args.objectRef&&{draft:delta})},ProjectAssetsSchema);
      if(saved.projectId!==projectId||saved.groupId!==groupId||saved.workspaceId!==workspaceId||saved.contractProjectId!==current.id||
        saved.version===expectedVersion)throw Error("version-scope");
    }
    const latest=await selectedProject(source,{projectRef},signal);
    return {projectRef,version:ref,revision:latest.revision,
      status:latest.snapshot.definitionRevision===after?"applied":"unknown",scope:args.objectRef?"object":"project"};
  }
  return {projectRef,read,preview,changes,restore,current,objectRef,origin,
    list:()=>local?local.list():request!("GET",api+groupQuery,undefined,z.array(entry)),
    async pin(v:string,name:string,note?:string){
      signal.throwIfAborted();ctx.onDispatch?.();
      if(local)return note===undefined?local.unpin(v,name):local.pin(v,name,note);
      return request!("POST",api+"/"+v+(note===undefined?"/unpin":"/checkpoint"),{name,note,expectedGroupId:groupId},z.undefined());
    }};
}

const filters=z.object({version:version.optional(),actor:id.optional(),source:id.optional(),objectRef:ref.optional(),
  from:z.string().datetime().optional(),to:z.string().datetime().optional(),
  offset:z.number().int().min(0).default(0),limit:z.number().int().min(1).max(100).default(30)});
export const versionOperations:Operation[]=[
  {name:"revisions-list",access:"read",description:"查找项目历史、命名检查点和变更来源，执行快照单独保留。",input:filters,
    async execute(ctx,f:z.infer<typeof filters>){
      const h=await history(ctx), rows=await h.list();
      const items=[];
      for(const [index,row] of rows.entries()){
        if(f.version&&row.version!==f.version||f.actor&&row.actor!==f.actor||f.source&&row.source!==f.source||
          f.from&&Date.parse(row.createdAt)<Date.parse(f.from)||f.to&&Date.parse(row.createdAt)>Date.parse(f.to))continue;
        if(f.objectRef){
          const before=rows[index+1],after=await h.read(row.version);
          if(before?!h.changes(await h.read(before.version),after).some(r=>r.objectRef===f.objectRef):
            !revisionItems(after).some(r=>h.objectRef(r.key)===f.objectRef))continue;
        }
        items.push({version:row.version,source:row.source,actor:text(row.actor),checkpoint:text(row.checkpoint),
          createdAt:row.createdAt,retentionDays:row.retentionDays});
      }
      return {projectRef:h.projectRef,revision:ctx.project.revision,items:items.slice(f.offset,f.offset+f.limit),
        total:items.length,nextOffset:f.offset+f.limit<items.length?f.offset+f.limit:undefined};
    }},
  ...[true,false].map((pin):Operation=>({name:pin?"revisions-pin":"revisions-unpin",access:"write",description:pin?"创建命名检查点。":"按版本和原名解除检查点。",
    input:pin?checkpoint.extend({note:z.string().max(500).default("")}):checkpoint,async execute(ctx,args){
      const h=await history(ctx);
      await h.pin(args.version,args.name,pin?args.note:undefined);
      const updated=(await h.list()).find(r=>r.version===args.version);
      return {status:updated&&(pin?updated.checkpoint===args.name:!updated.checkpoint)?"applied":"unknown",projectRef:h.projectRef,version:args.version};
    }})),
  {name:"revisions-diff",access:"read",description:"对比两个历史版本或历史与当前项目，列出语义变化、风险和使用位置。",input:z.object({version,toVersion:version.optional()}),
    async execute(ctx,args){
      const h=await history(ctx);
      const items=h.changes(await h.read(args.version),args.toVersion?await h.read(args.toVersion):h.current);
      return {projectRef:h.projectRef,revision:ctx.project.revision,items,...h.origin(args.version)};
    }},
  {name:"revisions-preview",access:"read",description:"只预览恢复到历史版本的范围和影响。指定 objectRef 时保留其他对象。",input:selector,
    async execute(ctx,args){
      const h=await history(ctx);const {items,approval}=await h.preview(args);
      return {projectRef:h.projectRef,items,approval,confirmation:approval.confirmation,...h.origin(args.version)};
    }},
  {name:"revisions-restore",access:"write",description:"仅在原基线仍有效时应用经过核对的恢复，创建新修订。",input:approval,
    async execute(ctx,args){return (await history(ctx)).restore(args);}},
];

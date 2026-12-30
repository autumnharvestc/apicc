import {z} from "zod";
import {AttachmentPathsSchema,AttachmentSelectionSchema,AssetVersionSchema,MaterialRefSchema,
  EntityIdSchema,ProjectRelativePathSchema} from "@apitern/execution/contract";
import type {Operation,OperationContext} from "./operations.js";
import {team,confirmed,confirmation} from "./teamClients.js";

const bindingsSchema=z.object({version:AssetVersionSchema,attachmentPaths:AttachmentPathsSchema}).strict();
const usageSchema=z.array(z.object({kind:z.enum(["job","schedule"]),id:EntityIdSchema,attachmentPaths:AttachmentPathsSchema}).strict());
const bindInput=z.object({
  action:z.enum(["bind","unbind"]),path:ProjectRelativePathSchema.max(512),expectedVersion:AssetVersionSchema,
  selection:AttachmentSelectionSchema.optional(),
});
const readBindings=async(client:Awaited<ReturnType<typeof team>>)=>
  client.request("GET",client.project+"attachment-bindings",undefined,bindingsSchema);

export async function materialsCatalogue(ctx:OperationContext){
  const c=await team(ctx,"material.read");
  const credentials=await c.materials.listCredentials(c.scope,ctx.signal);
  const attachments=await c.materials.listAttachments(c.scope,ctx.signal);
  const bindings=await readBindings(c);
  const uses=c.access.capabilities.includes("history.read")?
    await c.request("GET",c.project+"attachment-uses",undefined,usageSchema):undefined;
  const refs=(paths:z.infer<typeof AttachmentPathsSchema>,id:string,version:string,hash:string)=>
    Object.keys(paths).filter(path=>paths[path]!.refId===id&&paths[path]!.version===version&&paths[path]!.hash===hash);
  const fixedUses=({refId,version,hash}:z.infer<typeof AttachmentSelectionSchema>)=>uses?.flatMap(usage=>{
    const paths=refs(usage.attachmentPaths,refId,version,hash);
    return paths.length?[{kind:usage.kind,id:usage.id,paths}]:[];
  });
  const items=[
    ...credentials.map(({refId,version,status})=>({kind:"credential" as const,materialRef:refId,version,status})),
    ...attachments.map(({refId,version,size,hash})=>({kind:"attachment" as const,materialRef:refId,version,hash,sizeBytes:size,
      status:"available",paths:refs(bindings.attachmentPaths,refId,version,hash),
      uses:fixedUses({refId,version,hash})})),
  ];
  const missing=Object.entries(bindings.attachmentPaths).filter(([,bound])=>!attachments.some(a=>
    a.refId===bound.refId&&a.version===bound.version&&a.hash===bound.hash))
    .map(([path,bound])=>({path,materialRef:bound.refId,version:bound.version,status:"unavailable",
      reason:attachments.some(a=>a.refId===bound.refId)?"version-changed":"unavailable",uses:fixedUses(bound)}));
  return {projectId:c.scope.projectId,bindingVersion:bindings.version,attachmentPaths:bindings.attachmentPaths,items,missing,
    usageCoverage:uses?"latest-100-jobs-and-schedules":"not-authorized",managedBy:["credential.manage","attachment.manage"]};
}

async function plan(ctx:OperationContext,input:z.infer<typeof bindInput>){
  const c=await team(ctx,"material.read","attachment.manage");
  const bindings=await readBindings(c);
  if(bindings.version!==input.expectedVersion)throw new Error("materials-conflict");
  const {path,action,selection}=input;
  if(path==="__proto__"||action==="bind"!==Boolean(selection))throw new Error("materials-invalid-binding");
  const previous=bindings.attachmentPaths[path];
  if(selection){
    const eligible=await c.materials.listAttachments(c.scope,ctx.signal);
    if(!eligible.some(item=>item.refId===selection.refId&&item.version===selection.version&&item.hash===selection.hash))
      throw new Error("materials-conflict");
  }
  const preview={action,path,expectedVersion:bindings.version,previous:previous??null,selection:selection??null};
  return {c,bindings,preview:{...preview,confirmation:confirmation(ctx,"materials-bind",preview)}};
}

export const materialOperations:Operation[]=[
  {name:"materials-list",access:"read",description:"列出项目材料的受控引用、可用版本和绑定状态。",input:z.object({}),execute:materialsCatalogue},
  {name:"materials-preview",access:"write",description:"预览默认绑定变化。已经固定的任务、快照和计划不变。",input:bindInput,
    async execute(ctx,input){return (await plan(ctx,input)).preview;}},
  {name:"materials-bind",access:"write",description:"按预览和预期版本绑定或解除项目内声明的附件路径。",
    input:bindInput.extend({confirmation:z.string().optional()}),async execute(ctx,input){
      const {bindings,c,preview}=await plan(ctx,input);
      confirmed(preview.confirmation,input.confirmation);
      if(!preview.previous&&!input.selection) throw new Error("materials-missing");
      const attachmentPaths={...bindings.attachmentPaths};
      if(input.selection)attachmentPaths[input.path]=input.selection;
      else delete attachmentPaths[input.path];
      const saved=await c.request("PUT",c.project+"attachment-bindings",{expectedVersion:bindings.version,attachmentPaths},bindingsSchema);
      const current=await readBindings(c);
      const item=current.attachmentPaths[input.path];
      if(current.version!==saved.version|| (input.selection?
        !item||item.version!==input.selection.version||item.hash!==input.selection.hash||item.refId!==input.selection.refId:item!==undefined))
        throw new Error("materials-conflict");
      return {version:current.version,path:input.path,status:"saved",appliesTo:"future-preparations"};
    }},
  {name:"materials-maintain",access:"write",cliOnly:true,
    description:"CLI 专用。通过受控标准输入轮换凭据或写入 Base64 附件，删除须核对版本。",
    input:z.object({kind:z.enum(["credential","attachment"]),action:z.enum(["save","delete"]),
      materialRef:MaterialRefSchema,expectedVersion:AssetVersionSchema,attachmentKind:z.enum(["file","network-public"]).optional()}),
    async execute(ctx,{kind,action,materialRef,expectedVersion,attachmentKind}){
      if(!ctx.cli||ctx.remote) throw new Error("team-forbidden");
      const credential=kind==="credential";
      const c=await team(ctx,credential?"credential.manage":"attachment.manage");
      if(c.actionScope)throw new Error("team-forbidden");
      if(action==="delete"){
        if(credential)await c.materials.removeCredential(c.scope,materialRef,expectedVersion,ctx.signal);
        else await c.materials.removeAttachment(c.scope,materialRef,expectedVersion,ctx.signal);
        return {kind,materialRef,status:"deleted"};
      }
      if(!ctx.readSecret)throw new Error("material-input-required");
      const value=await ctx.readSecret();
      if(!value||Buffer.byteLength(value)>16*1024*1024||!credential&&!/^[A-Za-z0-9+/]+={0,2}$/.test(value))
        throw new Error("material-input-invalid");
      const saved=credential?await c.materials.putCredential(c.scope,materialRef,{expectedVersion,value},ctx.signal):
        await c.materials.putAttachment(c.scope,{refId:materialRef,expectedVersion,kind:attachmentKind??"file",contentBase64:value},ctx.signal);
      if(saved.refId!==materialRef)throw new Error("materials-conflict");
      return {kind,materialRef,version:saved.version,status:"saved"};
    }},
];

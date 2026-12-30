import {z} from "zod";
import {redactAiText,type ContractFolder} from "@apitern/core";
import type {DeepReadonly} from "@apitern/core/assets/context";
import type {Operation,OperationContext} from "./operations.js";

const id=z.string().min(1).max(120);
const directory=z.object({collectionId:id,folderIds:z.array(id).max(60).optional(),apiId:id.optional()}).strict();
const selector=z.union([z.object({kind:z.literal("project")}).strict(),directory]);
type Scope=z.infer<typeof directory>;
type Item={kind:"collection"|"folder"|"api";id:string;name:string;description:string;scope:Scope;
  documentation?:string;version?:string;status?:string};
const query=z.object({scope:selector.optional(),offset:z.number().int().nonnegative().default(0),
  limit:z.number().int().min(1).max(100).default(30)});

function read(ctx:OperationContext,{scope:selected,offset,limit}:z.infer<typeof query>){
  const items:Item[]=[];
  const project=ctx.project.snapshot.project;
  const details={state:"saved",projectId:ctx.project.projectId,name:redactAiText(project.name),revision:ctx.project.revision,
    ...(!selected||"kind" in selected?{description:redactAiText(project.description??"")}:{})};
  if(selected&&"kind" in selected)return {...details,items};
  const scope=selected;
  let matched=0;
  function add(item:Item){
    if(matched++>=offset&&items.length<limit)items.push(item);
  }
  function visit(folder:DeepReadonly<ContractFolder>,collectionId:string,folderIds:string[]){
    if(matched>offset+limit)return;
    if(scope?.folderIds&&!folderIds.every((id,i)=>i>=scope.folderIds!.length||id===scope.folderIds![i]))return;
    const current={collectionId,folderIds};
    const depth=scope?.folderIds?.length??0;
    if(folderIds.length>=depth){
      if(!scope?.apiId)add({kind:folderIds.length?"folder":"collection",scope:current,id:folder.id,
        name:redactAiText(folder.name),description:redactAiText(folder.description??"")});
      for(const {contract,documentation} of folder.apis){
        if(scope?.apiId&&scope.apiId!==contract.id)continue;
        const {metadata}=contract;
        add({kind:"api",scope:{...current,apiId:contract.id},id:contract.id,name:redactAiText(metadata.name),
          description:redactAiText(metadata.description),documentation:redactAiText(documentation),
          version:redactAiText(metadata.version),status:metadata.status});
        if(matched>offset+limit)break;
      }
      if(scope?.apiId)return;
    }
    for(const child of folder.folders)visit(child,collectionId,[...folderIds,child.id]);
  }
  for(const collection of project.collections)
    if(!scope||collection.id===scope.collectionId)visit(collection,collection.id,[]);
  if(scope&&!matched)throw new Error("document-not-found");
  return {...details,items,...(matched>offset+limit&&{nextOffset:offset+limit})};
}

export const documentOperations:Operation[]=[
  {name:"documents-read",access:"read",description:"按项目、模块、目录或接口查看已保存的说明和版本。",
    input:query,async execute(ctx,input){return read(ctx,input);}},
  {name:"documents-export",access:"read",description:"仅导出所选范围的已保存说明和版本，按 nextOffset 续取。",
    input:query,async execute(ctx,input){
      const {items,...details}=read(ctx,input);
      return {...details,format:"text/plain",text:[details.name+" · "+details.revision,details.description,...items.map(item=>
        [item.name+(item.version?" · "+item.version:""),item.description,item.documentation].filter(Boolean).join("\n"))].filter(Boolean).join("\n\n")};
    }},
  {name:"documents-preview",access:"write",description:"预览所选项目、模块、目录或接口的说明变更。使用 changes-apply 确认写入。",
    input:z.object({revision:z.string(),scope:selector,text:z.string().max(128*1024)}),
    async execute(ctx,{scope,revision,text}){
      if(redactAiText(text)!==text)throw new Error("document-sensitive-value");
      const saved=read(ctx,{scope,offset:0,limit:1});
      const item=saved.items[0];
      const {collectionId,folderIds=[]}=item?.scope??{};
      const parent=!item||item.kind==="collection"?undefined:
        [collectionId,...(item.kind==="api"?folderIds:folderIds.slice(0,-1))].join("/");
      const fields=item?.kind==="api"?{documentation:text}:{description:text};
      const args={revision,edits:[{action:"update",kind:item?.kind??"project",id:item?.id??ctx.project.snapshot.project.id,
        ...(parent&&{parent}),fields}]};
      const {changeOperations}=await import("./changes.js");
      const preview=changeOperations.find(op=>op.name==="changes-preview")!;
      const draft=await preview.execute(ctx,preview.input.strict().parse(args));
      return {...draft,scope:item?.scope??scope,previous:item?.documentation??item?.description??saved.description,proposed:text};
    }},
];

import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  ApiAssetSchema, ApiRequestSchema, ApiTestCaseSchema, ContractCollectionSchema, ContractFolderSchema,
  ContractProjectSchema, createProjectSnapshot, DatasetAssetSchema, EnvironmentSchema, SuiteAssetSchema,
  WorkflowSchema, SavedStressPlanSchema, redactAiText, inspectWorkflowClosure, compileStressPlan, isDefaultCollectionId, parseDatasetContent,
  type ContractProject, type ContractFolder, type ApiAsset, type ApiRequest, type AuthBinding,
} from "@apitern/core";
import { applyDirectoryChange, locateContainer, subtreeAssets } from "@apitern/execution/client/directory";
import { guardPublishedWorkflows } from "@apitern/core/schema";
import { ChangeMaterialEditSchema, type SelectedChangeMaterial, type ChangeItem } from "@apitern/execution/host";

const uid=z.string().uuid();
const directory=z.string().max(8192).refine(path=>path.split("/").every(id=>uid.safeParse(id).success)).describe("模块根目录为 collectionId，子目录为 collectionId/folderId/…，均使用项目目录的实际 UUID。");
const name=z.string().trim().min(1).max(256);
const fields=z.record(z.string(),z.unknown()).describe("仅传需要更改的业务字段。接口用 name、request、responses、documentation。用例用 name、assertions、parameters、requestOverride 等，覆盖时传完整请求，设为 null 恢复继承。JSON 请求体使用 body.kind=json 和 body.content（JSON 字符串），不传业务凭据。");
const edit={action:z.enum(["create","update","delete"]),id:z.string().min(1).max(256).optional(),fields:fields.optional()};
const copy={includeCases:z.boolean(),includeDependencies:z.boolean().optional(),
  mappings:z.array(z.object({kind:z.enum(["variable","environment"]),source:name,target:name}).strict()).optional()};
const resource=z.enum(["api","folder"]);
export const editSchema=z.union([
  ChangeMaterialEditSchema,
  z.object({kind:z.literal("project"),action:z.literal("update"),id:uid,
    fields:z.object({description:z.string().max(128*1024)}).strict()}).strict(),
  z.object({...edit,kind:z.literal("collection"),id:uid.optional()}).strict(),
  z.object({...edit,kind:resource,id:uid.optional(),parent:directory}).strict(),
  z.object({kind:z.enum(["collection","folder","api"]),action:z.literal("order"),id:uid,parent:directory.optional(),before:uid.nullable()}).strict(),
  z.object({kind:resource,action:z.literal("move"),id:uid,parent:directory,target:directory,before:uid.nullable().optional()}).strict(),
  z.object({kind:resource,action:z.literal("copy"),id:uid,parent:directory,target:directory,name:name.optional(),...copy}).strict(),
  z.object({...edit,kind:z.literal("case"),apiId:uid.describe("所属接口的 id，取自当前项目 list-assets"),scope:name.describe("base 或目标环境 ID，与原用例的 scope 一致")}).strict(),
  z.object({...edit,kind:z.enum(["dataset","suite","workflow","environment","stressPlan"])}).strict(),
  z.object({kind:z.enum(["workflow","stressPlan"]),id:name,action:z.literal("copy"),fields:z.object({name}).strict()}).strict(),
]);
export type ChangeEdit=z.infer<typeof editSchema>;
type Fields=Record<string,unknown>;
const unavailable=():never=>{throw new Error("change-target-unavailable");};
const invalid=():never=>{throw new Error("change-invalid-edit");};
const broken=():never=>{throw new Error("change-invalid-reference");};
const sensitive=/(?:password|passwd|secret|authorization|cookie|api[-_]?key|token|private[-_]?key|credential)/i;

function uniqueName(names:string[],next:string) {
  if(names.includes(name.parse(next))) throw new Error("directory-name-conflict");
}
function assertFields(values:Fields,allowed?:string[]) {
  if(Object.keys(values).some(k=>["__proto__","prototype","constructor","id","formatVersion","status","executionVersion","updatedAt"].includes(k)
    ||(allowed&&!allowed.includes(k)))) invalid();
}
function merge(current:object|undefined,values:Fields) {
  const out:Fields={...current,...values};
  for(const [key,value] of Object.entries(values)) if(value===null) delete out[key];
  return out;
}
function show(path:string,value:unknown,parent?:Fields) {
  if (value===undefined) return undefined;
  const field=path.split(".").at(-1)!;
  if(sensitive.test(path)||/\b(auth|variables|parameters|rows|examples|content|defaultValue|dataDriver|file|body|requestSettings|settings)\b/.test(path)&&field!=="kind")
    return "已隐藏";
  if (typeof value==="boolean"||typeof value==="number") return String(value);
  if(typeof value==="string"&&field==="expected"&&parent?.target==="status"&&/^\d{3}$/.test(value)) return value;
  if (typeof value==="string"&&["name","description","protocol","method","status","scope","extends","path","baseUrl","type","kind",
    "target","op","match","from","to","port","action","version","workflowId","apiId","caseId","datasetId","environmentId","componentId",
    "collectionId","modelId","mode","connectionMode","executor"].includes(field))
    return redactAiText(value).slice(0,256);
  if (Array.isArray(value)) return String(value.length)+" 项";
  return "已隐藏";
}
function changedFields(before:object|undefined,after:object|undefined) {
  const changes:ChangeItem["fields"]=[];
  function walk(path:string,old:unknown,next:unknown,depth:number,parent?:Fields) {
    if(JSON.stringify(old)===JSON.stringify(next)) return;
    if(path==="id"||old===undefined&&(next===""||Array.isArray(next)&&!next.length)) return;
    if(changes.length>=250) throw new Error("change-budget");
    const array=Array.isArray(next??old);
    const mask=/\b(auth|variables|parameters|rows|examples|file|body|requestSettings|settings)\b/.test(path)||sensitive.test(path);
    if(depth<12&&!mask&&(next??old)&&typeof (next??old)==="object"&&
      (old===undefined||typeof old==="object")&&(next===undefined||typeof next==="object")) {
      const a=(old??{}) as Fields,b=(next??{}) as Fields;
      const keys=[...new Set([...Object.keys(a),...Object.keys(b)])];
      if(keys.length) {
        for(const key of keys) walk(array?path+"["+key+"]":(path?path+".":"")+redactAiText(key).slice(0,128),
          a[key],b[key],depth+1,b.target?b:a);
        return;
      }
    }
    let left=show(path,old,parent),right=show(path,next,parent);
    if(left===right) right="已修改（值已隐藏）";
    changes.push({field:path,before:left,after:right});
  }
  walk("",before,after,0);
  return changes;
}

function keepDeclaredAuth(before?:AuthBinding,after?:AuthBinding) {
  if(after&&after.kind!=="none"&&JSON.stringify(before)!==JSON.stringify(after))
    throw new Error("change-material-unavailable");
}
function keepDeclaredMaterials(before?:ApiRequest,after?:ApiRequest) {
  if(!after) return;
  keepDeclaredAuth(before?.auth,after.auth);
  if(after.protocol!=="http") return;
  const old=before?.protocol==="http"?before.body:undefined;
  if(after.body.kind==="binary"&&after.body.file.sampleBytes===undefined&&
      (old?.kind!=="binary"||old.file.path!==after.body.file.path)) throw new Error("change-material-unavailable");
  if(after.body.kind==="multipart") for(const entry of after.body.entries){
    if(entry.kind!=="file"||entry.file.sampleBytes!==undefined) continue;
    const previous=old?.kind==="multipart"?old.entries.find(e=>e.id===entry.id):undefined;
    if(previous?.kind!=="file"||previous.file.path!==entry.file.path) throw new Error("change-material-unavailable");
  }
}
function directoryEdit(project:ContractProject,edit:ChangeEdit,origin:ContractProject):ChangeItem {
  const {kind,action}=edit;
  if(kind!=="collection"&&kind!=="folder"&&kind!=="api") return invalid();
  const parent=("parent" in edit?edit.parent:undefined)??project.id;
  if(action==="order"||action==="move"||action==="copy") {
    if(action==="order"&&parent===project.id&&kind!=="collection") invalid();
    const base={type:kind,parent,ids:[edit.id]};
    const change=action==="order"?{...base,kind:action,before:edit.before}:
      action==="move"?{...base,type:edit.kind,kind:action,target:edit.target,before:edit.before}:
      {...base,type:edit.kind,kind:action,target:edit.target,name:edit.name,includeCases:edit.includeCases,
        includeDependencies:edit.includeDependencies,mappings:edit.mappings};
    const receipt=applyDirectoryChange(project,change,origin);
    const impacts=action==="order"?["display-order"]:["inheritance"];
    if(action==="copy") impacts.push(edit.includeCases?"include-cases":"exclude-cases","exclude-approvals","exclude-history",
      edit.includeDependencies?"include-dependencies":"exclude-dependencies");
    const target=action==="copy"?locateContainer(project,receipt.parent):undefined;
    const copiedName=target?.apis.find(a=>a.contract.id===receipt.ids[0])?.contract.metadata.name
      ??target?.folders.find(f=>f.id===receipt.ids[0])?.name;
    return {kind,action,id:receipt.ids[0]!,dependencies:[edit.id],impacts,
      fields:[{field:"parent",before:parent,after:receipt.parent},
        ...(copiedName?[{field:"name",after:redactAiText(copiedName)}]:[]),
        ...(action==="copy"?(edit.mappings??[]).map(mapping=>({field:mapping.kind,before:redactAiText(mapping.source),after:redactAiText(mapping.target)})):[]),
        ...(receipt.order?[{field:"order",after:receipt.order.join(",")}]:[])]};
  }
  const id=edit.id??(action==="create"?randomUUID():invalid());
  const values=edit.fields??{};
  if(action==="delete"&&edit.fields!==undefined) invalid();
  const container=kind==="collection"?undefined:locateContainer(project,parent);
  const siblings=container?[...container.folders,...container.apis.map(a=>({id:a.contract.id,name:a.contract.metadata.name}))]:project.collections;
  const sibling=siblings.find(item=>item.id===id);
  if(action==="create"?sibling:!sibling) unavailable();
  if((action==="create"||"name" in values)&&action!=="delete")
    uniqueName(siblings.filter(item=>item.id!==id).map(item=>item.name),name.parse(values.name));
  const result:ChangeItem={id,kind,action,fields:[],dependencies:container?[parent]:[],impacts:[]};
  if(kind==="api") {
    const items=container!.apis;
    const prior=items.find(item=>item.contract.id===id);
    const metadata={description:"",version:"1",tags:[],status:"draft",...prior?.contract.metadata};
    assertFields(values,["name","description","version","tags","request","responses","documentation"]);
    const {request,responses,documentation,...properties}=values;
    const old=prior?.contract.request;
    const updates=fields.parse(request??{});
    const definition={pathParams:[],query:[],cookies:[],headers:[],
      ...(updates.protocol===undefined||updates.protocol===old?.protocol?old:{}),...updates};
    const next=action==="delete"?undefined:ApiAssetSchema.parse({
      contract:{formatVersion:1,id,metadata:{...metadata,...properties},request:ApiRequestSchema.parse(definition),
        responses:responses??prior?.contract.responses??[]},
      cases:prior?.cases??[{id:randomUUID(),name:"base"}],documentation:documentation??prior?.documentation??"",
    });
    keepDeclaredMaterials(old,next?.contract.request);
    const details=(item?:ApiAsset)=>item&&({...item.contract.metadata,...item.contract.request,
      responses:item.contract.responses,documentation:item.documentation});
    result.fields=changedFields(details(prior),details(next));
    if(prior) items.splice(items.indexOf(prior),1,...(next?[next]:[]));
    else items.push(next!);
    if(!next) result.impacts.push("delete-cases:"+prior!.cases.length);
  } else {
    if(kind==="collection"&&isDefaultCollectionId(project.id,id)) invalid();
    const rows=container?container.folders:project.collections;
    const prior=rows.find(row=>row.id===id);
    assertFields(values,["name","description","settings","preOperations","postOperations",...(container?[]:["variables"])]);
    if(prior&&action==="delete"&&(prior.folders.length||prior.apis.length)) throw new Error("change-directory-not-empty");
    const data={...merge(prior,values),id};
    const next=action==="delete"?undefined:(container?ContractFolderSchema:ContractCollectionSchema).parse(data);
    keepDeclaredAuth(prior?.settings?.auth,next?.settings?.auth);
    result.fields=changedFields(prior,next);
    if(container) {
      if(prior) container.folders.splice(container.folders.indexOf(prior),1,...(next?[next]:[]));
      else container.folders.push(next!);
    } else {
      const idx=project.collections.findIndex(row=>row.id===id);
      project.collections.splice(idx<0?project.collections.length:idx,idx<0?0:1,...(next?[ContractCollectionSchema.parse(next)]:[]));
    }
    if("preOperations" in values||"postOperations" in values) result.impacts.push("script-approval-required");
    if("settings" in values||"variables" in values) result.impacts.push("inheritance");
  }
  if(action==="delete"&&project.directoryOrder) {
    const rank=project.directoryOrder[parent];
    if(rank) project.directoryOrder[parent]=rank.filter(value=>value!==id);
    delete project.directoryOrder[kind==="collection"?id:parent+"/"+id];
  }
  return result;
}

function caseEdit(project:ContractProject,edit:Extract<ChangeEdit,{kind:"case"}>):ChangeItem {
  const {kind,action,scope,apiId}=edit;
  const values=edit.fields??{};
  assertFields(values);
  const id=edit.id??(action==="create"?randomUUID():invalid());
  const api=project.collections.flatMap(subtreeAssets).find(a=>a.contract.id===apiId)??unavailable();
  const existing=api.cases.filter(row=>row.id===id&&row.scope===scope);
  if(existing.length!==(action==="create"?0:1)||action==="delete"&&edit.fields!==undefined) invalid();
  const prior=existing[0];
  const next=action==="delete"?undefined:ApiTestCaseSchema.parse({scope,...merge(prior,values),id});
  keepDeclaredMaterials(prior?.requestOverride??api.contract.request,next?.requestOverride);
  if(next) {
    name.parse(next.name);
    if(api.cases.some(c=>c!==prior&&c.id===id&&c.scope===next.scope)) invalid();
  }
  if(prior) api.cases.splice(api.cases.indexOf(prior),1,...(next?[next]:[]));
  else api.cases.push(next!);
  const impacts="preOperations" in values||"postOperations" in values?["script-approval-required"]:[];
  return {kind,action,id,dependencies:[apiId],impacts,fields:changedFields(prior,next)};
}

function otherEdit(project:ContractProject,edit:ChangeEdit):ChangeItem {
  if(edit.action==="order"||"parent" in edit||edit.kind==="material") return invalid();
  const {kind,action}=edit;
  const values=edit.fields??{};
  assertFields(values);
  const id=edit.id??(action==="create"?randomUUID():invalid());
  if(action==="delete"&&edit.fields!==undefined) invalid();
  const result:ChangeItem={kind,action,id,fields:[],dependencies:[],impacts:[]};
  function editRows<Row extends {name:string;id:string}>(rows:Row[],build:(data:Fields)=>Row) {
    const priors=rows.filter(item=>item.id===id);
    if(priors.length!==(action==="create"?0:1)) unavailable();
    const prior=priors[0];
    if(action==="copy") result.id=randomUUID();
    const next=action==="delete"?undefined:build({...merge(prior,values),id:result.id});
    if(next) uniqueName(rows.filter(item=>item.id!==next.id).map(item=>item.name),next.name);
    if(prior&&action!=="copy") rows.splice(rows.indexOf(prior),1,...(next?[next]:[]));
    else rows.push(next!);
    result.fields=changedFields(action==="copy"?undefined:prior,next);
    if(action==="copy") result.dependencies.push(id);
  }
  switch(kind) {
    case "dataset":
      editRows(project.datasets??=[],data=>{
        const {import:source,...rest}=data;
        if(source===undefined) return DatasetAssetSchema.parse({formatVersion:1,...rest});
        if("columns" in values||"rows" in values) invalid();
        const parsed=z.object({format:z.enum(["csv","json"]),content:z.string().max(1024*1024)}).strict().parse(source);
        return DatasetAssetSchema.parse({formatVersion:1,...rest,...parseDatasetContent(Buffer.from(parsed.content),parsed.format)});
      });
      break;
    case "suite":
      editRows(project.suites??=[],data=>SuiteAssetSchema.parse({formatVersion:1,...data}));
      break;
    case "workflow":
      editRows(project.workflows,data=>{
        const workflow=WorkflowSchema.parse({...data,executionVersion:2,...(action==="copy"&&{status:"draft"})});
        workflow.nodes.forEach((node,index)=>{node.position??={x:60+240*(index%4),y:80+140*Math.floor(index/4)};});
        return workflow;
      });
      break;
    case "environment":
      editRows(project.environments,data=>EnvironmentSchema.parse(data));
      result.impacts.push("inheritance");
      break;
    case "stressPlan":
      editRows(project.stressPlans??=[],data=>SavedStressPlanSchema.parse({...data,formatVersion:1,updatedAt:Date.now()}));
      result.impacts.push("stress-confirmation-required");
      break;
    default:return invalid();
  }
  return result;
}

/** Only references already owned by this project may be reused. Never resolve a secret or open a file here. */
function materials(project:ContractProject) {
  const found=new Set<string>();
  const auth=(binding?:AuthBinding)=>{
    if(binding&&binding.kind!=="none"&&binding.kind!=="componentRef") found.add(JSON.stringify(binding));
  };
  function request(req:ApiRequest) {
    auth(req.auth);
    if(req.protocol!=="http") return;
    if(req.body.kind==="binary") found.add(JSON.stringify(req.body.file));
    if(req.body.kind==="multipart") for(const entry of req.body.entries) if(entry.kind==="file") found.add(JSON.stringify(entry.file));
  }
  function walk(node:ContractFolder) {
    auth(node.settings?.auth);
    node.folders.forEach(walk);
    for(const api of node.apis) {
      request(api.contract.request);
      for(const c of api.cases) {
        if(c.requestOverride) request(c.requestOverride);
        if(c.dataDriver&&"sourcePath" in c.dataDriver) found.add(JSON.stringify(c.dataDriver));
      }
    }
  }
  project.collections.forEach(walk);
  return found;
}

function bindMaterial(project:ContractProject,edit:Extract<ChangeEdit,{kind:"material"}>,material?:SelectedChangeMaterial):ChangeItem {
  if(!material) throw new Error("change-material-unavailable");
  const {binding,item}=material;
  const api=project.collections.flatMap(subtreeAssets).find(a=>a.contract.id===edit.apiId)??unavailable();
  let request=api.contract.request;
  if(edit.case) {
    const row=api.cases.find(c=>c.id===edit.case!.id&&c.scope===edit.case!.scope)??unavailable();
    request=row.requestOverride??=structuredClone(request);
  }
  if(binding.kind==="credential"){
    if(edit.entryId) return invalid();
    request.auth=structuredClone(binding.auth);
    delete request.disableInheritedAuth;
  } else {
    if(request.protocol!=="http") return invalid();
    if(request.body.kind==="multipart"){
      const entry=request.body.entries.find(e=>e.id===edit.entryId);
      if(!entry||entry.kind!=="file") return invalid();
      entry.file={...binding.file};
    } else {
      if(edit.entryId) return invalid();
      if(request.body.kind==="binary") request.body.file={...binding.file};
      else if(request.body.kind==="none") request.body={kind:"binary",contentType:"application/octet-stream",file:{...binding.file}};
      else return invalid();
    }
  }
  return {kind:edit.kind,action:edit.action,id:edit.apiId,fields:[
    {field:binding.kind,after:item.materialRef},{field:"version",after:item.version},
    {field:"location",after:edit.location.kind==="local"?"local":"agent "+edit.location.agentId},
    ...(edit.case?[{field:"caseId",after:redactAiText(edit.case.id)},{field:"scope",after:redactAiText(edit.case.scope)}]:[]),
    ...(edit.entryId?[{field:"entryId",after:redactAiText(edit.entryId)}]:[]),
    ...(item.authKind?[{field:"auth",after:item.authKind}]:[]),
  ],dependencies:[],impacts:["runtime-check-required"]};
}
function verifyReferences(project:ContractProject,previous:ContractProject,changes:ChangeItem[],selected:Map<string,SelectedChangeMaterial>) {
  const snapshot=createProjectSnapshot(project);
  try {guardPublishedWorkflows(previous,project);} catch {broken();}
  const authorized=materials(previous);
  for(const {binding} of selected.values()) authorized.add(JSON.stringify(binding.kind==="credential"?binding.auth:binding.file));
  if([...materials(project)].some(key=>!authorized.has(key))) throw new Error("change-material-unavailable");
  if(snapshot.context.diagnostics.length) broken();
  for(const env of project.environments) {
    const seen=new Set([env.name]);
    let current=env;
    while(current.extends) {
      if(seen.has(current.extends)) broken();
      seen.add(current.extends);
      current=project.environments.find(row=>row.name===current.extends)??broken();
    }
    if(Object.keys(env.baseUrls).some(id=>!project.collections.some(c=>c.id===id))) broken();
  }
  for(const api of project.collections.flatMap(subtreeAssets)) for(const c of api.cases)
    if(c.scope!=="base"&&!project.environments.some(env=>env.name===c.scope)) broken();
  for(const wf of project.workflows) {
    try {inspectWorkflowClosure(project,wf.id,{allowDraft:true},"enablement");}
    catch {
      if(changes.some(c=>c.kind==="workflow"&&c.id===wf.id)) broken();
      try {inspectWorkflowClosure(previous,wf.id,{allowDraft:true},"enablement");} catch { continue; }
      broken();
    }
  }
  for(const item of project.stressPlans??[]) {
    if(item.plan.environmentId&&!project.environments.some(row=>row.id===item.plan.environmentId)) broken();
    try {compileStressPlan(snapshot,item.plan);} catch {broken();}
  }
  return snapshot;
}

export function applyEdits(before:ContractProject,edits:ChangeEdit[],origin?:ContractProject,selected=new Map<string,SelectedChangeMaterial>()) {
  const candidate=ContractProjectSchema.parse(before);
  if(origin&&edits.some(e=>e.action!=="copy"||(e.kind!=="api"&&e.kind!=="folder"))) invalid();
  const changes=edits.map((edit):ChangeItem=>{
    if("fields" in edit&&edit.fields&&"variables" in edit.fields
       &&Object.entries(fields.parse(edit.fields.variables)).some(([key,value])=>sensitive.test(key)
        ||typeof value!=="string"||redactAiText(value)!==value)) throw new Error("change-sensitive");
    switch(edit.kind) {
      case "project": {
        if(edit.id!==candidate.id) unavailable();
        const {description}=edit.fields;
        if(redactAiText(description)!==description) throw new Error("change-sensitive");
        const fields=changedFields({description:candidate.description},{description});
        if(description)candidate.description=description;
        else delete candidate.description;
        return {kind:edit.kind,action:edit.action,id:edit.id,fields,dependencies:[],impacts:[]};
      }
      case "collection":case "folder":case "api":return directoryEdit(candidate,edit,origin??candidate);
      case "case":return caseEdit(candidate,edit);
      case "material":return bindMaterial(candidate,edit,selected.get(edit.selectionRef));
      default:return otherEdit(candidate,edit);
    }
  });
  const project=ContractProjectSchema.parse(candidate);
  const snapshot=verifyReferences(project,before,changes,selected);
  const previous=createProjectSnapshot(before);
  for(const item of changes) {
    for(const ref of previous.context.referencesTo(item.id)) item.impacts.push(ref.ownerId+"."+ref.path);
    if(item.action==="delete") item.impacts.push("delete");
  }
  return {project,changes,after:snapshot.definitionRevision};
}

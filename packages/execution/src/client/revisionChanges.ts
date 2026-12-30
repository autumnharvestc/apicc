import { referencesFromApiAsset, referencesFromModelAsset, referencesFromComponentAsset, type ApiAsset, type ModelAsset, type ComponentAsset, type AssetReference,
  ContractProjectSchema, type ContractProject, type ContractCollection, type ContractFolder } from "@apitern/core/schema";
import { redactCommonCredentialText } from "@apitern/core/import/schema-mapping";
import { sameProjectSaveValue } from "@apitern/core/collaboration/project-save";
import { duplicateAsset, duplicateCase, locateContainer } from "./directoryChange.js";

const lists={workflow:"workflows",environment:"environments",model:"models",component:"components",suite:"suites",dataset:"datasets",stress:"stressPlans"} as const;
type Kind="project"|"module"|"folder"|"api"|"case"|keyof typeof lists;
type Item = {key:string;asset:Kind;id:string;name:string;location:string;parent:string;path:string[];data:unknown};
type Risk="review"|"breaking"|"compatible";
type Field={path:string;risk:Risk;before:string;after:string;description?:{omitted:boolean;masked:boolean}};
export type RevisionChange=Omit<Item,"data">&{previous?:string;change:"added"|"removed"|"moved"|"renamed"|"modified";fields:Field[];affected:string[]};

export function revisionItems(project:ContractProject) {
  const rows:Item[]=[];
  function add(asset:Kind,id:string,name:string,data:unknown,path:string[]=[],names:string[]=[],suffix=""){
    const parent=path.at(-1)??"";
    const key=JSON.stringify([asset,...(asset==="case"?[parent]:[]),id,suffix]);
    rows.push({asset,id,name,key,data,path,location:names.join(" / "),parent});
  }
  const {collections,workflows,environments,models,components,suites,datasets,stressPlans,...settings}=project;
  add("project",project.id,project.name,settings);
  function walk(container:ContractCollection|ContractFolder,path:string[],names:string[]){
    const {apis,folders,...data}=container;
    add(path.length?"folder":"module",data.id,data.name,data,path,names);
    const parents=[...path,data.id],trail=[...names,data.name];
    for(const folder of folders) walk(folder,parents,trail);
    for(const api of apis){
      const {id,metadata}=api.contract;
      add("api",id,metadata.name,{...api.contract,documentation:api.documentation},parents,trail);
      for(const row of api.cases) add("case",row.id,row.name,row,[...parents,id],[...trail,metadata.name],row.scope);
    }
  }
  for (const module of collections) walk(module,[],[]);
  for(const [asset,key] of Object.entries(lists) as [keyof typeof lists,typeof lists[keyof typeof lists]][]){
    for(const item of project[key]??[]) add(asset,item.id,item.name,item);
  }
  return rows;
}

// Mask before clipping so a selected context window cannot begin inside a credential.
function compareDescriptions(before:string,after:string) {
  const mask = (text:string) => redactCommonCredentialText(text)
    .replace(/(^|[\r\n])([ \t]*(?:set-cookie|cookie|authorization|proxy-authorization)\s*:[^\r\n]*)/gi, "$1****")
    .replace(/\b(?:bearer|basic)\s+[^\s,;]+/gi, "****")
    .replace(/(https?:\/\/)[^\s\/?#@]+@/gi, "$1****@")
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "****");
  const left=mask(before),right=mask(after);
  let offset=0;
  while(offset<left.length && left[offset]===right[offset]) offset++;
  const start=Math.max(left.length,right.length)<=400 ? 0 : Math.max(0,offset-100);
  const preview=(value:string) => (start ? "…" : "") + value.slice(start,start+400) + (value.length>start+400 ? "…" : "");
  return { before:preview(left), after:preview(right), description:{
    omitted:start>0 || Math.max(left.length,right.length)>400, masked:left!==before || right!==after,
  } };
}
function fieldChanges(before:unknown,after:unknown,showDescriptions:boolean):Field[]{
  const fields:Field[]=[];
  function visit(a:unknown,b:unknown,path:string,depth:number) {
    if(sameProjectSaveValue(a,b)) return;
    const obj=(v:unknown):v is Record<string,unknown>=>!!v && typeof v==="object";
    const name=path.split(".").at(-1)??"";
    if(name==="responses" && Array.isArray(a) && Array.isArray(b) &&
       [...a,...b].every(item=>typeof item?.id==="string")) {
      const left=new Map(a.map(row=>[row.id,row])),right=new Map(b.map(row=>[row.id,row]));
      let offset=0;
      for(const id of new Set([...left.keys(),...right.keys()])){
        const old=left.get(id),next=right.get(id);
        const code=next?.status??old?.status;
        visit(old,next,path+"."+(/^(?:[1-5][0-9]{2}|[1-5]XX|default)$/.test(code)?code:"#"+(++offset)),depth+1);
      }
      return;
    }
    if(depth<14 && obj(a)&&obj(b)&&!["enum","required"].includes(name) && !/^(values|variables|secrets|examples|example|value|default|payload|text|raw|authorization|auth|password|cookies|contentText)$/i.test(name)){
      for(const key of new Set([...Object.keys(a),...Object.keys(b)])){
        visit(a[key],b[key],path?path+"."+key:key,depth+1);
      }
      return;
    }
    const narrow=Array.isArray(a)&&Array.isArray(b)&&(name==="enum"?a.some(x=>!b.includes(x)):name==="required"&&b.some(x=>!a.includes(x)));
    const risk:Risk=narrow || (name==="required"&&b===true) || (["type","kind","status","modelId","componentId"].includes(name)&&a!==undefined) ||
      (name==="required"&&Array.isArray(b)&&b.length>0&&a===undefined) ||
      (obj(b)&&b.required===true && a===undefined) ||
      (b===undefined && /\b(responses|properties)\b/.test(path)) || (name==="enum"&&a===undefined) ? "breaking" :
      /^(metadata\.(name|description|tags|version)|name|documentation|description)$/.test(path)?"compatible":"review";
    if (showDescriptions && path==="metadata.description" && typeof a==="string" && typeof b==="string") {
      fields.push({path,risk,...compareDescriptions(a,b)});
      return;
    }
    const preview=(x:unknown)=>{
      if(x===undefined)return "—";
      if(["required","enum"].includes(name)&&Array.isArray(x)){
        const diff=Array.isArray(a)&&Array.isArray(b)?(x===a?a.filter(v=>!b.includes(v)):b.filter(v=>!a.includes(v))).length:0;
        return String(x.length)+(diff?" ("+(x===a?"−":"+")+diff+")":"");
      }
      if(["type","kind","status","method","minimum","maximum","required","minLength","maxLength","version","statusCode"].includes(name)&&!obj(x))return String(x).slice(0,60);
      return "•";
    };
    fields.push({path,risk,before:preview(a),after:preview(b)});
  }
  visit(before,after,"",0);
  return fields;
}

/** Build the inverse graph once per snapshot. Case IDs have meaning only inside their API. */
function impactIndex(items:Item[],validate?:Set<string>) {
  const byKind=new Map<string,string[]>(),edges=new Map<string,Set<string>>();
  const identity=(kind:Kind,id:string,parent="")=>JSON.stringify([kind,id,parent]);
  for(const item of items){
    const key=identity(item.asset,item.id,item.asset==="case"?item.parent:"");
    const values=byKind.get(key)??[];
    values.push(item.key);byKind.set(key,values);
  }
  const apis=new Map(items.filter(item=>item.asset==="api").map(item=>[item.id,item.data as ApiAsset["contract"]]));
  // Input mappings, payloads, schema property names and examples are arbitrary business data.
  // Traverse only reference-bearing structures from the corresponding contract.
  type Target={kind?:string;workflowId?:string;apiId?:string;caseId?:string;scope?:string;caseScope?:string;
    collectionId?:string;folderIds?:string[];branches?:Target[]};
  type Plan={target?:Target;scenarios?:{target:Target}[];environmentId?:string;lifecycle?:Record<string,Target>};
  for(const item of items){
    function edge(kind:Kind,id:string,parent="",scope?:string){
      const targets=byKind.get(identity(kind,id,parent))??[];
      if(validate?.has(item.key) && (!targets.length || (scope!==undefined&&!targets.some(k=>JSON.parse(k)[3]===scope)))) {
        throw Error("revision-dependency:"+kind);
      }
      for(const key of targets){
        if(key===item.key || scope!==undefined && JSON.parse(key)[3]!==scope)continue;
        const keys=edges.get(key)??new Set<string>();
        keys.add(item.key);edges.set(key,keys);
      }
    }
    if(item.asset==="case")edge("api",item.parent);
    else if(item.parent) edge(item.path.length===1?"module":"folder",item.parent);
    function target(row?:Target){
      if(!row)return;
      if(row.workflowId)edge("workflow",row.workflowId);
      if(row.collectionId)edge("module",row.collectionId);
      for(const id of row.folderIds??[])edge("folder",id);
      if(row.apiId){
        edge("api",row.apiId);
        if(row.caseId)edge("case",row.caseId,row.apiId,row.caseScope??row.scope);
      }
    }
    function dependencies(refs:AssetReference[]){
      for(const ref of refs)edge(ref.expectedKind==="model"||ref.expectedKind==="dataset"?ref.expectedKind:"component",ref.targetId);
    }
    switch(item.asset){
      case "api":
      case "case":{
        const contract=apis.get(item.asset==="case"?item.parent:item.id);
        if(!contract)break;
        const cases=item.asset==="case"?[item.data as ApiAsset["cases"][number]]:[];
        const refs=referencesFromApiAsset({contract,cases} as ApiAsset);
        dependencies(cases.length?refs.filter(ref=>ref.path.startsWith("cases[")):refs);
        break;
      }
      case "model":dependencies(referencesFromModelAsset(item.data as ModelAsset));break;
      case "component":dependencies(referencesFromComponentAsset(item.data as ComponentAsset));break;
      case "workflow":{
        const flow=item.data as {nodes:Target[];onError?:Target;finally?:Target};
        target(flow.onError);target(flow.finally);
        for(const node of flow.nodes){
          if(node.kind==="parallel")node.branches?.forEach(target);
          else if(node.kind==="request"||node.kind==="subflow"||node.kind==="loop")target(node);
        }
        break;
      }
      case "stress":{
        const saved=item.data as Plan & {plan?:Plan};
        const plan=saved.plan??saved;
        target(plan.target);
        plan.scenarios?.forEach(row=>target(row.target));
        Object.values(plan.lifecycle??{}).forEach(target);
        if(plan.environmentId)edge("environment",plan.environmentId);
        break;
      }
      case "suite":{
        const suite=item.data as {selection?:{entries?:Target[];collectionIds?:string[]};cases?:Target[];environmentId?:string;datasetId?:string};
        if(suite.datasetId)edge("dataset",suite.datasetId);
        if(suite.environmentId)edge("environment",suite.environmentId);
        for(const id of suite.selection?.collectionIds??[])edge("module",id);
        (suite.selection?.entries??suite.cases)?.forEach(target);
        break;
      }
    }
  }
  return (key:string)=>{
    const affected=new Set(edges.get(key));
    for(const child of affected)for(const consumer of edges.get(child)??[])affected.add(consumer);
    affected.delete(key);
    return affected;
  };
}
export function revisionChanges(before:ContractProject,after:ContractProject,options:{showDescriptions?:boolean}={}):RevisionChange[] {
  if(before.id!==after.id) throw Error("revision-identity-conflict");
  const left=revisionItems(before),right=revisionItems(after);
  const prev=new Map(left.map(row=>[row.key,row])),next=new Map(right.map(row=>[row.key,row]));
  const priorImpact=impactIndex(left),nextImpact=impactIndex(right);
  const result:RevisionChange[]=[];
  for(const key of new Set([...prev.keys(),...next.keys()])){
    const a=prev.get(key),b=next.get(key);
    if(a&&b&&a.parent===b.parent&&sameProjectSaveValue(a.data,b.data))continue;
    const {data,...item}=(b??a)!;
    const affected=new Set([...priorImpact(key),...nextImpact(key)]);
    const fields=a&&b?fieldChanges(a.data,b.data,item.asset==="api" && !!options.showDescriptions):[];
    if(a&&b&&a.parent===b.parent&&!fields.length)continue;
    result.push({...item,previous:a?.name,change:!a?"added":!b?"removed":a.parent!==b.parent?"moved":a.name!==b.name?"renamed":"modified",
      fields,affected:[...affected]});
  }
  return result;
}

export function validateRevisionDependencies(project:ContractProject,asset:Kind,id:string) {
  const items=revisionItems(project);
  impactIndex(items,new Set(items.filter(item=>item.asset===asset&&item.id===id).map(item=>item.key)));
}

export function revisionDraft(current:ContractProject,historical:ContractProject,key:string,name:string,copy=false,edits:{description?:string;version?:string}={},library=false) {
  if(historical.id!==current.id || !name.trim()) throw Error("revision-identity-conflict");
  const source=revisionItems(historical).find(row=>row.key===key);
  if(!source)throw Error("revision-unavailable");
  const draft=ContractProjectSchema.parse(current);
  const currentItems=revisionItems(draft);
  const existing=currentItems.find(row=>row.key===key);
  const row=existing??source;
  if(row.asset==="api"||row.asset==="case"){
    const path=(x:Item)=>x.asset==="case"?x.path.slice(0,-1):x.path;
    const container=(project:ContractProject,x:Item)=>{
      try {return locateContainer(project,path(x).join("/"));}catch{throw Error("revision-parent");}
    };
    const owner=row.asset==="case"?currentItems.find(x=>x.asset==="api"&&x.id===row.parent):row;
    if(!owner)throw Error("revision-parent");
    const old=container(historical,source),target=container(draft,owner);
    if(!old || !target || !("apis" in target)) throw Error("revision-parent");
    if(row.asset==="api"){
      const api=old.apis.find(a=>a.contract.id===source.id);
      if(!api)throw Error("revision-parent");
      const value=copy?duplicateAsset(api,true):structuredClone(api);
      value.contract.metadata.name=name.trim();
      if(edits.description!==undefined)value.contract.metadata.description=edits.description;
      if(edits.version!==undefined)value.contract.metadata.version=edits.version;
      const index=target.apis.findIndex(item=>item.contract.id===value.contract.id);
      if(target.apis.some(a=>a.contract.id!==value.contract.id&&a.contract.metadata.name===value.contract.metadata.name))throw Error("revision-name");
      // The API and each case are independent revision items. Never roll back
      // other editors' cases when restoring the definition of a live API.
      if(index>=0)value.cases=target.apis[index]!.cases;
      target.apis.splice(index<0?target.apis.length:index,index<0?0:1,value);
    } else {
      const api=target.apis.find(a=>a.contract.id===row.parent);
      const origin=old.apis.find(a=>a.contract.id===source.parent);
      if(!api || !origin)throw Error("revision-parent");
      const prior=origin.cases.find(c=>c.id===source.id&&c.scope===JSON.parse(key)[3])!;
      const value=copy?duplicateCase(prior):structuredClone(prior);
      value.name=name.trim();
      if(api.cases.some(c=>c.scope===value.scope && c.id!==value.id && c.name===value.name))throw Error("revision-name");
      const index=api.cases.findIndex(c=>c.id===value.id&&c.scope===value.scope);
      api.cases.splice(index<0?api.cases.length:index,index<0?0:1,value);
    }
  } else if(row.asset==="project"||row.asset==="module"||row.asset==="folder") {
    if(copy)throw Error("revision-parent");
    if(row.asset==="project"){
      const {collections,workflows,environments,models,components,suites,datasets,stressPlans}=draft;
      return ContractProjectSchema.parse({...structuredClone(source.data as object),name:name.trim(),
        collections,workflows,environments,models,components,suites,datasets,stressPlans});
    }
    else {
      const parent = ((): (ContractFolder|ContractCollection)[] => {
        if(row.asset==="module") return draft.collections;
        const owner=currentItems.find(item=>(item.asset==="module"||item.asset==="folder")&&item.id===row.parent);
        if(!owner)throw Error("revision-parent");
        return locateContainer(draft,[...owner.path,owner.id].join("/")).folders;
      })();
      const index=parent.findIndex(c=>c.id===row.id);
      if(parent.some(c=>c.id!==row.id&&c.name===name.trim()))throw Error("revision-name");
      const target=parent[index];
      const restored={...structuredClone(source.data as ContractFolder|ContractCollection),name:name.trim(),
        apis:target?.apis??[],folders:target?.folders??[]};
      parent.splice(index<0?parent.length:index,index<0?0:1,restored);
    }
  } else {
    const field=lists[row.asset];
    const items=(draft[field]??=[]) as {id:string;name:string}[];
    const value=structuredClone(source.data) as {id:string;name:string};
    value.name=name.trim();
    if(items.some(item=>(copy||item.id!==value.id)&&item.name===value.name)) throw Error("revision-name");
    if(copy){
      value.id=crypto.randomUUID();
    }
    const index=items.findIndex(item=>item.id===value.id);
    items.splice(index<0?items.length:index,index<0?0:1,value);
  }
  const result=ContractProjectSchema.parse(draft);
  const changed=new Set(revisionChanges(current,result).map(item=>item.key));
  if(!library)impactIndex(revisionItems(result),changed);
  return result;
}

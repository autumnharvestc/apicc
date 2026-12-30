import type {Workflow, JsonValue} from "@apitern/core";
export type InputMode="auto"|"number"|"text"|"boolean"|"null"|"json";
export type NamedInputs={name:string;values:Record<string,JsonValue>};

export function encodeEntry(mode:InputMode,text:string):string {
  if(mode==="text")return JSON.stringify(text);
  if(!text.trim())return "";
  if(mode==="number")return Number.isFinite(Number(text))?JSON.stringify(Number(text)):"{";
  if(mode!=="auto")return text;
  // Keep unfinished structured values invalid, never silently quote a broken payload.
  if(/^[\[{"-]/.test(text.trim())||/^(true|false|null)$/.test(text.trim())||/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(text.trim()))return text;
  return JSON.stringify(text);
}
export function inputIssue(flow:Workflow,values:NamedInputs["values"]):string|undefined{
  const unknown=Object.keys(values).find(name=>!Object.hasOwn(flow.inputs,name));
  return unknown??Object.keys(flow.inputs).find(name=>flow.inputs[name]!.required && flow.inputs[name]!.default===undefined && !Object.hasOwn(values,name));
}
export function variableChoices(flow:Workflow,selected:string|null,extractions:(apiId:string,caseId:string)=>string[]){
  const upstream=new Set<string>();
  const queue=selected?[selected]:flow.nodes.map(n=>n.id);
  for(const id of queue){
    if(upstream.has(id))continue;
    upstream.add(id);
    for(const edge of flow.edges)if(edge.to===id)queue.push(edge.from);
  }
  const choices=Object.keys(flow.inputs).map(name=>({name,source:"inputs" as "inputs"|"vars",owner:""}));
  for(const node of flow.nodes){
    if(!upstream.has(node.id)||node.id===selected)continue;
    const names=node.kind==="request"&&node.apiId&&node.caseId?extractions(node.apiId,node.caseId):
      node.kind==="assign"?Object.keys(node.assignments):
      node.kind==="parallel"?node.branches.flatMap(branch=>Object.values(branch.outputs)):
      "outputs" in node?Object.values(node.outputs):[];
    for(const name of names)choices.push({name,source:"vars",owner:node.label||node.id});
  }
  return choices;
}

type Binding = {names:string[];templates?:string[]};
type Source = "inputs"|"vars";
type Node = Workflow["nodes"][number];

function outputsOf(node:Node, read:(api:string,id:string)=>Binding|undefined){
  if(node.kind==="request" && node.apiId && node.caseId)return read(node.apiId,node.caseId)?.names??[];
  if(node.kind==="assign")return Object.keys(node.assignments);
  if(node.kind==="parallel")return node.branches.flatMap(branch=>Object.values(branch.outputs));
  return "outputs" in node?Object.values(node.outputs):[];
}

function hasReference(value:unknown,source:Source,name:string):boolean{
  if(!value || typeof value!=="object")return false;
  if("kind" in value){
    if(value.kind==="literal")return false;
    if(value.kind==="ref")return "source" in value && value.source===source && "path" in value && Array.isArray(value.path) && value.path[0]===name;
  }
  return Object.values(value).some(part=>hasReference(part,source,name));
}

// A graph path describes a possible use, not proof that a branch ran or a name was not overwritten.
export function variablesInScope(flow:Workflow, selected:string|null, read:(api:string,id:string)=>Binding|undefined){
  const nodes=new Map(flow.nodes.map(n=>[n.id,n]));
  const next=new Map<string,string[]>(),previous=new Map<string,string[]>();
  for(const {from,to} of flow.edges){
    if(!next.has(from))next.set(from,[]);
    if(!previous.has(to))previous.set(to,[]);
    next.get(from)!.push(to);previous.get(to)!.push(from);
  }
  function walk(start:string,links:Map<string,string[]>){
    const seen=new Set([start]);
    for(const id of seen)for(const to of links.get(id)??[])seen.add(to);
    seen.delete(start);
    return seen;
  }
  const visible=selected?walk(selected,previous):new Set<string>();
  if(selected)visible.add(selected);
  function references(n:Node,source:Source,name:string){
    return hasReference(n,source,name) || (source==="vars" && n.kind==="request" && !!n.apiId && !!n.caseId &&
      !!read(n.apiId,n.caseId)?.templates?.includes(name));
  }
  function entry(name:string,owner:string,source:Source,ids:Iterable<string>){
    const uses:string[]=[];
    let reachesOutput=!owner || !next.has(owner);
    const candidates=owner?new Set(next.get(owner)??[]):new Set(ids);
    for(const id of candidates){
      const node=nodes.get(id);
      if(!node||id===owner)continue;
      if(references(node,source,name))uses.push(id);
      if(owner && node.kind==="assign" && Object.hasOwn(node.assignments,name))continue;
      if(!next.has(id))reachesOutput=true;
      if(owner)for(const dest of next.get(id)??[])candidates.add(dest);
    }
    return {name,owner,source,uses,exported:reachesOutput&&hasReference(flow.outputs,source,name)};
  }
  const items=Object.keys(flow.inputs).map(name=>entry(name,"","inputs",nodes.keys()));
  for(const id of visible){
    const node=nodes.get(id);
    if(!node)continue;
    const names=new Set(outputsOf(node,read));
    if(!names.size)continue;
    const downstream=next.get(id)??[];
    for(const name of names)items.push(entry(name,id,"vars",downstream));
  }
  return items;
}

type Published={published:boolean;name:{text:string};sensitive:boolean;value?:{text:string;omitted?:boolean;truncated?:boolean}};
export function latestPreview(name:string,items:readonly Published[]|undefined){
  const item=items?.find(e=>e.name.text===name);
  if(!item?.published||item.sensitive!==false||item.value?.omitted||item.value?.truncated)return;
  return maskedSample(item.value?.text);
}
export function maskedSample(value?:string){
  if(!value || value.length>96 || /[\r\n]|^\s*[\[{]|redacted|masked|•••/i.test(value))return;
  return /^[a-zA-Z0-9_-]{8,}$/.test(value)?value.slice(0,2)+"•••"+value.slice(-2):"•••";
}

/** A previous run can still be inspected after switching context. Its examples cannot. */
export function sampleMatchesContext(input:{
  environment:string; snapshot?:string; sameLocation:boolean; scope?:string; evidence?:string;
}){
  return input.sameLocation && input.environment===(input.snapshot??"") &&
    (input.scope===undefined ? input.evidence===undefined : input.scope===input.evidence);
}

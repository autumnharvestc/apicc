import type {Workflow, JsonValue} from "@apicc/core";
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

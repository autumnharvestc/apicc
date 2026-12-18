import { environmentLayers, type EnvironmentVariableReader } from "../domain/envChain.js";
import type { ContractProject } from "../contract/workspace.js";
import type { DeepReadonly } from "../assets/context.js";
import type { CredentialBindings } from "./types.js";

// Per-invocation only. Never attach values to a project, a credential version or a transferable run descriptor.
export interface PrivateVariable { readonly name:string; readonly value:string; readonly environmentId?:string }
const layers=new WeakMap<CredentialBindings,readonly PrivateVariable[]>();

export function bindPrivateVariables(base:CredentialBindings, entries:readonly PrivateVariable[]):CredentialBindings{
  if(!entries.length)return base;
  const bound:CredentialBindings=Object.freeze({versions:base.versions,resolve:base.resolve.bind(base)});
  layers.set(bound,entries.map(row=>({...row})));
  return bound;
}
export function privateLayer(shared:Readonly<Record<string,string>>, bindings?:CredentialBindings, environmentId?:string){
  const values=bindings && layers.get(bindings);
  if(!values?.length)return shared;
  return {...shared,...Object.fromEntries(values.filter(v=>v.environmentId===environmentId && Object.hasOwn(shared,v.name))
    .map(v=>[v.name,v.value]))};
}
export function privateEnvironmentReader(bindings?: CredentialBindings): EnvironmentVariableReader {
  return layer => privateLayer(layer.variables, bindings, layer.id);
}
export function privateMarkers(bindings:CredentialBindings){
  const markers=new Set<string>();
  for(const {value} of layers.get(bindings)??[]){
    if(!value)continue;
    markers.add(value);
    markers.add(value.trim());
    // Materialization can supply the scheme outside the variable. Protect both the
    // normalized authority (including IDNA) and the path even when logged separately.
    const fragment=value.trim();
    if(fragment){
      const absolute=/^(?:https?|wss?):\/\//i.test(fragment);
      try{
        const url=new URL(absolute ? fragment : "https://"+fragment.replace(/^\/\//,""));
        for(const part of [url.origin,url.hostname,url.host,url.href,url.href.slice(url.protocol.length+2),fragment.toLowerCase()])
          if(part)markers.add(part);
        if(url.pathname.length>1)markers.add(url.pathname);
        for(const part of [url.username,url.password])if(part)markers.add(part);
      }catch{ /* Plain values are still masked in their source and encoded forms. */ }
    }
    try{markers.add(encodeURIComponent(value));}catch{ /* malformed UTF-16 */ }
    markers.add(new URLSearchParams({v:value}).toString().slice(2));
    markers.add(JSON.stringify(value).slice(1,-1));
    markers.add(Buffer.from(value).toString("base64"));
  }
  return [...markers];
}

// Drop deleted keys and shadowed parent values before entering a child process or choosing markers.
export function applicablePrivateVariables(project:DeepReadonly<ContractProject>,entries:readonly PrivateVariable[],environmentId?:string){
  if(!entries.length)return [];
  const env=project.environments.find(e=>e.id===environmentId);
  const chain=env?environmentLayers(env,project):[];
  return entries.filter(({name,environmentId:owner})=>{
    const layer=chain.find(e=>Object.hasOwn(e.variables,name));
    return layer ? layer.id===owner : owner===undefined && Object.hasOwn(project.variables,name);
  });
}

import type { PrivateVariable } from "@apitern/core";
import type { PrivateInput } from "../shared/privateVariables.js";
import type { ProjectLocator } from "../shared/locations.js";
import type { OnlineExecutionContext } from "../shared/online/execution.js";

export function localAddress(root:string,p:ProjectLocator){
  return JSON.stringify(["local",root,p.workspaceId,p.groupId,p.projectId]);
}
export function remoteAddress(ctx:OnlineExecutionContext,project:string){
  const {serverId,ownerId,scope}=ctx;
  return JSON.stringify(["online",serverId,ownerId,scope.workspaceId,scope.groupId,scope.projectId,project]);
}

type Action={environmentId?:string}&({action:"list"}|{action:"remove";name:string}|{action:"set";name:string;value:string});
function createStore(){
  const projects=new Map<string,Map<string,PrivateVariable>>();
  function capture(address:string){return Array.from(projects.get(address)?.values()??[],entry=>({...entry}));}
  function change(address:string,input:Action){
    const {environmentId}=input;
    if(input.action!=="list"){
      const {name}=input;
      const key=JSON.stringify([environmentId,name]);
      if(input.action==="set"){
        if(input.value.includes("{{") || /[\r\n\0]/.test(input.value) || !input.value.trim() ||
           ["__proto__","constructor","prototype"].includes(name))throw Error("private-variable-invalid");
        if(!projects.has(address))projects.set(address,new Map());
        projects.get(address)!.set(key,{name,value:input.value,...(environmentId?{environmentId}:{})});
      }else projects.get(address)?.delete(key);
    }
    return capture(address).filter(v=>v.environmentId===environmentId).map(v=>v.name);
  }
  // Remote validation can complete out of order, even after the panel was closed.
  const writers=new Map<string,symbol>();
  async function checkedChange(address:string,input:Action,validate:()=>Promise<void>){
    if(input.action==="list")return change(address,input);
    const key=JSON.stringify([address,input.environmentId,input.name]);
    const token=Symbol();
    writers.set(key,token);
    try{
      if(input.action==="set")await validate();
      if(writers.get(key)!==token)throw Error("private-project-changed");
      return change(address,input);
    }finally{if(writers.get(key)===token)writers.delete(key);}
  }
  return {capture,change,checkedChange};
}
const stores=new WeakMap<object,ReturnType<typeof createStore>>();
export function privateStore(owner:object){
  if(!stores.has(owner))stores.set(owner,createStore());
  return stores.get(owner)!;
}
export function validatePrivateTarget(input:PrivateInput,project:{id:string;variables:Record<string,string>;environments:Array<{id:string;variables:Record<string,string>}>}){
  if(input.locator.projectId!==project.id)throw Error("private-project-changed");
  const variables=input.environmentId?project.environments.find(e=>e.id===input.environmentId)?.variables:project.variables;
  if(input.action==="set" && (!variables||!Object.hasOwn(variables,input.name)))throw Error("private-variable-missing");
}

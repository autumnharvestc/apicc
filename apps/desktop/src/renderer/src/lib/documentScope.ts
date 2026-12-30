import type { ApiAsset, ContractProject } from "@apitern/core";
import type { LocalTreeNodeDTO } from "../../../shared/tree-dto.js";

export type DocumentEntry = {
  id:string; key:string; name:string; parents:string[]; version:string; status:string; tags:string[];
};
export type DocumentDirectory = {
  folders:{key:string; id:string; name:string; module:boolean}[];
  apis:DocumentEntry[]; tags:string[];
};

/** Use the same directory keys for local export, online export and saved publication. */
function directory() {
  const folders:DocumentDirectory["folders"] = [], apis:DocumentEntry[] = [];
  function container(id:string, name:string, parents:string[]) {
    const key = (parents.at(-1) ?? "folder:") + (parents.length ? "/" : "") + id;
    folders.push({key,id,name,module:!parents.length});
    return [...parents,key];
  }
  function api(id:string,name:string,parents:string[],version:string,status:string,tags:string[]) {
    apis.push({id,key:"api:"+id,name,parents,version,status,tags});
  }
  function finish(): DocumentDirectory {
    return {folders,apis,tags:[...new Set(apis.flatMap(item=>item.tags))]};
  }
  return {container,api,finish};
}

export function projectDocumentDirectory(project: ContractProject) {
  const result=directory(), assets:ApiAsset[]=[];
  function walk(node:Pick<ContractProject["collections"][number],"id"|"name"|"folders"|"apis">,prefix:string,parents:string[]) {
    const path=prefix+node.name, group=result.container(node.id,path,parents);
    for (const asset of node.apis) {
      const { id,metadata,request }=asset.contract;
      assets.push(asset);
      const method=request.protocol==="http" ? request.method : request.protocol.toUpperCase();
      result.api(id,path+" / "+metadata.name+" · "+method+" "+request.path,group,metadata.version,metadata.status,metadata.tags);
    }
    for (const folder of node.folders) walk(folder,path+" / ",group);
  }
  for (const module of project.collections) walk(module,"",[]);
  return { ...result.finish(), assets };
}

export function localDocumentDirectory(project:LocalTreeNodeDTO|null) {
  const result=directory();
  function walk(node:LocalTreeNodeDTO,prefix:string,parents:string[]) {
    const path=prefix+node.label;
    if (node.kind==="api") {
      result.api(node.id,path+" · "+(node.method??node.protocol.toUpperCase()),parents,"","",node.tags??[]);
    } else if (node.kind==="collection" || node.kind==="folder") {
      const group=result.container(node.id,path,parents);
      for (const child of node.children) walk(child,path+" / ",group);
    }
  }
  for (const node of project?.children ?? []) walk(node,"",[]);
  return result.finish();
}

export function documentMatches(directory:DocumentDirectory,keys:string[],tags:string[]) {
  const wanted=new Set(keys);
  return directory.apis.filter(item => wanted.has("project") || wanted.has(item.key)
    || item.parents.some(key=>wanted.has(key)) || wanted.has("tags") && item.tags.some(tag=>tags.includes(tag)));
}

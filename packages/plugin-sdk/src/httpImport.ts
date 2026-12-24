import type { ImportDiagnosticV1, ImporterContributionV1, JsonObject } from "./types.js";

/** Minimal, portable HTTP input. A host still validates the final project and its asset graph. */
export interface HttpImportInputV1 {
  name: string;
  collection: string;
  requests: readonly {
    name: string;
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";
    url: string;
  }[];
}
export function createHttpImportProject(input: HttpImportInputV1): ReturnType<ImporterContributionV1["parse"]> {
  const diagnostics: ImportDiagnosticV1[]=[];
  const ownerId=globalThis.crypto.randomUUID();
  const issue=(code:string,path:string,reason:string)=>diagnostics.push({code,path,reason,ownerId});
  const nonempty=(v:unknown):v is string=>typeof v==="string"&&v.trim().length>0;
  if(!nonempty(input?.name)) issue("invalid_name","name","Project name is required");
  if(!nonempty(input?.collection)) issue("invalid_name","collection","Collection name is required");
  if(!Array.isArray(input?.requests)||!input.requests.length) issue("missing_requests","requests","Provide at least one request");
  const apis:JsonObject[]=[];
  const names=new Set<string>();
  for(const [i,row] of (Array.isArray(input?.requests)?input.requests:[]).entries()) {
    const path="requests."+i;
    if(!nonempty(row?.name)||names.has(row.name.trim())) {
      issue("invalid_name",path+".name","Request names must be nonempty and distinct");
      continue;
    }
    names.add(row.name.trim());
    if(!["GET","POST","PUT","PATCH","DELETE","HEAD","OPTIONS"].includes(row.method)) {
      issue("invalid_method",path+".method","Unsupported HTTP method");
      continue;
    }
    let url:URL;
    try {
      if(!nonempty(row.url)||!/^[Hh][Tt][Tt][Pp][Ss]?:\/\//.test(row.url)||/[?#\\\s]/.test(row.url)) throw Error();
      url=new URL(row.url);
      if(url.username||url.password) throw Error();
    } catch {
      issue("invalid_url",path+".url","Expected HTTP(S) origin and path without credentials, query or fragment");
      continue;
    }
    apis.push({
      contract:{formatVersion:1,id:globalThis.crypto.randomUUID(),
        metadata:{name:row.name.trim(),description:"",tags:[],version:"1",status:"draft"},
        request:{protocol:"http",method:row.method,baseUrl:url.origin,path:url.pathname,
          pathParams:[],query:[],headers:[],cookies:[],auth:{kind:"none"},body:{kind:"none"}},responses:[]},
      documentation:"",cases:[{id:globalThis.crypto.randomUUID(),name:"base",scope:"base",parameters:{},
        preOperations:[],postOperations:[],assertions:[]}],
    });
  }
  return {formatVersion:1,project:{id:ownerId,name:nonempty(input?.name)?input.name.trim():"Imported",
    variables:{},globals:{query:[],headers:[],cookies:[],body:[]},models:[],components:[],workflows:[],environments:[],stressPolicy:{},
    collections:[{id:globalThis.crypto.randomUUID(),name:nonempty(input?.collection)?input.collection.trim():"HTTP",
      variables:{},preOperations:[],postOperations:[],folders:[],apis}]},diagnostics,warnings:[]};
}

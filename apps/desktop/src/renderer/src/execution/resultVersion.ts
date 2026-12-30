import type {ApiRequest,ContractProject,TestCase} from "@apitern/core";
import {ContractProjectSchema} from "@apitern/core/schema";
import {canonical} from "../stores/diskDrafts.js";

// A transient comparison hint. Never retain request values or credentials in result metadata.
export function caseVersion(item:TestCase, request:ApiRequest|undefined, inputs:unknown) {
  const {name,tags,requestOverride,...definition}=item;
  const text=JSON.stringify(canonical([definition,requestOverride ?? request,inputs]));
  let a=2166136261,b=5381;
  for(let i=0;i<text.length;i++) {
    a=Math.imul(a ^ text.charCodeAt(i),16777619);
    b=Math.imul(b,33)^text.charCodeAt(i);
  }
  return a.toString(36)+"."+b.toString(36);
}
// Match Core canonicalJson including lexicographic ordering of numeric property names.
// The source is the already validated project DTO. Do not hash a server asset version.
function encode(value:unknown): string {
  if(Array.isArray(value)) return "["+value.map(encode).join(",")+"]";
  if(value && typeof value==="object"){
    const record=value as Record<string,unknown>;
    return "{"+Object.keys(record).sort().filter(k=>record[k]!==undefined).map(k=>JSON.stringify(k)+":"+encode(record[k])).join(",")+"}";
  }
  return JSON.stringify(value);
}
async function projectRevision(project:ContractProject|null|undefined) {
  if (!project) return "";
  try {
    const data=new TextEncoder().encode(encode(ContractProjectSchema.parse(project)));
    const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",data));
    const definitionRevision=Array.from(hash,b=>b.toString(16).padStart(2,"0")).join("");
    return definitionRevision;
  } catch { return ""; }
}
export function revisionCheck(project:ContractProject|null|undefined) {
  let digest:Promise<string>|undefined;
  return async (expected?:string) => {
    const definitionRevision = expected && /^[a-f0-9]{64}$/.test(expected) ? await (digest ??= projectRevision(project)) : "";
    return definitionRevision ? {changed:definitionRevision!==expected,definitionRevision} : {changed:false,definitionRevision:"",reason:"unverified"};
  };
}

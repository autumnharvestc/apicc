import { reactive } from "vue";
import type { GroupLocator } from "../../../shared/locations.js";

export type HomeMode = "all" | "pinned" | "recent";
export type HomePosition = { query: string; mode: HomeMode; top: number; focus: string };
export type HomeSource = { kind:"local" } | {kind:"group"; locator: GroupLocator} | {kind:"server";baseUrl:string} | {kind:"connections"};
type Mark = { pins:string[]; recent:string[] };
const preferenceKey = "apicc.home.projects.v1";
const workspaceKey="apicc.home.workspace.v1";

// Search, account context and scroll positions live only for this window.
// Persist identifiers only. Always intersect lists with currently accessible projects.
function readMarks(): Map<string, Mark> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(preferenceKey) ?? "[]");
    if(!Array.isArray(parsed))return new Map();
    const rows = new Map<string,Mark>();
    for (const entry of parsed) {
      if(!Array.isArray(entry)||typeof entry[0]!=="string")continue;
      const clean=(values:unknown):string[]=>Array.isArray(values)?[...new Set(values.filter((v):v is string=>typeof v==="string"))]:[];
      rows.set(entry[0],{pins:clean(entry[1]?.pins),recent:clean(entry[1]?.recent).slice(0,20)});
    }
    return rows;
  }catch{return new Map();}
}
export function createHomeNavigation(){
  const marks=reactive(readMarks());
  const lastWorkspace=new Map<string,string>();
  try{
    const saved:unknown=JSON.parse(localStorage.getItem(workspaceKey)??"[]");
    if(Array.isArray(saved))for(const row of saved)
      if(Array.isArray(row) && typeof row[0]==="string" && typeof row[1]==="string")lastWorkspace.set(row[0],row[1]);
  }catch{ /* The user can always choose a workspace again. */ }
  function rememberWorkspace(owner:string,id?:string){
    if(!owner)return;
    if(id)lastWorkspace.set(owner,id);else lastWorkspace.delete(owner);
    try{localStorage.setItem(workspaceKey,JSON.stringify([...lastWorkspace]));}catch{ /* Window-local fallback. */ }
  }
  const positions=new Map<string,HomePosition>();
  const groups=new Map<string,GroupLocator>();
  const get=(source:string):Mark=>marks.get(source)??{pins:[],recent:[]};
  function update(source:string,action:"pin"|"open"|"forget"|"delete"|"move",id:string,target?:string){
    const {pins,recent}=get(source);
    const change=(items:string[])=>[...new Set(items.flatMap(item=>item!==id?[item]:target?[target]:[]))];
    const keep=action!=="delete"&&action!=="move";
    marks.set(source,{
      pins:action==="pin"?(pins.includes(id)?change(pins):[id,...pins]):keep?pins:change(pins),
      recent:action==="open"?[id,...change(recent)].slice(0,20):action==="forget"||!keep?change(recent):recent
    });
    try{localStorage.setItem(preferenceKey,JSON.stringify([...marks]));}catch{ /* keep this session usable */ }
  }
  return {groups,positions,get,update,rememberWorkspace,lastWorkspace};
}
export type HomeNavigation=ReturnType<typeof createHomeNavigation>;

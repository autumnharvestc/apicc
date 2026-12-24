import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { ProtocolReleaseSchema, type ProtocolRelease } from "../contract/enterprise.js";
import { parseProtocolRelease } from "./enterprise.js";

export const ProtocolCatalogueSchema = z.object({
  revision: z.number().int().nonnegative(),
  items: z.array(ProtocolReleaseSchema.extend({
    source: z.string().min(1).max(180),
    status: z.enum(["approved", "withdrawn"]),
    allowOffline: z.boolean(),
    agents: z.array(z.string().regex(/^[1-9]\d{0,18}$/)).max(256),
  })).max(128),
}).strict();
export type ProtocolCatalogue = z.infer<typeof ProtocolCatalogueSchema>;
const key = z.string().regex(/^[0-9a-f]{64}$/);
const marketFile = z.object({
  version: z.literal(1), sources: z.array(z.object({ issuer: key, catalogue: ProtocolCatalogueSchema }).strict()).max(64),
  installed: z.array(z.object({ target: key, issuer: key, digest: key, id: z.string() }).strict()).max(1024),
}).strict();
type State = z.infer<typeof marketFile>;
export type ProtocolScope = { kind: "member" | "workspace"; key: string };
export type ProtocolAction = "install" | "upgrade" | "rollback" | "uninstall";
const hash = (values: string[]) => createHash("sha256").update(JSON.stringify(values)).digest("hex");
export function workspaceProtocolScope(root: string, projectId: string): ProtocolScope {
  return { kind:"workspace", key:hash(["workspace",realpathSync.native(root),projectId]) };
}
export function memberProtocolScope(serverId:string,userId:string,workspaceId:string,projectId:string): ProtocolScope {
  return { kind:"member", key:hash(["member",serverId,userId,workspaceId,projectId]) };
}
function versions(a:string,b:string) {
  const left=a.split("."), right=b.split(".");
  for(let i=0;i<3;i++) {const d=Number(left[i])-Number(right[i]); if(d)return d;}
  return 0;
}
function rows(state:State,scope:ProtocolScope) {
  return state.sources.flatMap(({ issuer,catalogue }) => catalogue.items.flatMap(item => {
    const installed = state.installed.some(entry => entry.target===scope.key && entry.issuer===issuer && entry.digest===item.digest);
    if ((scope.kind==="member" ? issuer!==scope.key : !item.allowOffline) && !installed) return [];
    const pkg = parseProtocolRelease({payload:item.payload,digest:item.digest});
    return [{ ...pkg, issuer, source:item.source, status:item.status, installed, agents:item.agents,
      enabled:installed && item.status==="approved" && (scope.kind==="member" || item.allowOffline), payload:item.payload }];
  }));
}

/** Only an authenticated member catalogue populates the approval cache. Offline
 * imports require byte-for-byte equality with a previously approved offline copy. */
export function protocolMarket(homeDir = homedir()) {
  const directory = join(homeDir,".apicc");
  const path = join(directory,"protocol-market-v1.json");
  const cap=8*1024*1024;
  function read():State {
    if (existsSync(directory) && lstatSync(directory).isSymbolicLink()) throw new Error("协议市场目录不允许链接");
    if (!existsSync(path)) return {version:1,sources:[],installed:[]};
    const stat=lstatSync(path);
    if (!stat.isFile() || stat.size>cap) throw new Error("协议市场文件不可用");
    const parsed=marketFile.safeParse(JSON.parse(readFileSync(path,"utf8")));
    if(!parsed.success) throw new Error("本机协议市场记录已损坏");
    return parsed.data;
  }
  function mutate(change:(state:State)=>boolean) {
    mkdirSync(directory,{recursive:true,mode:0o700});
    if (lstatSync(directory).isSymbolicLink()) throw new Error("协议市场目录不允许链接");
    const lock=path+".lock";
    mkdirSync(lock);
    const temporary=path+"."+randomUUID();
    try {
      const state=read();
      if(!change(state)) return false;
      const bytes=JSON.stringify(marketFile.parse(state));
      if(Buffer.byteLength(bytes)>cap) throw new Error("本机协议缓存达到上限");
      writeFileSync(temporary,bytes,{flag:"wx",mode:0o600});
      renameSync(temporary,path);
      return true;
    } finally {
      if(existsSync(temporary)) unlinkSync(temporary);
      rmdirSync(lock);
    }
  }
  return {
    refresh(member:ProtocolScope, input:ProtocolCatalogue) {
      if(member.kind!=="member") throw new Error("仅在线成员可以同步授权");
      const catalogue=ProtocolCatalogueSchema.parse(input);
      const seen=new Set<string>();
      for (const item of catalogue.items) {
        const pkg=parseProtocolRelease({payload:item.payload,digest:item.digest});
        const identity=pkg.id+"@"+pkg.version;
        if(seen.has(identity)) throw new Error("市场版本重复");
        seen.add(identity);
      }
      return mutate(state=>{
        const prior=state.sources.find(entry=>entry.issuer===member.key);
        if (prior) {
          if(JSON.stringify(prior.catalogue)===JSON.stringify(catalogue)) return false;
          if(prior.catalogue.revision>=catalogue.revision) throw new Error("市场授权已过期，请重新同步");
          prior.catalogue=catalogue;
        } else state.sources.push({issuer:member.key,catalogue});
        return true;
      });
    },
    list(scope:ProtocolScope) {
      return rows(read(),scope).map(({payload,...row})=>row);
    },
    active(scope:ProtocolScope):ProtocolRelease[] {
      return rows(read(),scope).filter(row=>row.enabled).map(({digest,payload})=>({digest,payload}));
    },
    archive(scope:ProtocolScope,digest:string):string {
      const entries=rows(read(),scope).filter(row=>row.digest===digest && row.status==="approved");
      if(entries.length!==1) throw new Error("请指定唯一的已审核版本");
      return entries[0]!.payload;
    },
    change(scope:ProtocolScope,action:ProtocolAction,digest:string,payload?:string,issuer?:string) {
      key.parse(digest);
      return mutate(state=>{
        const matches=(item:State["installed"][number])=>item.target===scope.key && item.digest===digest && (!issuer || item.issuer===issuer);
        if(action==="uninstall") {
          if(!state.installed.some(matches))return false;
          state.installed=state.installed.filter(entry=>!matches(entry));
          return true;
        }
        if(!["install","upgrade","rollback"].includes(action)) throw new Error("不支持的协议安装操作");
        const available=rows(state,scope);
        const choices=available.filter(item=>item.digest===digest && item.status==="approved" && (!issuer || item.issuer===issuer));
        const selected=choices[0];
        if(!selected || choices.length!==1 || payload!==undefined && payload!==selected.payload) throw new Error("找不到唯一的已批准协议包或离线内容不符");
        const current=state.installed.find(entry=>entry.target===scope.key && entry.id===selected.id);
        if(current?.issuer===selected.issuer && current.digest===digest)return false;
        const previous=available.find(row=>row.installed && row.id===selected.id);
        if(current && (current.issuer!==selected.issuer || !previous)) throw new Error("请先卸载原来源的版本");
        if(action==="install" ? !!current : !previous || (action==="upgrade" ? versions(previous.version,selected.version)>=0 : versions(previous.version,selected.version)<=0))
          throw new Error("操作与本机版本不符，请核对安装、升级或回退方向");
        state.installed=state.installed.filter(entry=>entry!==current);
        state.installed.push({target:scope.key,issuer:selected.issuer,digest,id:selected.id});
        return true;
      });
    },
  };
}

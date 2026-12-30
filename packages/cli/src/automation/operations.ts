import type {PluginRegistry} from "@apitern/core";
import {z} from "zod";
import type {McpProjectRead, McpSource} from "../mcp/source.js";
import {selectedProject} from "./scope.js";

export interface OperationContext {
  source: McpSource;
  project: McpProjectRead;
  privateRoot: string;
  signal: AbortSignal;
  registry: PluginRegistry;
  workspace?: string;
  debugHistoryAppDataDirectory?:string;
  remote: boolean;
  aiDeps?:import('../ai/config.js').CliAiConfigDeps;
  permissions?:{ai?:boolean;read:true;run:boolean;write:boolean;stress:boolean;tools?:readonly string[]};
  localProfile?:string;
  remoteTools?:readonly string[];
  cli?: boolean;
  secretStore?:import("@apitern/core").SecretStore;
  credentialPrivateRoot?:string;
  networkPrivateRoot?:string;
  syncOrigins?:readonly string[];
  onDispatch?(ref?:{runId?:string;intentId?:string;ticketId?:string;proposalId?:string;projectRef?:string}):void;
  writeArtifact?:(name:string,bytes:Uint8Array)=>Promise<void>;
  readSecret?:()=>Promise<string>;
  pluginsEnabled?:boolean;
  pluginSnapshot?:()=>Promise<import("@apitern/core").PluginRuntimeSnapshotV1>;
}
export interface Operation {
  name: string;
  cliOnly?:boolean;
  requiresAi?:boolean;
  localOnly?:boolean;
  noRemote?:boolean;
  description: string;
  access: "read" | "write" | "run" | "stress";
  input: z.ZodObject;
  execute(ctx: OperationContext, args: any): Promise<Record<string,unknown>>;
}
export interface OperationOptions extends Omit<OperationContext,"project"> {
  allowAi?: boolean;
  allowWrite?: boolean;
  allowRun?: boolean;
  allowStress?: boolean;
}
export function enabled(operation: Operation, options: Pick<OperationOptions,"allowWrite"|"allowRun"|"allowStress"|"allowAi">) {
  if(operation.requiresAi && !options.allowAi) return false;
  return operation.access==="read" || (operation.access==="write" && options.allowWrite===true)
    || (operation.access==="run" && options.allowRun===true) || (operation.access==="stress" && options.allowStress===true);
}
export async function perform(operation:Operation, options:OperationOptions,
  select:{projectId?:string;projectRef?:string}, raw:unknown) {
  if ((operation.localOnly&&!options.workspace)||(operation.noRemote&&options.remote)||(operation.requiresAi&&options.remote)||(operation.cliOnly && !options.cli) || !enabled(operation,options)) throw new Error("operation-forbidden");
  options.signal.throwIfAborted();
  const input = operation.input.strict().parse(raw);
  const project=await selectedProject(options.source, select, options.signal);
  options.signal.throwIfAborted();
  const permissions={ai:!!options.allowAi&&!options.remote,read:true as const,run:!!options.allowRun && (!options.remote||!!options.remoteTools?.includes("start-run")),
    write:!!options.allowWrite,stress:!!options.allowStress,tools:options.remoteTools};
  return operation.execute({...options,project,permissions},input);
}

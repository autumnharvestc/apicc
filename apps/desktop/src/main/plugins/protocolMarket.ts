import { memberProtocolScope,ProtocolCatalogueSchema,protocolMarket,workspaceProtocolScope,type ProtocolScope } from "@apitern/core";
import { createMemberExecutionRequest } from "@apitern/execution/client";
import type { ProtocolEntry,ProtocolMarketInput } from "../../shared/types.js";
import type { createSession } from "../session.js";
import type { OnlineSession } from "../online/session.js";
import type { PluginsRuntimeOptions } from "./runtime.js";

export async function accessProtocolMarket(input:ProtocolMarketInput,session:ReturnType<typeof createSession>,online:OnlineSession|null,
  options?:PluginsRuntimeOptions):Promise<ProtocolEntry[]> {
  if(!options || options.loadPlugins===false)throw new Error("protocol-market-disabled");
  const market=protocolMarket(options.homeDir);
  const {target,change}=input;
  let scope:ProtocolScope;
  try {
    if(target.mode==="local") {
      if(session.root!==target.root||!session.locateProject(target.scope))throw new Error();
      scope=workspaceProtocolScope(target.root,target.scope.projectId);
    } else {
      if(!online)throw new Error();
      const {context}=target;
      const binding=online.captureExecution(context);
      const request=createMemberExecutionRequest(binding,online.controlFetch,AbortSignal.timeout(15000));
      const {workspaceId,projectId}=context.scope;
      const catalogue=await request("GET","workspaces/"+workspaceId+"/projects/"+projectId+"/protocols",undefined,ProtocolCatalogueSchema);
      binding.assertCurrent();
      scope=memberProtocolScope(binding.serverId,binding.userId,workspaceId,projectId);
      market.refresh(scope,catalogue);
    }
    if(change)market.change(scope,change.action,change.digest,undefined,change.issuer);
    return market.list(scope);
  }catch{throw new Error("protocol-market-unavailable");}
}

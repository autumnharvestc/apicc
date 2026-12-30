import {z} from "zod";
import {readBuildIdentity} from "@apitern/execution/buildIdentity";
import {CONTROLLED_RUNTIMES} from "@apitern/execution/contract";
import type {Operation} from "./operations.js";
import {projectReference} from "./scope.js";
import {agentList} from "./assets.js";

export async function runtimeInfo(){
  const {coreBuildId,scriptApiId,capabilities}=await readBuildIdentity();
  return {coreBuildId,scriptApiId,capabilities,installationNode:">=22.19.0",
    configurationScopes:{runtime:"process",onlineProfile:"user",pluginInstall:"user",modelConnection:"user",assetBinding:"project",
      privateMaterial:"user-project",agentAssignment:"workspace-project"},platform:process.platform,node:process.versions.node,v8:process.versions.v8,
    compatibleRuntime:CONTROLLED_RUNTIMES.some(item=>item.nodeVersion===process.versions.node
      && item.v8Version===process.versions.v8 && scriptApiId===item.scriptApiId),controlled:CONTROLLED_RUNTIMES};
}

export const capabilities:Operation={
  name:"capabilities",description:"核对所选项目、连接授权、执行位置和实际 Node / V8 运行时。执行前仍会核验实时权限。",access:"read",
  input:z.object({}),
  async execute(ctx){
    const {source,project,remote,signal}=ctx;
    const module=source.identity.kind;
    const locations:Record<string,unknown>[]=[];
    const permissions=ctx.permissions!;
    if(!remote){
      const runtime=await runtimeInfo();
      // Built-in entry points know the switch without loading user code during discovery.
      const plugins=ctx.pluginsEnabled ?? (await ctx.pluginSnapshot?.())?.enabled ?? false;
      locations.push({kind:"local",runtime,plugins,
        scripts:module==="online"?"project-policy":ctx.localProfile??"no-script",
        run:permissions.run&&runtime.compatibleRuntime});
    }
    let agentDiscovery=module==="online"?"available":"not-applicable";
    if(module==="online")try{
      for(const a of await agentList(source,project,signal))
        locations.push({kind:"agent",agentId:a.id,name:a.name,status:a.status,run:permissions.run&&a.executable,
          scripts:a.scriptsAllowed,plugins:"agent-policy",configuration:a.configuration});
    }catch{signal.throwIfAborted();agentDiscovery="unavailable";}
    return {projectRef:projectReference(source,project),revision:project.revision,source:module,permissions,
      locations,agentDiscovery,scope:"host",preflightRequired:true};
  },
};

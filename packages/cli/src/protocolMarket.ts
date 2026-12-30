import { lstatSync, readFileSync } from "node:fs";
import { Command } from "commander";
import { memberProtocolScope, ProtocolCatalogueSchema, protocolMarket, workspaceProtocolScope, type ProtocolAction } from "@apitern/core";
import { createMemberExecutionRequest } from "@apitern/execution/client";
import { openMcpProfile } from "./mcp/profiles.js";
import { protocolHome } from "./protocolHome.js";
import { CliInputError, type CliMachineOutput } from "./machineOutput.js";
import type { RunCliDeps } from "./main.js";

export function registerProtocolMarket(program:Command, deps:RunCliDeps, log:(line:string)=>void,
  machine:CliMachineOutput|undefined, writeOutput:(path:string,content:string)=>void) {
  const market=program.command("market").description("企业协议市场 · 在线核对项目授权，在指定项目安装固定版本");
  type Options={ projectId:string; workspace?:string; profile?:string; search?:string; file?:string; issuer?:string };
  const command=(name:string,desc:string)=>market.command(name).description(desc)
    .requiredOption("--project-id <id>","项目 ID")
    .option("--workspace <dir>","使用本地工作区和已同步的离线许可")
    .option("--profile <id>","在线成员配置，将重新同步授权");
  async function scope(opts:Options) {
    if(!opts.projectId.trim() || !!opts.workspace===!!opts.profile) throw new CliInputError("market_scope","请明确选择 --workspace 或 --profile 和项目。");
    if(opts.workspace) return {store:protocolMarket(protocolHome(deps)),selected:workspaceProtocolScope(opts.workspace,opts.projectId)};
    const signal=new AbortController().signal;
    const opened=await openMcpProfile(opts.profile!,deps,signal);
    await opened.authenticate(signal);
    const selected=opened.profile.scopes.find(item=>item.projectId===opts.projectId);
    if(!selected)throw new CliInputError("market_project","当前身份无权访问项目。");
    const serverId=opened.profile.server+"/api/v1";
    const session=opened.session.captureExecution({serverId,ownerId:opened.profile.memberId,scope:selected});
    const request=createMemberExecutionRequest(session,opened.fetch,signal);
    const catalogue=await request("GET","workspaces/"+selected.workspaceId+"/projects/"+selected.projectId+"/protocols",undefined,ProtocolCatalogueSchema);
    session.assertCurrent();
    const member=memberProtocolScope(serverId,session.userId,selected.workspaceId,selected.projectId);
    const store=protocolMarket(protocolHome(deps,opened.profile.subjectId));
    store.refresh(member,catalogue);
    return {store,selected:member};
  }
  async function guarded(action:()=>Promise<void>) {
    try {await action();}
    catch(error) {
      throw error instanceof CliInputError ? error : new CliInputError("market_rejected","操作未完成，请核对项目、许可、摘要、安装方向与文件位置。");
    }
  }
  command("list","同步并查看可用范围、版本与安装状态").option("--search <text>","协议名称或标识")
    .action((opts:Options)=>guarded(async()=>{
      const {store,selected}=await scope(opts);
      const items=store.list(selected).filter(item=>!opts.search || (item.id+" "+item.name).toLowerCase().includes(opts.search.toLowerCase()));
      if(machine) machine.set({status:"succeeded",data:{items}});
      else if(!items.length) log("没有匹配的协议。请先使用 --profile 同步获准离线使用的版本。");
      else for(const item of items) log([
        item.name,item.id+"@"+item.version,item.status==="withdrawn"?"已撤回":item.enabled?"已启用":"可安装",
        "来源 "+item.source, "摘要 "+item.digest, "授权标识 "+item.issuer,
      ].join(" · "));
    }));
  command("export","导出已审核的离线协议包").argument("<digest>").requiredOption("--file <path>","新文件")
    .action((digest:string,opts:Options)=>guarded(async()=>{
      const {store,selected}=await scope(opts);
      if(selected.kind!=="workspace") throw new CliInputError("market_offline","请从已获离线许可的本地列表导出。");
      writeOutput(opts.file!,store.archive(selected,digest));
      if(machine) machine.set({status:"succeeded",data:{digest}}); else log("已导出协议包 "+digest);
    }));
  for(const [action,label] of Object.entries({install:"安装",upgrade:"升级",rollback:"回退",uninstall:"卸载"})) {
    const sub=command(action,label+"指定摘要的版本").argument("<digest>").option("--issuer <key>","同一摘要有多个来源时选择授权标识");
    if(action!=="uninstall")sub.option("--file <path>","可选离线包，必须与已同步的批准内容一致");
    sub.action((digest:string,opts:Options)=>guarded(async()=>{
      const {store,selected}=await scope(opts);
      let bytes:string|undefined;
      if(opts.file) {
        const file=lstatSync(opts.file);
        if(!file.isFile() || file.size>32768) throw new CliInputError("market_file","请选择不超过 32 KiB 的普通协议文件。");
        bytes=readFileSync(opts.file,"utf8");
      }
      const changed=store.change(selected,action as ProtocolAction,digest,bytes,opts.issuer);
      if(machine)machine.set({status:"succeeded",data:{changed,digest}});
      else log(changed?"已"+label+"指定版本。":"已符合所选状态。");
    }));
  }
}

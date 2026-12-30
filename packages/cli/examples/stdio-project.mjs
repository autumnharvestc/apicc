// Copy next to a consumer installation of @modelcontextprotocol/sdk and @apitern/platform-sdk.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createPlatform, mcpTransport } from "@apitern/platform-sdk";
import { parseArgs } from "node:util";
import { isAbsolute } from "node:path";

const {values: args}=parseArgs({options:{
  cli:{type:"string"},workspace:{type:"string"},profile:{type:"string"},"token-env":{type:"string"},
  project:{type:"string"},target:{type:"string"},environment:{type:"string"},
  agent:{type:"string"},intent:{type:"string"},approve:{type:"boolean"},run:{type:"string"}
}});
if(!args.cli || !isAbsolute(args.cli) || Boolean(args.workspace)===Boolean(args.profile))
  throw new Error("需要 --cli 绝对路径和一个来源参数 --workspace 或 --profile");
if((args.approve && !(args.project && args.target && args.intent)) || (args.run && (!args.project || args.target || args.approve)))
  throw new Error("执行需要项目、目标和新意图。回查仅传项目与运行编号");

const client=new Client({name:"project-review",version:"1.0.0"});
const source=args.workspace?["--workspace",args.workspace]:["--online-profile",args.profile];
// SDK stdio intentionally omits application-specific variables. Forward only
// the selected profile's named credential and the paths needed by its host.
const env={};
for(const key of ["APPDATA","LOCALAPPDATA","XDG_CONFIG_HOME","NODE_EXTRA_CA_CERTS","TMP","TEMP","TMPDIR"]){
  if(process.env[key])env[key]=process.env[key];
}
const tokenName=args["token-env"];
if(tokenName!==undefined){
  if(!args.profile || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(tokenName) || !process.env[tokenName])
    throw new Error("请为在线配置指定已设置的成员令牌变量名。");
  env[tokenName]=process.env[tokenName];
}
const transport=new StdioClientTransport({
  env,
  command:process.execPath,args:[args.cli,"mcp",...source,...(args.target?["--allow-run"]:[])],
  stderr:"inherit"
});
async function* pages(read) {
  let cursor;
  do {
    const page=await read(cursor);
    yield* page.items;
    cursor=page.nextCursor;
  }while(cursor);
}
function review(runId,reason) {
  console.error(reason,"请在原项目中用 --run",runId,"回查，不要重新提交。");
  process.exitCode=2;
}
async function main() {
  await client.connect(transport);
  const sdk=createPlatform(mcpTransport(client));
  let selected;
  for await(const item of pages(cursor=>sdk.projects({cursor}))) {
    if(!args.project)console.log(item.name,item.workspaceId,item.groupId,item.projectRef);
    if(item.projectRef===args.project)selected=item;
  }
  if(!args.project)return;
  if(!selected)throw new Error("项目不存在或授权已变更，请重新发现");
  const project=sdk.project(selected.projectRef);
  let runId=args.run;
  if(!runId) {
    let choice;
    for await(const item of pages(cursor=>project.list({kind:"case",cursor}))) {
      if(!args.target)console.log(item.directory?.join("/"),item.apiName,item.method,item.path,item.name,item.targetRef);
      if(item.targetRef===args.target)choice=item;
    }
    if(!args.target)return;
    if(!choice)throw new Error("目标已变化，请重新发现");
    const location=args.agent?{kind:"agent",agentId:args.agent}:{kind:"local"};
    const ticket=await project.prepare({targetRef:choice.targetRef,location,environmentId:args.environment});
    console.log("预览",selected.name,choice.apiName,choice.name,choice.method,choice.path,
      ticket.destination && ticket.destination !== "unresolved" ? ticket.destination : "目标源站未解析",
      ticket.requestSelection,ticket.environmentId??"无环境",location.agentId??"本机",ticket.definitionRevision);
    if(!args.approve) {
      await project.discard(ticket.ticketId);
      return;
    }
    console.log("提交意图",args.intent);
    try {
      runId=(await project.start(ticket.ticketId,args.intent)).runId;
    } catch {
      return review("intent:"+args.intent,"提交回执未确认。");
    }
  }
  console.log("运行编号",runId);
  let done;
  try { done=await project.wait(runId,{timeoutMs:60000}); }
  catch { return review(runId,"等待超时或查询失败。"); }
  if(done.state!=="ended")return review(runId,"执行状态尚未确认。");
  const stopped=["failed","cancelled","aborted","skipped"];
  if(stopped.includes(done.verdict)) {
    console.error("执行未通过",done.verdict);
    process.exitCode=1;
    return;
  }
  if(done.reportState==="expired")return review(runId,"报告已到期。");
  if(done.reportState!=="archived")return review(runId,"报告未归档。");
  let report;
  try { report=await project.report(runId); }
  catch { return review(runId,"报告读取失败。"); }
  const summary=report.items?.[0];
  if(report.state!=="collected" || !summary)return review(runId,"尚未采集完整统计。");
  const {total,passed,failed,skipped=0}=summary;
  if(stopped.includes(summary.verdict) || (Number.isSafeInteger(failed) && failed>0)) {
    console.error("报告未通过",summary.verdict??"failed");
    process.exitCode=1;
    return;
  }
  if([done.verdict,summary.verdict].some(value=>value!==undefined && value!=="passed")
      || !Number.isSafeInteger(total) || total<=0 || passed!==total || failed!==0 || skipped!==0)
    return review(runId,"没有完整一致的通过记录。");
  console.log("结果",runId,"通过",passed,"失败",failed,"跳过",skipped);
}
try { await main(); } finally { await client.close(); }

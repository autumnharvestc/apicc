import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  CredentialError,
  createDefaultRegistry,
  redactAiText,
  safeAiValue,
  version,
  type PluginRegistry,
} from "@apitern/core";
import { type CredentialHostOptions } from "../credentials.js";
import {randomUUID} from "node:crypto";
import {setTimeout as sleep} from "node:timers/promises";
import {apis,resolveTarget,caseId as savedId} from "../automation/catalog.js";

import { boundedJson } from "./pagination.js";
import { createMcpSource, type McpSource } from "./source.js";
import {closeOperations} from "../automation/registry.js";
import { registerOperations } from "../automation/mcp.js";
import {listProjects,selectedProject,targetReference} from "../automation/scope.js";
import { registerSourceTools } from "./sourceTools.js";
import { createMcpExecutionHost, type McpExecutionHostOptions } from "./execution.js";
import { registerExecutionTools } from "./executionTools.js";
import { executionCapabilityFor } from "./executionCapabilities.js";
import { homedir } from "node:os";
import { join } from "node:path";

export interface McpServerOptions extends CredentialHostOptions {
  remote?: boolean;
  syncOrigins?:readonly string[];
  debugHistoryAppDataDirectory?:string;
  remoteTools?:readonly string[];
  pluginsEnabled?:boolean;
  pluginSnapshot?:()=>Promise<import("@apitern/core").PluginRuntimeSnapshotV1>;
  allowWrite?: boolean;
  allowStress?: boolean;
  allowAi?: boolean;
  aiDeps?:import('../ai/config.js').CliAiConfigDeps;
  allowRun?: boolean;
  registry?: PluginRegistry;
  log?: (line: string) => void;
  maxOutputBytes?: number;
  privateRoot?: string;
  limits?: McpExecutionHostOptions["limits"];
  onOnlineTicketDiscarded?: McpExecutionHostOptions["onOnlineTicketDiscarded"];
  localHost?: McpExecutionHostOptions["localHost"];
  localProfile?: McpExecutionHostOptions["localProfile"];
}
function outputBudget(options: McpServerOptions) {
  const budget = options.maxOutputBytes ?? 128 * 1024;
  if (!Number.isInteger(budget) || budget < 4096 || budget > 1024 * 1024) throw new Error("MCP 输出预算范围为 4 KiB–1 MiB");
  return budget;
}
export function createScopedMcpServer(source: McpSource, options: McpServerOptions = {}): McpServer {
  const maxBytes = outputBudget(options);
  const host = options.allowRun ? executionHost(source, options) : undefined;
  const server = new McpServer({ name: "apitern", version });
  installToolResultBudget(server, maxBytes);
  registerSourceTools(server, async () => source, maxBytes,!options.remote);
  registerOperations(server,source,options,maxBytes);
  if (host) {
    registerExecutionTools(server, async () => source, async () => host, maxBytes,options.remote);
    const capability = executionCapabilityFor(source);
    if (capability.kind === "local" && !options.remote) registerLegacyRunCase(server,maxBytes,async()=>source,async()=>host);
  }
  const close = server.close.bind(server);
  let closing: Promise<void> | undefined;
  server.close = () => closing ??= (async () => { try { await host?.close(); } finally {
    try { await closeOperations(source); } finally { try { await close(); } finally { await source.close(); } }
  } })();
  return server;
}

function executionHost(source: McpSource, options: McpServerOptions) {
  return createMcpExecutionHost({ source, privateRoot: options.privateRoot ?? join(homedir(), ".apicc", "mcp", "execution"),
    onOnlineTicketDiscarded: options.onOnlineTicketDiscarded,
    limits: options.limits, localHost: options.localHost, localProfile: options.localProfile,
    secretStore: options.secretStore, credentialPrivateRoot: options.credentialPrivateRoot, networkPrivateRoot: options.networkPrivateRoot });
}

/** Keep SDK dispatch and strict validation intact, including errors produced before our handlers. */
function installToolResultBudget(server: McpServer, maxBytes: number): void {
  const register = server.server.setRequestHandler.bind(server.server);
  server.server.setRequestHandler = (schema, handler) => register(schema, async (request, extra) => {
    const result = await handler(request, extra);
    if ((request as { method?: unknown }).method !== "tools/call") return result;
    try { boundedJson(result, maxBytes); return result; }
    catch {
      const fallback = { content: [{ type: "text" as const, text: "工具参数或结果超过输出预算；执行事实尚未确认，请查询原票据/运行，勿重新提交。" }],
        structuredContent: { data: { error: "mcp-output-budget-exceeded" } }, isError: true };
      boundedJson(fallback, maxBytes); return fallback;
    }
  });
}

function textResult(text: string): { content: Array<{ type: "text"; text: string }> } {
  return { content: [{ type: "text", text }] };
}

function errorResult(text: string): { content: Array<{ type: "text"; text: string }>; isError: true } {
  return { content: [{ type: "text", text }] , isError: true };
}

export function createMcpServer(root: string, options: McpServerOptions = {}): McpServer {
  const registry = options.registry ?? createDefaultRegistry();
  if (!registry.getStorage()) throw new Error("未注册存储适配器");
  const log = options.log ?? ((line: string) => { console.error(line); });
  const allowRun = options.allowRun === true;
  log(`[apitern mcp] 工作区: ${root}${allowRun ? "（保存目标执行与兼容 run-case 已启用）" : "（只读模式）"}`);
  const server = new McpServer({ name: "apitern", version });
  let source: Promise<McpSource> | undefined;
  let host: Promise<ReturnType<typeof createMcpExecutionHost>> | undefined;
  const getSource = () => source ??= createMcpSource({ workspace: root, registry,privateRoot:options.privateRoot });
  const maxBytes = outputBudget(options);
  installToolResultBudget(server, maxBytes);
  registerSourceTools(server, getSource, maxBytes);
  if (allowRun) {
    registerExecutionTools(server, getSource, () => host ??= getSource().then(source => executionHost(source, options)), maxBytes);
    registerLegacyRunCase(server,maxBytes,getSource,()=>host??=getSource().then(source=>executionHost(source,options)));
  }
  const close = server.close.bind(server);
  let closing: Promise<void> | undefined;
  server.close = () => closing ??= (async () => {
    try { await (await host)?.close(); }
    finally { try { await close(); } finally { await (await source)?.close(); } }
  })();
  return server;
}

function registerLegacyRunCase(server:McpServer,maxBytes:number,getSource:()=>Promise<McpSource>,
  getHost:()=>Promise<ReturnType<typeof createMcpExecutionHost>>):void {
  server.registerTool("run-case",{
    title:"执行单个接口用例",
    description:"兼容入口，仅运行当前本地项目的基础用例。环境专属用例请使用 prepare-run 和 start-run。",
    inputSchema:z.object({apiPath:z.string().min(1),caseId:z.string().min(1)}).strict(),
  },async({apiPath,caseId},extra)=>{
    let runId:string|undefined;
    const error=(reason:string)=>{
      const fallback=runId?"用例已执行或执行中，结果未能完整返回。请按运行编号查询，勿重试。 "+runId:
        "本次未开始执行，请核对项目和用例。";
      try{
        const result=errorResult(redactAiText(reason));
        boundedJson(result,maxBytes);
        return result;
      }catch{return errorResult(fallback);}
    };
    try{
      const source=await getSource(),signal=extra.signal;
      const owner=(await listProjects(source,signal)).find(p=>apiPath.startsWith("groups/"+p.groupId+"/projects/"+p.projectId+"/"));
      if(!owner)return error("项目与当前来源不匹配，请重新选择。");
      const project=await selectedProject(source,owner,signal);
      const row=[...apis(project)].find(item=>item.apiPath===apiPath);
      if(!row)return error("用例不存在");
      const candidates=row.api.cases.filter(item=>item.id===caseId);
      if(!candidates.length)return error("用例不存在");
      const base=candidates.find(item=>item.scope==="base");
      if(!base)return error("用例「"+candidates[0]!.name+"」的 scope 不适用于 run-case，仅支持 base。");
      const ref=targetReference(source,project,savedId(row.locator.apiId,base.id,base.scope));
      const host=await getHost(),projectId=project.projectId;
      const summary=await host.prepare({projectId,groupId:project.groupId,expectedRevision:project.revision,location:{kind:"local"},
        target:resolveTarget(source,project,ref)},signal);
      runId=summary.runId;
      const run=await host.start({ticketId:summary.ticketId,intentId:randomUUID(),projectId,groupId:project.groupId},signal);
      runId=run.runId;
      const cancel=()=>void host.cancel(run.runId,new AbortController().signal,projectId,project.groupId).catch(()=>{});
      signal.addEventListener("abort",cancel,{once:true});
      try{
        if(signal.aborted)cancel();
        for(;;){
          const state=await source.getRun(runId,signal,projectId,project.groupId);
          if(state.state==="ended")break;
          if(state.state==="unknown")return error("执行结果待核对，请勿重试。运行编号 "+runId);
          await sleep(50,undefined,{signal});
        }
        const {report,failure}=await source.getReport(runId,{},signal,projectId,project.groupId);
        if(failure)return error(failure.reasonCode+"，执行错误原文已隐藏 [REDACTED]。请先核对运行编号 "+runId+"，勿重试。");
        const result=report&&"outcomes" in report?report.outcomes[0]:undefined;
        if(report&&"outcomes" in report&&report.error)return error((report.failureKind??"执行异常")+"，容器错误原文已隐藏 [REDACTED]。运行编号 "+runId);
        if(!result)return error("未能取得用例结果，请勿重试。运行编号 "+runId);
        const output=textResult(boundedJson(safeAiValue({...result,runId}),maxBytes));
        boundedJson(output,maxBytes);
        return output;
      }finally{signal.removeEventListener("abort",cancel);}
    }catch(problem){
      if(!runId&&problem instanceof CredentialError)return error(problem.code+": "+problem.refId);
      return error(runId?"用例已执行或执行中，结果未能完整返回。请勿重试。运行编号 "+runId:"准备失败，请核对执行策略和所需材料。");
    }
  });
}

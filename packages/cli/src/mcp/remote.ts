import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema, SUPPORTED_PROTOCOL_VERSIONS, isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { createMemberExecutionRequest, ExecutionHttpError } from "@apitern/execution/client";
import { version } from "@apitern/core";
import { z } from "zod";
import { automationIdentitySchema, automationProfile, type AutomationIdentity } from "./profiles.js";
import { createMcpSource } from "./source.js";
import { createScopedMcpServer } from "./server.js";
import { lockProjectScope } from "../automation/scope.js";

export interface RemoteMcpOptions {
  server: string;
  gateway: string;
  privateRoot: string;
  publicOrigin?: string;
  fetch?: typeof fetch;
  idleMs?: number;
}

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const callSchema = z.object({ id: z.string().uuid(), state: z.enum(["pending", "allowed"]) });
const doneSchema = z.object({ id: z.string().uuid(), state: z.enum(["ok","denied","unknown","recovered"]) });
const agentKey=z.string().regex(/^[1-9][0-9]{0,18}$/);
const locationSchema = z.object({ kind: z.literal("agent"), agentId:agentKey, peerAgentIds:z.array(agentKey).max(7).optional() }).strict();
type Lease = { id?: string; submitted?: boolean };
type Prepared = {
  kind:"run"|"preview"|"approval"; expiresAt:number; startDigest?:string;
  agentId:string; peerAgentIds?:string[]; objectId:string; lease:Lease;
};

function validPreparation(record:Prepared|undefined, action:string, requestDigest:string) {
  if (!record) return;
  if (record.startDigest) {
    // After dispatch the original intent can still be reconciled, even past the unused ticket deadline.
    return action==="start-run" && record.startDigest===requestDigest ? record : undefined;
  }
  if (!(record.expiresAt>Date.now())) return;
  const kind=action==="stress-approve" ? "preview" : action==="stress-start" ? "approval" : "run";
  return record.kind===kind ? record : undefined;
}
const reserved = new Set(["run-case", "list-apis", "get-api-design"]);
type Session = {
  authority: string; lastSeen: number; transport: StreamableHTTPServerTransport;
  close(): Promise<void>;
};
function failure(code: string, message: string, callId?: string) {
  return { isError:true, content:[{ type:"text" as const, text:message }],
    structuredContent:{ schemaVersion:1, source:null, data:{ error:code, message, ...(callId ? {callId} : {}) } } };
}
function reject(res: ServerResponse, status: number, message: string) {
  if (res.headersSent) { res.end(); return; }
  if (status===401) res.setHeader("www-authenticate",'Bearer realm="apitern"');
  res.writeHead(status, { "content-type":"application/json", "cache-control":"no-store" });
  res.end(JSON.stringify({ jsonrpc:"2.0", id:null, error:{code: -32000, message} }));
}
function safeReference(args: Record<string,unknown>, project: string) {
  for (const key of ["targetRef","assetRef","ticketId","proposalId","runId","planId","planRef","reportId","previewId","approvalId",
    "grantId","publicationId","scheduleId","notificationId","jobId","candidateId"]) {
    const value = args[key];
    if (typeof value !== "string") continue;
    if (/^(?:(?:asset|target|project|report|run|proposal):[A-Za-z0-9_-]{32,128}|[0-9a-f-]{36}|[1-9][0-9]{0,18})$/.test(value))
      return key+":"+value;
    return key+":"+digest(value);
  }
  return "project:"+project;
}
function accessKey(identity: AutomationIdentity, token: string) {
  const { workspaceId,groupId,projectId } = identity.project;
  return digest(JSON.stringify([identity.subjectId,identity.user.id,identity.mode,workspaceId,groupId,projectId,
    identity.copySource?.workspaceId,identity.copySource?.groupId,identity.copySource?.projectId,token]));
}

export function createRemoteMcp(options: RemoteMcpOptions) {
  const base=new URL(options.server);
  if (base.protocol!=="https:" || base.username || base.password || base.search || base.hash ||
      options.gateway.length<32 || /[\r\n]/.test(options.gateway)) throw new Error("远程 MCP 需要受信 HTTPS 服务地址和独立网关凭据");
  const publicUrl=options.publicOrigin ? new URL(options.publicOrigin) : undefined;
  if (publicUrl && (publicUrl.protocol!=="https:" || publicUrl.username || publicUrl.password || publicUrl.pathname!=="/" ||
    publicUrl.search || publicUrl.hash)) throw new Error("请指定公开 HTTPS 源地址");
  const server=base.href.replace(/\/$/, "").replace(/\/api\/v1$/, "");
  const sessions = new Map<string, Session>();
  const activeCall = new AsyncLocalStorage<Lease>();
  const idle = options.idleMs ?? 15*60*1000;
  let closing=false;
  const gatewayFetch: typeof fetch = (url,init) => {
    const destination = new URL(String(url));
    if (!destination.href.startsWith(server+"/api/v1/")) throw new Error("unexpected-control-origin");
    const headers = new Headers(init?.headers);
    const lease = activeCall.getStore();
    for (const prefix of ["X-ApiTern-", "X-Apicc-"]) {
      headers.set(prefix + "Gateway", options.gateway);
      if (lease?.id) headers.set(prefix + "Call", lease.id);
      else headers.delete(prefix + "Call");
    }
    if (lease?.id) {
      if (init?.method==="POST" && /\/projects\/\d+\/(jobs|stress-batches)$/.test(destination.pathname)) lease.submitted=true;
    }
    return (options.fetch ?? fetch)(destination.href,{...init,headers,cache:"no-store",redirect:"error"});
  };
  const control = (token:string, signal?:AbortSignal) => createMemberExecutionRequest({
    serverId: server+"/api/v1", token:()=>token, assertCurrent() {},
  },gatewayFetch,signal);
  const identity = async (token:string) => {
    const result=await control(token,AbortSignal.timeout(15000))("GET","automation/identity",undefined,automationIdentitySchema);
    if (result.mode==="cli" || !(Date.parse(result.expiresAt)>Date.now())) throw new ExecutionHttpError(403);
    return result;
  };

  async function open(grant:AutomationIdentity, token:string):Promise<Session> {
    const profile=automationProfile(randomUUID(),server,grant);
    const authority=accessKey(grant,token);
    const privateRoot=join(options.privateRoot,digest(JSON.stringify([server,grant.subjectId,grant.project.projectId])));
    const source=await createMcpSource({onlineProfile:profile.id,mcpFetch:gatewayFetch,privateRoot,
      mcpRemoteSession:{profile,token:()=>token}});
    if (!grant.copySource) lockProjectScope(source,grant.project.projectId);
    const permissions = {remote:true,privateRoot,remoteTools:grant.tools,allowRun:grant.actions.includes("run") || grant.actions.includes("cancel"),
      allowWrite:grant.actions.some(action=>["write","publish","revoke","external","schedule"].includes(action)),
      allowStress:grant.actions.includes("stress") || grant.tools.includes("stress-stop")};
    const prepared = new Map<string,Prepared>();
    const scoped=createScopedMcpServer(source,{...permissions,
      onOnlineTicketDiscarded:ticketId=>{prepared.delete(ticketId);},
    });
    const inner=new Client({name:"apitern-remote",version});
    const [left,right]=InMemoryTransport.createLinkedPair();
    const outer=new Server({name:"apitern-remote",version},{capabilities:{tools:{}}});
    const id=randomUUID();
    const transport=new StreamableHTTPServerTransport({sessionIdGenerator:()=>id,enableJsonResponse:true});
    let closed=false;
    const session:Session={ authority,transport,lastSeen:Date.now(),async close() {
      if (closed) return;
      closed=true;
      sessions.delete(id);
      prepared.clear();
      await Promise.allSettled([outer.close(),inner.close(),scoped.close()]);
    }};
    outer.onclose=()=>{ void session.close(); };
    try {
      await Promise.all([inner.connect(left),scoped.connect(right)]);
      const available=(await inner.listTools()).tools.filter(t=>!reserved.has(t.name));
      const grants=async () => {
        const current=await identity(token);
        if (closed || accessKey(current,token)!==authority) throw new ExecutionHttpError(403);
        grant.tools.splice(0,grant.tools.length,...current.tools);
        return new Set(current.tools);
      };
      outer.setRequestHandler(ListToolsRequestSchema,async () => {
        const allowed=await grants();
        return { tools:available.filter(tool=>allowed.has(tool.name)) };
      });
      outer.setRequestHandler(CallToolRequestSchema, async (request,extra) => {
        const {name,arguments:args={}}=request.params;
        const historyQuery = name === "list-runs" || name === "history-list";
        const location=locationSchema.safeParse(args.location);
        const handle=name==="start-run" || name==="discard-run" ? args.ticketId :
          name==="stress-approve" ? args.previewId : name==="stress-start" ? args.approvalId : undefined;
        const requestDigest=digest(JSON.stringify([name,grant.subjectId,grant.project.projectId,args]));
        const prior=typeof handle==="string" ? validPreparation(prepared.get(handle),name,requestDigest) : undefined;
        const preparedAction=["start-run","discard-run","stress-approve","stress-start"].includes(name);
        // Only an existing, session-bound preparation can identify the approved agents.
        // A caller-supplied location on a follow-up must never allocate a fresh approval.
        const selection=preparedAction ? prior : location.success ? location.data : undefined;
        const agentId=selection?.agentId;
        const peerAgentIds=selection?.peerAgentIds;
        const unavailable=()=>name.startsWith("stress-")
          ? failure("ticket_unavailable","本会话的压测预览或批准已不可用。如曾尝试启动，请核对原运行，勿重复提交。")
          : failure("ticket_unavailable","本会话的准备票据已不可用。如曾尝试启动，请按原意图查询运行，勿重复提交。");
        const objectId=prior?.objectId ?? safeReference(args,grant.project.projectId);
        const input={ tool:name, digest:requestDigest,
          objectId,agentId:agentId ?? "",...(peerAgentIds?.length?{peerAgentIds}:{}) };
        let callId:string|undefined;
        const finish=async (state:"ok"|"denied"|"unknown"|"recovered",jobId?:string) => {
          const ended=await control(token,AbortSignal.timeout(15000))("POST","automation/calls/"+callId+"/finish",
            {state,...(jobId?{jobId}:{})},doneSchema);
          if (ended.id!==callId || ended.state!==state) throw new Error("audit-unconfirmed");
        };
        try {
          const decision=await control(token,extra.signal)("POST","automation/calls",input,callSchema);
          if (decision.state==="pending" && preparedAction && !prior) return unavailable();
          if (decision.state==="pending") return failure("approval_required","本次操作尚未执行。请项目管理员在自动化接入中核对并批准，再按原参数调用。确认编号 "+decision.id,decision.id);
          callId=decision.id;
          const tool=available.find(candidate=>candidate.name===name);
          if (!tool || !(await grants()).has(name)) {
            await finish("denied");
            return failure("tool_forbidden","当前身份无权调用该工具。");
          }
          if (preparedAction && (!prior || typeof handle!=="string" || validPreparation(prepared.get(handle),name,requestDigest)!==prior)) {
            await finish("denied");
            return unavailable();
          }
          if (historyQuery ? args.location !== undefined && args.location !== "agent" :
              (name==="prepare-run" || name==="stress-preview" || args.location!==undefined) && !location.success) {
            await finish("denied");
            return failure("agent_required","远程执行仅支持项目授权代理，请先选择代理并准备保存的目标。");
          }
          // A prepared member operation awaits its start gate in the original asynchronous context.
          // Rebind that ticket alone for the exact approved start, and clear it immediately on return.
          const lease=prior?.lease ?? {};
          if (lease.id) {
            await finish("denied");
            return failure("ticket_busy","原票据正在处理，请先核验原操作。");
          }
          lease.id=callId;
          lease.submitted=false;
          const result=await activeCall.run(lease,()=>inner.callTool({name,arguments:historyQuery ? {...args, location: "agent"} : args},undefined,
            {signal:extra.signal,timeout:240000})).finally(()=>{
              if (prior && lease.submitted) {
                if (name==="start-run") prior.startDigest=requestDigest;
                if (name==="stress-start" && typeof handle==="string") prepared.delete(handle);
              }
              delete lease.id;
            });
          const data=(result.structuredContent as {data?:Record<string,unknown>}|undefined)?.data;
          const ticket=name==="prepare-run" ? data?.ticketId : name==="stress-preview" ? data?.previewId :
            name==="stress-approve" ? data?.approvalId : undefined;
          if (!result.isError && typeof ticket==="string" && agentId) {
            if (prepared.size>=1024) prepared.delete(prepared.keys().next().value!);
            const kind=name==="prepare-run" ? "run" : name==="stress-preview" ? "preview" : "approval";
            prepared.set(ticket,{agentId,peerAgentIds,objectId,lease,kind,expiresAt:Date.parse(String(data?.expiresAt))});
          }
          if (typeof handle==="string" && !result.isError && ["stress-approve","stress-start"].includes(name))
            prepared.delete(handle);
          const start=name==="start-run" || name==="stress-start";
          const first=name==="stress-start"&&Array.isArray(data?.shards)?data.shards[0]?.jobId:data?.runId;
          const jobId=start && typeof first==="string" && /^[1-9][0-9]{0,18}$/.test(first) ? first : undefined;
          // A rejected or already consumed ticket never sent a job. Do not hold capacity for it.
          // A successful lookup can report an unresolved write or job. The lookup itself
          // has finished and must release its read slot even while the original stays open.
          const lookup=tool.annotations?.readOnlyHint===true ||
            ["changes-get","changes-list","changes-reconcile"].includes(name);
          const unknown=!lookup && (data?.status==="unknown"||data?.state==="unknown"||data?.error==="receipt_too_large"||
            result.isError&&start&&lease.submitted);
          await finish(unknown?"unknown":result.isError?"denied":data?.bindingStatus?"recovered":"ok",jobId);
          return result;
        } catch (error) {
          if (callId) {
            await finish("unknown").catch(()=>{});
            return failure("outcome_unknown","操作结果或审计回执尚未确认，请核对原操作，勿重复提交。",callId);
          }
          if (error instanceof ExecutionHttpError && error.status===409 && error.code==="automation_ticket_unavailable")
            return unavailable();
          if (error instanceof ExecutionHttpError && error.status===429)
            return failure("automation_quota","当前主体在本项目、代理和动作上的并发额度已用完，请等待原任务结束。");
          return failure("tool_forbidden","当前授权无法调用该工具，请检查项目、身份与权限。");
        }
      });
      await outer.connect(transport);
      if (closing) throw new Error("broker-closed");
      sessions.set(id,session);
      return session;
    } catch (error) { await session.close(); throw error; }
  }

  async function route(req:IncomingMessage,res:ServerResponse) {
    res.setHeader("cache-control","no-store");
    if (closing) return reject(res,503,"服务正在关闭");
    if (req.url!=="/mcp") return reject(res,404,"MCP 入口不存在");
    const host=publicUrl?.host ?? "127.0.0.1:"+req.socket.localPort;
    if (req.headers.host!==host || (req.headers.origin && req.headers.origin!==(publicUrl?.origin ?? "http://"+host)))
      return reject(res,403,"来源未获授权");
    if (!["GET","POST","DELETE"].includes(req.method ?? "")) return reject(res,405,"不支持该方法");
    const token=req.headers.authorization?.match(/^Bearer (apicc_automation_[A-Za-z0-9_-]{43})$/i)?.[1];
    if (!token) return reject(res,401,"请使用远程 MCP 专用授权");
    const protocol=req.headers["mcp-protocol-version"];
    if (protocol!==undefined && (typeof protocol!=="string" || !SUPPORTED_PROTOCOL_VERSIONS.includes(protocol)))
      return reject(res,400,"不支持的 MCP 协议版本，可用版本 "+SUPPORTED_PROTOCOL_VERSIONS.join("、"));
    const grant=await identity(token);
    const id=req.headers["mcp-session-id"];
    let session=typeof id==="string" ? sessions.get(id) : undefined;
    if (id!==undefined && (!session || session.authority!==accessKey(grant,token))) return reject(res,404,"该会话不可用，请重新连接");
    if (session && Date.now()-session.lastSeen>=idle) {
      await session.close();
      return reject(res,404,"会话已过期，请重新连接");
    }
    let message:unknown;
    if (req.method==="POST") {
      const parts:Buffer[]=[];
      let size=0;
      for await (const chunk of req) {
        size+=chunk.length;
        if (size>1024*1024) return reject(res,413,"工具请求超过 1 MiB");
        parts.push(chunk);
      }
      try { message=JSON.parse(Buffer.concat(parts).toString("utf8")); }
      catch { return reject(res,400,"MCP 请求格式无效"); }
      if (!message || typeof message!=="object" || Array.isArray(message)) return reject(res,400,"每次请求只支持一条 MCP 消息");
    }
    const fresh=!session;
    if (!session) {
      if (!message || !isInitializeRequest(message)) return reject(res,400,"请先初始化 MCP 会话");
      if (sessions.size>=256) return reject(res,429,"远程 MCP 会话已满");
      session=await open(grant,token);
    }
    session.lastSeen=Date.now();
    try { await session.transport.handleRequest(req,res,message); }
    finally { if (fresh && (!session.transport.sessionId || res.statusCode>=400)) await session.close(); }
  }
  const reap=setInterval(()=>{
    for (const entry of sessions.values()) if (Date.now()-entry.lastSeen>=idle) void entry.close();
  },Math.min(30000,idle));
  reap.unref();
  return {
    handle(req:IncomingMessage,res:ServerResponse) {
      void route(req,res).catch(error=>{
        if (error instanceof ExecutionHttpError && [401,403].includes(error.status))
          return reject(res,error.status,"授权已过期或被撤销，请联系项目管理员重新授权后连接。");
        reject(res,503,"暂时无法验证远程授权，请稍后重试");
      });
    },
    async close() {
      closing=true;
      clearInterval(reap);
      await Promise.all([...sessions.values()].map(entry=>entry.close()));
    },
  };
}

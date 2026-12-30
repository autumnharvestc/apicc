import { createHash } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";
import { CredentialError, HttpFileError, NetworkProfileError, selectCredentialRequests, type ProjectSnapshot } from "@apitern/core";
import { ExecutionHttpError } from "@apitern/execution/client";
import { AssetVersionSchema, AttachmentPathsSchema, AttachmentPreparationError, type MaterialSelection } from "@apitern/execution/contract";
import { prepareExecution, type PreparedExecution } from "@apitern/execution/host";
import type { McpPrepareInput } from "./execution.js";
import type { McpExecutionCapability } from "./executionCapabilities.js";
import type { McpProjectRead } from "./source.js";

type Online = Extract<McpExecutionCapability, {kind:"online"}>;
type Bindings = NonNullable<MaterialSelection["attachmentPaths"]>;
type Version = MaterialSelection["attachments"][number];
type Versions = Readonly<Record<string,string>>;
type Fixed = {paths:Bindings;credentials:Versions};
type Metadata = {
  bindings:Bindings;
  attachments:readonly Version[];
  credentials:readonly {refId:string;version:string;status:string}[];
};
const mapping = z.object({version:AssetVersionSchema,attachmentPaths:AttachmentPathsSchema}).strict();
const digest = (value:unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** Public preflight details never include an error's raw message, path, URL, script or credential ID. */
export function preparationIssue(error: unknown, location: McpPrepareInput["location"]) {
  const where = location.kind==="agent" ? "所选代理" : "本机";
  const reason = error instanceof Error ? error.message : "";
  const issue = (code:string,message:string) => ({code,message:where+"准备未完成，"+message+"。本次未启动，请修正后重新准备。"});
  if (error instanceof HttpFileError || error instanceof AttachmentPreparationError || reason==="mcp-attachment-unavailable")
    return issue("attachment_unavailable","请核对项目附件的绑定、文件和上传限制");
  if (error instanceof CredentialError || reason==="CREDENTIAL_VERSION_CONFLICT") {
    const kind = error instanceof CredentialError ? error.code : reason;
    const detail = kind==="CREDENTIAL_MISSING" ? "缺少固定凭据材料" :
      kind==="CREDENTIAL_VERSION_CONFLICT" ? "固定凭据版本已变化" : "固定凭据不可用";
    return issue("credential_unavailable",detail+"，请操作人在凭据管理中补齐或更新材料");
  }
  if (error instanceof NetworkProfileError) return issue("network_unavailable","请检查所选环境的网络配置和证书");
  if (error instanceof ExecutionHttpError && error.status===403) {
    if (error.code==="script_permission_denied") return issue(error.code,"没有保存脚本执行权限");
    return issue("forbidden","当前项目执行权限不足（forbidden）");
  }
  if (reason.startsWith("script-admission-denied:") || reason.startsWith("Execution profile no-script lacks script:"))
    return issue("script_approval_required","当前执行位置未获所选脚本的批准");
  if (reason==="mcp-local-test-data-material-unavailable") return issue("data_unavailable","请核对数据源及其文件");
}

function uploadPaths(prepared: PreparedExecution): Set<string> {
  const paths = new Set<string>();
  for (const {request} of selectCredentialRequests(prepared.snapshot,prepared.selections)) {
    if (request.protocol !== "http") continue;
    const body = request.body;
    if (body.kind === "binary" && body.file.sampleBytes === undefined) paths.add(body.file.path);
    if (body.kind === "multipart") for (const part of body.entries) {
      if (part.enabled && part.kind === "file" && part.file.sampleBytes === undefined) paths.add(part.file.path);
    }
  }
  return paths;
}

/** Bind a later CLI process to the files captured by Core without exposing paths or bytes. */
export async function localUploadFacts(prepared:PreparedExecution, root:string) {
  const paths = uploadPaths(prepared);
  if (!paths.size) return {};
  const facts: string[][] = [];
  for (const path of paths) {
    const file = await realpath(resolve(root,path));
    const info = await stat(file,{bigint:true});
    facts.push([file,...[info.dev,info.ino,info.size,info.mtimeNs,info.ctimeNs].map(String)]);
  }
  return {attachmentCount:paths.size,attachmentDigest:digest(facts)};
}

/** Local automation has no script grant. Agents still verify approval in the member service. */
export async function selectedOnlineFiles(snapshot:ProjectSnapshot, input:McpPrepareInput, read:()=>Promise<Bindings>) {
  const profile = input.location.kind === "agent" ? "trusted-core-script" : "no-script";
  const prepared = prepareExecution({snapshot,target:input.target,environmentId:input.environmentId,profile});
  const paths = uploadPaths(prepared);
  for (const selected of prepared.selections) {
    const driver = selected.testCase?.dataDriver;
    if (driver && !("kind" in driver)) paths.add(driver.sourcePath);
  }
  const materials:MaterialSelection = {projectId:input.projectId,credentials:[],attachments:[]};
  if (!paths.size) return {materials,facts:{}};
  const bindings = await read();
  const selected: [string,Version][] = [];
  const unique = new Map<string,Version>();
  for (const name of paths) {
    const item = Object.hasOwn(bindings,name) ? bindings[name] : undefined;
    if (!item) throw Error("mcp-attachment-unavailable");
    selected.push([name,item]);
    unique.set(item.refId,item);
  }
  materials.attachmentPaths = Object.fromEntries(selected);
  materials.attachments = [...unique.values()];
  return {materials,facts:{attachmentCount:paths.size,attachmentDigest:digest(selected)}};
}

export function verifyOnlineVersions(expected:Fixed, current:Metadata) {
  for (const [refId,version] of Object.entries(expected.credentials)) {
    if (!current.credentials.some(c=>c.refId===refId && c.status==="available" && c.version===version))
      throw Error("mcp-material-changed");
  }
  for (const [name,prior] of Object.entries(expected.paths)) {
    const same = (item:Version | undefined) => item?.refId===prior.refId && item.version===prior.version && item.hash===prior.hash;
    if (!Object.hasOwn(current.bindings,name) || !same(current.bindings[name]) || !current.attachments.some(same))
      throw Error("mcp-material-changed");
  }
}

export async function onlineExecutionFiles(cap:Online, project:McpProjectRead, input:McpPrepareInput, signal:AbortSignal) {
  const client = () => {
    if (!cap.team || cap.copySourceProjectId===project.projectId || input.projectId!==project.projectId)
      throw Error("project-scope-mismatch");
    const team = cap.team(project.projectId);
    const scope = team.context.scope;
    if (scope.projectId!==project.projectId || scope.workspaceId!==project.workspaceId || scope.groupId!==project.groupId)
      throw Error("project-scope-mismatch");
    return team;
  };
  const read = async (signal:AbortSignal) => {
    const team = client();
    const data = await team.request(signal)("GET",team.project+"attachment-bindings",undefined,mapping);
    return data.attachmentPaths;
  };
  const selection = await selectedOnlineFiles(project.snapshot,input,()=>read(signal));
  const paths = selection.materials.attachmentPaths ?? {};
  const files = Object.keys(paths).length>0;
  return {...selection, async verify(credentials:Versions, signal:AbortSignal) {
    const secrets = Object.keys(credentials).length>0;
    if (!files && !secrets) return;
    const team = client();
    const scope = team.context.scope;
    const current = {
      bindings:files ? await read(signal) : {},
      attachments:files ? await team.materials.listAttachments(scope,signal) : [],
      credentials:secrets ? await team.materials.listCredentials(scope,signal) : [],
    };
    verifyOnlineVersions({paths,credentials},current);
  }};
}

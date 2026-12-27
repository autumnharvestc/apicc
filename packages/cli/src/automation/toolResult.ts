import {z} from "zod";
import {aiText} from "./aiText.js";
import {stressText} from "./stressText.js";


const obj=z.record(z.string(),z.unknown());
export const outputSchema=z.object({
  schemaVersion:z.literal(1),
  source:z.object({kind:z.enum(["online","local"]),bindingId:z.string()}).passthrough().nullable(),
  data:obj,revision:z.string().optional(),
  completeness:z.object({complete:z.boolean(),pageComplete:z.boolean(),sourceComplete:z.boolean(),
    evidenceComplete:z.boolean().optional(),nextCursor:z.string().optional()}).optional(),
  limitations:z.array(z.string()).optional(),
});
const fields=["index","caseName","planRef","skippedCount","applicable","plannedRows","dataRows","statusCode","usesDraft","requestSelection","destination","environmentSource","environmentId","draftApproval","approval","requiresApproval","nodes","outerRows","plannedExecutions","previewId","binding","recursive","remaining","scopeRef","next","requiresConfirmation","instanceId","host","port","httpStatus","expiresAt","ruleId","responseBindingId","artifactId","fileName","byteLength","lossy","lossConfirmation","requiresLossConfirmation","nextOffset","sourceId","historyId","candidateId","changeId","objectRef","version","actor","verdict","name","apiName","method","path","kind","projectId","workspaceId","groupId","projectRef","assetRef","targetRef","id",
  "status","runId","state","reportState","startedAt","finishedAt","passed","failed","reportId","entryId","nodeId","durationMs","retentionUntil",
  "ticketId","intentId","proposalId","confirmation","revision","scope","executionFact","reasonCode","section","code",
  "materialRef","selectionRef","authKind","version","objectRef","change","field","risk","hidden","selected"] as const;
function brief(item:unknown) {
  if(!item || typeof item!=="object") return "";
  const row=item as Record<string,unknown>;
  return fields.filter(key=>["boolean","string","number"].includes(typeof row[key]))
    .map(key=>key+"="+String(row[key]).replace(/[\u0000-\u001f]/g," ")).join(" · ");
}
// Both representations derive exclusively from the caller's already sanitised business result.
export function textDetail(data:Record<string,unknown>){
  const lines=[brief(data),stressText(data),aiText(data)];
  function describeScript(item: Record<string, unknown> | undefined) {
    if (item?.failureKind !== "script") return;
    const stage = item.scriptStage;
    lines.push(stage === "module-pre" ? "模块前置脚本失败" : stage === "module-post" ? "模块后置脚本失败" :
      stage === "folder-pre" ? "文件夹前置脚本失败" : stage === "folder-post" ? "文件夹后置脚本失败" : "脚本执行失败");
  }
  describeScript(data);
  const clean=(v:unknown)=>typeof v==="string"?v.replace(/[\u0000-\u001f]/g," "):"";
  if(data.permissions&&typeof data.permissions==="object"&&Array.isArray(data.locations)){
    const flags=data.permissions as Record<string,unknown>;
    const allowed=(v:unknown)=>v===true?"允许":"关闭";
    lines.push("宿主权限  读取 "+allowed(flags.read)+" · 运行 "+allowed(flags.run)+" · 写入 "+allowed(flags.write)
      +" · 压测 "+allowed(flags.stress)+" · AI "+allowed(flags.ai));
    for(const location of data.locations){
      const scope=location.kind==="local"?"本机":"代理 "+clean(location.name)+" "+clean(location.agentId);
      const runtime=location.runtime;
      lines.push(scope+" · 运行 "+allowed(location.run)+(typeof location.plugins==="boolean"?" · 插件加载 "+(location.plugins?"开启":"关闭")
        :location.plugins==="agent-policy"?" · 插件由代理策略控制":"")
        +(runtime?" · Node "+clean(runtime.node)+" · V8 "+clean(runtime.v8):""));
    }
    lines.push("实际执行须通过当前项目和目标的预检。");
  }
  if(typeof data.desktopReview==="string"&&/^review:[0-9a-f-]{36}\.[0-9a-f]{64}$/.test(data.desktopReview))
    lines.push("桌面复核需要原成员在同一项目用原 edits、revision 和 desktopReview="+data.desktopReview+" 重新预览。请单独核对并确认新提案。");
  if(typeof data.reviewedProposalId==="string"&&/^[0-9a-f-]{36}$/.test(data.reviewedProposalId))
    lines.push("已核对原编辑输入 "+data.reviewedProposalId+"，本次生成独立草稿。");
  if(Array.isArray(data.items)) for(const item of data.items) {
    lines.push(brief(item));
    describeScript(item);
    const code=item?.assertion?.code;
    const evidence=item?.evidence;
    if(typeof code==="string" && /^ASSERTION_(MISSING|LIMIT|CONFIG|FAILED)$/.test(code)){
      const status=(v:unknown)=>typeof v==="number"&&Number.isInteger(v)&&v>=100&&v<=599;
      const comparison=evidence?.assertionTarget==="status"&&status(evidence.expected)&&status(evidence.actual)
        ? " · HTTP 状态码预期 "+evidence.expected+"，实际 "+evidence.actual : "";
      lines.push("断言 "+code+comparison);
    }
    if(Array.isArray(item?.scriptEvents)) {
      lines.push("脚本日志来源（按执行顺序，正文不保留）");
      for(const event of item.scriptEvents) {
        const scope=event?.scope==="module"?"模块":event?.scope==="folder"?"目录":"";
        const phase=event?.source==="pre"?"前置":event?.source==="post"?"后置":"脚本";
        const level=["log","debug","info","warn","error"].includes(event?.level)?event.level:"";
        const action=event?.code==="script-start"?"开始":event?.code==="script-failed"?"失败":event?.code?"记录受限":"输出";
        lines.push("  "+scope+phase+" · "+action+" · "+level);
      }
    }
    if(Number.isSafeInteger(item?.consoleOmitted)&&item.consoleOmitted>0) lines.push("控制台省略 "+item.consoleOmitted+" 条");
    if(item?.consoleFailed) lines.push("控制台记录不完整");
    if(item?.objectRef && Array.isArray(item.fields)) for (const field of item.fields) lines.push("  字段   "+brief(field));
    if(item?.objectRef && Array.isArray(item.impacts)) for (const impact of item.impacts) lines.push("  影响   "+brief(impact));
    if(item?.materialRef&&typeof item.reason==="string"&&/^[a-z-]{1,40}$/.test(item.reason)) lines.push("  reason="+item.reason);
  }
  if(Array.isArray(data.changes)) for(const change of data.changes) {
    if(!change||typeof change!=="object") continue;
    lines.push([clean(change.kind),clean(change.action),clean(change.id)].filter(Boolean).join(" · "));
    if(Array.isArray(change.fields)) for(const field of change.fields) {
      if(!field||typeof field!=="object") continue;
      lines.push("  "+clean(field.field)+"   "+(clean(field.before)||"—")+" → "+(clean(field.after)||"—"));
    }
    for(const [key,label] of [["dependencies","依赖"],["impacts","影响"]] as const) {
      if(Array.isArray(change[key])&&change[key].length) lines.push("  "+label+"   "+change[key].map(clean).join(" · "));
    }
  }
  for (const key of ["references","usedBy"] as const) {
    const links=data[key];
    if(Array.isArray(links))for(const link of links) {
      const detail=[key==="references"?"引用":"使用位置",brief(link)];
      for(const [field,label] of [["nodeIds","节点"],["scenarioNumbers","场景"],["stages","阶段"]] as const)
        if(Array.isArray(link[field]))detail.push(label+" "+link[field].map((id:unknown)=>clean(String(id))).join("、"));
      lines.push(detail.join("   "));
    }
  }
  if(data.nextCursor) lines.push("下一页 cursor="+data.nextCursor);
  return lines.filter(Boolean).join("\n");
}

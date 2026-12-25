import {textDetail} from "./toolResult.js";

const labels:Record<string,string>={
 workspaceProblems:"工作区问题",problems:"项目问题",
 projectRef:"项目引用",assetRef:"资源引用",targetRef:"目标引用",projectId:"项目 ID",workspaceId:"工作区 ID",
 workspaceName:"工作区",groupId:"分组 ID",groupName:"分组",assetId:"资源",apiName:"接口",scope:"范围",revision:"版本",
 version:"版本",definitionRevision:"执行版本",actor:"操作者",status:"状态",state:"运行状态",verdict:"结论",reportState:"报告状态",
 runId:"运行引用",reportId:"报告引用",ticketId:"准备票据",intentId:"提交意图",proposalId:"提案",confirmation:"确认值",
 kind:"类型",method:"方法",path:"路径",description:"说明",access:"权限",environmentId:"环境",environmentSource:"环境来源",
 destination:"目标",usesDraft:"使用调试草稿",requestSelection:"请求来源",agentId:"代理 ID",location:"执行位置",startedAt:"开始时间",
 attachmentCount:"附件路径数",attachmentDigest:"附件版本摘要",materialVersions:"凭据版本",executionProfile:"执行档位",
 policyVersion:"策略版本",networkRevision:"网络配置版本",networkSelection:"网络选择",scriptPlanDigest:"脚本摘要",
 startedAtMs:"开始时间",durationMs:"耗时 (ms)",dataRows:"数据行",skippedCount:"未选用例",plannedRows:"预计行数",
 passed:"通过",failed:"失败",skipped:"跳过",reasonCode:"原因",cancellation:"停止申请",expiresAt:"有效期至",
 configurationScopes:"配置作用域",installationNode:"安装需要 Node.js",runtime:"执行进程",onlineProfile:"登录配置",
 plugins:"插件加载",pluginInstall:"插件安装",modelConnection:"个人模型连接",assetBinding:"资产绑定",privateMaterial:"个人材料",agentAssignment:"代理分配",
 node:"Node.js",v8:"V8",platform:"平台",compatibleRuntime:"受控脚本兼容",controlled:"支持的运行时",nodeVersion:"Node.js",
 references:"引用",usedBy:"使用位置",nodeIds:"节点",scenarioNumbers:"场景",stages:"阶段",next:"下一步",v8Version:"V8",capabilities:"能力",approval:"批准值",requiresApproval:"需要批准",binding:"绑定摘要",items:"结果",
 nextCursor:"下一页 --cursor",nextOffset:"下一页 offset",name:"名称",directory:"目录",fields:"字段",id:"ID",
 agentDiscovery:"代理发现",plan:"执行预览",changes:"变更",diagnostics:"诊断",locations:"执行位置",total:"合计",
};
const state:Record<string,string>={passed:"通过",succeeded:"成功",failed:"失败",rejected:"已拒绝",prepared:"已准备",
 accepted:"已接纳",archived:"已归档",queued:"排队中",pending:"等待中",running:"执行中",ended:"已结束",
 cancelled:"已取消",unknown:"未知",timeout:"等待超时","case-override":"用例覆盖",definition:"接口定义",local:"本机",agent:"代理","agent-policy":"由代理策略控制"};
const printable=(value:unknown)=>String(value).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g," ");
const dict=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
function label(key:string){return Object.hasOwn(labels,key)?labels[key]!:printable(key);}
function show(key:string,value:unknown){
 if(typeof value==="boolean")return value?"是":"否";
 const s=printable(value);
 if(["runtime","onlineProfile","pluginInstall","modelConnection","assetBinding","privateMaterial","agentAssignment"].includes(key)){
   const scopes:Record<string,string>={process:"当前进程",user:"当前用户",project:"当前项目","user-project":"用户与项目","workspace-project":"工作区与项目"};
   if(Object.hasOwn(scopes,s))return scopes[s]!;
 }
 if(["kind","state","status","verdict","requestSelection","reportState"].includes(key)&&Object.hasOwn(state,s))return state[s]!;
 return s;
}

// Only values already approved for the command output reach this formatter.
// Machine callers keep the original versioned response, including business text.
export function humanOutput(data:unknown){
 if(!dict(data))return printable(data);
 const lines:string[]=[];
 const render=(record:Record<string,unknown>,indent:string)=>{
   const title=["method","name","apiName"].map(k=>record[k]).filter(v=>typeof v==="string"&&v).map(printable);
   if(title.length)lines.push(indent+title.join(" · "));
   const prefix=title.length?indent+"  ":indent;
   for(const [key,value] of Object.entries(record)){
     if(["name","method","apiName"].includes(key)||value===undefined||value===null)continue;
     if(Array.isArray(value)){
       if(!value.length){if(key==="items")lines.push(prefix+"没有匹配项");continue;}
       if(value.every(v=>typeof v!=="object"))lines.push(prefix+label(key)+"  "+value.map(printable).join(key==="directory"?" / ":"、"));
       else if(indent.length<6){
         lines.push(prefix+label(key)+"  "+value.length+" 项");
         for(const child of value)if(dict(child))render(child,prefix+"  ");
       }
     }else if(dict(value)){
       if(indent.length<6){lines.push(prefix+label(key));render(value,prefix+"  ");}
     }else lines.push(prefix+label(key)+"  "+show(key,value));
   }
 };
 render(data,"");
 const text=lines.join("\n")||textDetail(data)||"操作完成";
 return text.length<=128000?text:text.slice(0,125000)+"\n其余内容已省略。使用 --output json 读取此页。"+(data.nextCursor?"\n下一页 --cursor "+printable(data.nextCursor):"");
}

<script setup lang="ts">
import { computed, ref, shallowRef, toRaw, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Modal as AModal } from "ant-design-vue";
import type { ApiccApi } from "../../../shared/types.js";
import type { ProposalCommand, ProposalReview, ProposalSummary } from "../../../shared/automationProposals.js";

const props=defineProps<{
  api:Pick<ApiccApi,"automationProposal">;
  scope:ProposalCommand["scope"];
  dirty:boolean;
  writable:boolean;
}>();
const emit=defineEmits<{close:[];applied:[]}>();
const {locale}=useI18n();
const label=(zh:string,en:string)=>locale.value.startsWith("zh")?zh:en;
const labels:Record<string,[string,string]>={
  collection:["模块","Module"],folder:["文件夹","Folder"],api:["接口","API"],case:["用例","Case"],
  folders:["子文件夹","Folders"],apis:["接口","APIs"],cases:["用例","Cases"],
  environment:["环境","Environment"],workflow:["工作流","Workflow"],suite:["套件","Suite"],dataset:["数据集","Dataset"],
  stressPlan:["压测计划","Stress plan"],create:["新建","Create"],update:["修改","Update"],move:["移动","Move"],
  order:["顺序","Order"],copy:["复制","Copy"],delete:["删除","Delete"],name:["名称","Name"],scope:["作用范围","Scope"],
  description:["说明","Description"],id:["标识","ID"],tags:["标签","Tags"],status:["状态","Status"],settings:["设置","Settings"],
  inheritance:["继承设置可能改变","Inherited settings may change"],"display-order":["显示顺序","Display order"],
  "include-cases":["包含用例","Include cases"],"exclude-cases":["排除用例","Exclude cases"],
  "include-dependencies":["包含依赖","Include dependencies"],"exclude-dependencies":["排除依赖","Exclude dependencies"],
  "exclude-history":["不复制历史","Exclude history"],"exclude-approvals":["不复制授权","Exclude approvals"],
  "script-approval-required":["脚本执行前需另行批准","Scripts require separate approval"],
  "stress-confirmation-required":["压测执行前需另行确认","Stress runs require separate confirmation"],
  material:["材料","Material"],bind:["绑定","Bind"],credential:["凭据引用","Credential reference"],
  attachment:["附件引用","Attachment reference"],location:["执行位置","Execution location"],local:["本机","Local"],
  entryId:["表单项标识","Form entry ID"],"runtime-check-required":["运行前仍需核对可用性","Availability is checked again before execution"],
  variables:["变量","Variables"],extends:["继承自","Extends"],baseUrls:["模块地址","Module URLs"],
  documentation:["设计说明","Documentation"],protocol:["协议","Protocol"],method:["方法","Method"],path:["路径","Path"],
  headers:["请求头","Headers"],query:["查询参数","Query"],cookies:["Cookie","Cookies"],pathParams:["路径参数","Path parameters"],
  auth:["认证引用","Auth reference"],body:["正文","Body"],responses:["响应定义","Responses"],parent:["所在目录","Directory"],
  requestOverride:["独立请求","Request override"],preOperations:["前置操作","Before request"],postOperations:["后置操作","After response"],
  assertions:["断言","Assertions"],extractors:["提取规则","Extractors"],parameters:["参数","Parameters"],
  columns:["列","Columns"],rows:["行","Rows"],selection:["成员","Members"],nodes:["节点","Nodes"],edges:["连线","Edges"],
  dataDriver:["数据绑定","Data binding"],plan:["负载与场景","Load and scenarios"],inputs:["输入","Inputs"],outputs:["输出","Outputs"],
  request:["请求","Request"],baseUrl:["基础地址","Base URL"],target:["目标","Target"],match:["匹配方式","Match"],
  expected:["预期值","Expected value"],op:["比较方式","Operator"],kind:["类型","Kind"],type:["类型","Type"],
  content:["内容","Content"],required:["必填","Required"],selector:["选择器","Selector"],formatVersion:["格式版本","Format version"],
  load:["负载","Load"],scenarios:["场景","Scenarios"],termination:["结束条件","Termination"],maxVus:["最大并发用户","Maximum VUs"],
  durationMs:["时长（毫秒）","Duration (ms)"],maxIterations:["迭代次数上限","Maximum iterations"],url:["地址","URL"],
  version:["版本","Version"],updatedAt:["更新时间","Updated at"],limits:["限制","Limits"],executionVersion:["执行版本","Execution version"],
  collectionId:["模块标识","Module ID"],caseId:["用例标识","Case ID"],apiId:["接口标识","API ID"],workflowId:["工作流标识","Workflow ID"],
  datasetId:["数据集标识","Dataset ID"],environmentId:["环境标识","Environment ID"],variable:["变量","Variable"],
  draft:["待复核","Pending"],applied:["已采用","Applied"],unknown:["结果待核对","Unverified"],conflict:["版本冲突","Conflict"],
};
function term(key?:string) {
  if(!key) return "—";
  const pair=labels[key];
  if(pair) return label(...pair);
  if(key==="已设置") return label(key,"Set");
  if(/^agent \d+$/.test(key)) return label("代理 ","Agent ")+key.split(" ")[1];
  if(/^\d+ 项$/.test(key)) return label(key,key.split(" ")[0]+" items");
  if(key.startsWith("delete-cases:")) return label("连同用例删除","Cases deleted")+" × "+key.split(":")[1];
  return key;
}
function fieldLabel(path:string) {
  return path.split(".").map(part=>part.replace(/^[^[]+/,term)).join(" › ");
}
function display(value?:string) {
  if(!value) return "—";
  if(value==="已隐藏") return label(value,"Hidden");
  if(value==="已修改（值已隐藏）") return label(value,"Changed (hidden)");
  return /^\d+ 项$/.test(value)?term(value):value;
}
function timestamp(value:string) {
  const date=new Date(value);
  return Number.isFinite(date.valueOf())?date.toISOString().replace("T"," ").replace("Z"," UTC"):"—";
}
const review=shallowRef<ProposalReview>();
const selected=ref("");
const current=computed(()=>review.value?.proposals.find(item=>item.id===selected.value));
const busy=ref(false);
const error=ref(false);
const pending=ref<"apply"|"discard">();
let epoch=0;
function choose(row?:ProposalSummary) {pending.value=undefined;selected.value=row?.id??"";}
function close(){if(!busy.value) emit("close");}
async function run(action:"list"|"apply"|"discard"|"reconcile") {
  if(busy.value) return;
  const before=current.value;
  if(action!=="list"&&!before) return;
  if(action==="apply"&&(!props.writable||props.dirty||!before?.confirmation||before.status!=="draft")) return;
  const scope=structuredClone(toRaw(props.scope));
  const args:ProposalCommand=action==="list"?{operation:action,scope}:action==="apply"?
    {operation:action,id:before!.id,scope,confirmation:before!.confirmation!}:{operation:action,id:before!.id,scope};
  const own=++epoch;
  pending.value=undefined;busy.value=true;error.value=false;
  try {
    const result=await props.api.automationProposal(args);
    if(epoch!==own) return;
    review.value=result;
    const next=result.proposals.find(item=>item.id===before?.id);
    choose(next??result.proposals[0]);
    if((action==="apply"||action==="reconcile")&&next?.status==="applied") emit("applied");
  } catch {
    if(epoch===own) {error.value=true;review.value=undefined;}
  } finally {if(epoch===own) busy.value=false;}
}
watch(()=>props.scope,()=>{epoch++;busy.value=false;review.value=undefined;choose();void run("list");},{immediate:true});
watch(()=>[props.dirty,props.writable],()=>{pending.value=undefined;});
</script>

<template>
  <a-modal open centered :width="960" :z-index="1500" :footer="null" :title="label('自动化提案','Automation proposals')"
    :mask-closable="false" :closable="!busy" :keyboard="!busy" @cancel="close">
    <section class="proposals" :aria-busy="busy">
      <header>
        <div v-if="review"><strong>{{ review.projectName }}</strong> · {{ label("项目","Project") }} {{ review.projectId }}
          <details><summary>{{ label("当前版本","Current version") }} {{ review.revision.slice(0,12) }}</summary>{{ review.revision }}</details>
        </div>
        <button type="button" :disabled="busy" @click="run('list')">{{ label("刷新","Refresh") }}</button>
      </header>
      <p role="status" v-if="busy">{{label("处理中…","Working…")}}</p>
      <p role="alert" v-if="error">{{ label("无法核实当前项目或版本。请刷新项目，再核对提案状态。","Could not verify this project or version. Refresh the project and check the proposal status.") }}</p>
      <p v-if="review&&!current">{{ label("此项目还没有提案。可从 CLI 或 MCP 预览变更。","No proposals for this project. Preview changes with the CLI or MCP.") }}</p>
      <div class="review" v-if="review&&current">
        <nav :aria-label="label('提案列表','Proposals')">
          <button type="button" v-for="row in review.proposals" :key="row.id" :aria-pressed="row.id===current.id" :disabled="busy" @click="choose(row)">
            <strong>{{term(row.status)}}</strong> · {{row.changes.length}} {{ label("项","changes") }}
            <small>{{timestamp(row.created)}}</small>
          </button>
        </nav>
        <article>
          <details><summary>{{label("提案基线","Proposed against")}} {{current.revision.slice(0,12)}}</summary>
            <p>{{current.revision}}</p>{{label("提案编号","Proposal ID")}} {{current.id}}
          </details>
          <p v-if="current.sourceProjectId">{{label("复制来源","Copy from project")}} {{current.sourceProjectId}} · {{current.sourceRevision?.slice(0,12)}}</p>
          <p role="alert" v-if="current.status==='conflict'">{{label("原版本已过期，请按当前项目重新预览。","The version changed. Preview again against the current project.")}}</p>
          <p role="alert" v-if="current.status==='unknown'">{{label("写入结果未知，请核对后再操作。","The save result is unknown. Verify it before continuing.")}}</p>
          <section v-for="(change,index) in current.changes" :key="index" class="change">
            <h4>{{ index+1 }}. {{term(change.action)}} {{term(change.kind)}} <small>{{ change.id }}</small></h4>
            <table>
              <thead><tr><th>{{label("字段","Field")}}</th><th>{{label("原值","Before")}}</th><th>{{label("提案","After")}}</th></tr></thead>
              <tbody><tr v-for="(field,n) in change.fields" :key="n"><th>{{fieldLabel(field.field)}}</th>
                <td>{{display(field.before)}}</td><td>{{display(field.after)}}</td></tr></tbody>
            </table>
            <p v-if="change.dependencies.length">{{label("依赖","Dependencies")}} · {{change.dependencies.join(" · ")}}</p>
            <p class="impact" v-if="change.impacts.length">{{label("影响","Impact")}} · {{change.impacts.map(term).join(" · ")}}</p>
          </section>
        </article>
      </div>
      <p v-if="current?.status==='draft'&&(dirty||!writable)" role="alert">{{label("请先处理未保存的修改，并确认项目可写。","Resolve unsaved edits and check project write access first.")}}</p>
      <footer v-if="current">
        <template v-if="pending">
          <span>{{ pending==="apply"?label("采用整份提案会保存上述修改，不会启动运行。","Apply all changes to this project without starting a run."):
            label("拒绝后将移除此提案，正式定义不变。","Rejecting removes this proposal and leaves saved assets unchanged.") }}</span>
          <button type="button" data-testid="proposal-cancel" @click="pending=undefined">{{label("取消","Cancel")}}</button>
          <button type="button" class="primary" data-testid="proposal-confirm" :disabled="busy" @click="run(pending)">
            {{ pending==="apply"?label("确认采用","Apply changes"):label("确认拒绝","Reject proposal") }}
          </button>
        </template>
        <template v-else>
          <button type="button" :disabled="busy" @click="close">{{label("返回","Back")}}</button>
          <button type="button" v-if="current.status==='unknown'" :disabled="busy" @click="run('reconcile')">{{label("核对结果","Verify result")}}</button>
          <button type="button" v-if="current.status==='draft'||current.status==='conflict'" :disabled="busy" @click="pending='discard'">{{label("拒绝提案","Reject proposal")}}</button>
          <button type="button" v-if="current.status==='draft'" class="primary" data-testid="proposal-apply"
            :disabled="busy||dirty||!writable" @click="pending='apply'">{{label("采用提案","Apply proposal")}}</button>
        </template>
      </footer>
    </section>
  </a-modal>
</template>

<style scoped>
.proposals { overflow-wrap:anywhere; display:grid; gap:14px; min-width:0; font-size:14px; }
.proposals header,.proposals footer { display:flex; align-items:center; flex-wrap:wrap; gap:10px; justify-content:space-between; }
.proposals footer { justify-content:flex-end; border-top:1px solid #dce2ea; padding-top:12px; }
.proposals footer span { flex:1 1 260px; }
.proposals button { padding:7px 14px; border:1px solid #adbccc; border-radius:7px; background:transparent; color:inherit; cursor:pointer; }
.proposals button:disabled { opacity:.52; cursor:default; }
.proposals .primary { color:#fff; background:#175fba; border-color:#175fba; }
.proposals .review { display:grid; grid-template-columns:218px minmax(0,1fr); gap:18px; }
.review article,.review nav { max-height:52vh; overflow:auto; padding:2px 8px 3px 2px; }
.review nav button { display:block; width:100%; text-align:left; margin-bottom:8px; }
.review nav button[aria-pressed=true] { background:#e9f2ff; color:#124a91; border-color:#4383cf; }
.review h4 { margin:14px 0 8px; }
.review small { display:block; font-weight:400; opacity:.78; }
.review table { table-layout:fixed; width:100%; border-collapse:collapse; }
.review th,.review td { text-align:left; padding:6px 9px; border-bottom:1px solid #dce2ea; }
.review thead { background:rgba(120,135,150,.12); }
.impact,.proposals [role=alert] { color:#ad4a09; }
.proposals p { margin:6px 0; }
.proposals summary { cursor:pointer; }
@media(max-width:700px){.proposals .review{grid-template-columns:minmax(0,1fr);gap:8px}.review nav{max-height:14vh}.review article{max-height:min(38vh,calc(100vh - 445px))}}
</style>

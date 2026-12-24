<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { z } from "zod";
import { AdminApiError, type AdminClient } from "../api/client.js";
import type { AdminMember, AdminProject } from "../api/contract.js";

const props=defineProps<{client:AdminClient;workspaceId:string;projectId:string}>();
const {locale}=useI18n();
const tr=(zh:string,en:string)=>locale.value.startsWith("zh")?zh:en;
const labels:Record<string,[string,string]>={
  cli:["流水线委托","CLI delegation"],"remote-member":["远程 MCP 成员","Remote MCP member"],
  "remote-machine":["远程 MCP 机器","Remote MCP machine"],
  read:["读取","Read"],run:["运行","Run"],cancel:["取消运行","Cancel"],write:["变更","Change"],stress:["压测","Load test"],
  publish:["发布","Publish"],revoke:["撤销","Revoke"],external:["外发","Send externally"],
  "list-assets":["列出资产","List assets"],"get-asset":["查看资产","Read asset"],"agents-list":["查询执行代理","List agents"],
  capabilities:["查询开放能力","Check capabilities"],
  "list-runs":["查询运行记录","List runs"],"get-run":["查看运行状态","Read run status"],"get-report":["查看报告","Read report"],
  "prepare-run":["准备运行","Prepare run"],"start-run":["启动运行","Start run"],"cancel-run":["取消运行","Cancel run"],
  "discard-run":["放弃准备","Discard prepared run"],
  "changes-preview":["预览变更","Preview changes"],"changes-apply":["应用变更","Apply changes"],
  "changes-get":["查看变更","Inspect changes"],"changes-list":["列出提案","List proposals"],
  "changes-discard":["丢弃提案","Discard proposal"],"changes-reconcile":["核验写入结果","Reconcile changes"],
  "changes-materials":["查看已声明材料","Read declared materials"],
  "changes-dataset":["查看脱敏数据集","Read redacted dataset"],"changes-environment":["核对环境来源","Check environment sources"],
  "stress-plans-list":["列出压测计划","List load tests"],"stress-plan-get":["查看压测计划","Read load test"],
  "stress-preview":["预览压测","Preview load test"],"stress-approve":["确认压测方案","Confirm load test"],
  "stress-start":["启动压测","Start load test"],"stress-status":["查看压测状态","Read load test status"],
  "stress-stop":["停止压测","Stop load test"],"stress-compare":["对比压测结果","Compare load tests"],
  grant:["签发授权","Issue grant"],access:["核验授权","Check access"],confirm:["操作审批","Review action"],
  approved:["已批准","Approved"],allowed:["已放行","Admitted"],pending:["待审批","Awaiting approval"],
  ok:["已完成","Completed"],issued:["已签发","Issued"],unknown:["结果未知","Outcome unknown"],
  denied:["已拒绝","Denied"],recovered:["已核实原结果","Outcome recovered"],revoked:["已撤销","Revoked"],
  active:["有效","Active"],expired:["已到期","Expired"],unavailable:["不可用工具","Unavailable tool"],
  submit:["提交任务","Submit job"],submitted:["已接纳任务","Job accepted"],
};
const label=(key:string)=>Object.hasOwn(labels,key)?tr(...labels[key]!):key;
const time=(stamp:string)=>new Date(stamp).toISOString().replace("T"," ").replace("Z"," UTC");
const modes=["remote-member","remote-machine","cli"] as const;
const stamp=z.string().datetime({offset:true});
const schema=z.object({
  tools:z.record(z.string(),z.string()),
  grants:z.array(z.object({
    id:z.string(),name:z.string(),mode:z.enum(modes),memberId:z.string(),delegatorId:z.string(),tools:z.array(z.string()),
    actions:z.array(z.string()),concurrency:z.number(),expiresAt:stamp,revoked:z.boolean(),copySourceProjectId:z.string().nullish(),
  })),
  approvals:z.array(z.object({
    id:z.string(),grantId:z.string(),tool:z.string(),objectId:z.string(),agentId:z.string(),expiresAt:stamp,
  })),
  events:z.array(z.object({
    id:z.string(),grantId:z.string(),actorId:z.string(),memberId:z.string(),delegatorId:z.string(),tool:z.string(),
    objectId:z.string(),callId:z.string(),jobId:z.string(),outcome:z.string(),createdAt:stamp,
  })),
});
const issued=z.object({id:z.string(),token:z.string().min(1),expiresAt:stamp});
type View=z.infer<typeof schema>;
type Plan={path:string;body:Record<string,unknown>;verb:string;details:string;issue?:boolean};
const view=shallowRef<View>();
const members=shallowRef<AdminMember[]>([]),projects=shallowRef<AdminProject[]>([]);
const path=computed(()=>"/workspaces/"+encodeURIComponent(props.workspaceId)+"/projects/"+encodeURIComponent(props.projectId)+"/automation");
const member=(id:string)=>members.value.find(item=>item.userId===id)?.displayName||"#"+id;
const project=(id:string)=>projects.value.find(item=>item.id===id)?.name||"#"+id;
const grantName=(id:string)=>view.value?.grants.find(item=>item.id===id)?.name||id;
const name=ref(""),subject=ref(""),mode=ref<typeof modes[number]>("remote-member"),source=ref("");
const parallel=ref(1),days=ref(7),selected=ref(["list-assets"]);
const sections=computed(()=>{
  const groups=new Map<string,string[]>();
  for(const [key,action] of Object.entries(view.value?.tools??{}).sort()){
    if(key==="discard-run")continue;
    if (!groups.has(action)) groups.set(action,[]);
    groups.get(action)!.push(key);
  }
  return Array.from(groups);
});
const actions=computed(()=>Array.from(new Set(["read",...selected.value.map(key=>view.value!.tools[key]!)])));
const mayCopy=computed(()=>mode.value!=="cli"&&actions.value.includes("write"));
const valid=computed(()=>name.value.trim()&&subject.value&&selected.value.length&&
  Number.isInteger(parallel.value)&&parallel.value>=1&&parallel.value<=64&&Number.isInteger(days.value)&&days.value>=1&&days.value<=90);
const plan=shallowRef<Plan>();
const cancelButton=ref<HTMLButtonElement>();
let returnFocus:HTMLElement|null=null;
watch(plan,value=>{
  if(value){
    returnFocus=document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelButton.value?.focus();
  }else returnFocus?.focus();
},{flush:"post"});
const busy=ref(false),error=ref(""),notice=ref(""),canCopy=ref(false);
let generation=0,credential="";
function forget(){
  credential="";
  canCopy.value=false;
}
function clear(){
  view.value=undefined;
  members.value=[];
  projects.value=[];
  plan.value=undefined;
  name.value=subject.value=source.value=error.value=notice.value="";
  selected.value=["list-assets"];
  parallel.value=1;
  days.value=7;
  mode.value="remote-member";
  forget();
}
async function copy(){
  if(!credential||busy.value)return;
  const current=generation;
  busy.value=true;
  try{
    await navigator.clipboard.writeText(credential);
    if(current!==generation)return;
    forget();
    notice.value=tr("凭据已复制，请立即转入安全存储并清空剪贴板。","Copied. Transfer it to secure storage and clear your clipboard.");
  }catch{
    if(current===generation)error.value=tr("复制失败，请允许剪贴板访问，或撤销本次授权。","Allow clipboard access or revoke this grant.");
  }finally{if(current===generation)busy.value=false;}
}
function review(){
  if(!valid.value||busy.value||plan.value||canCopy.value)return;
  const expiresAt=new Date(Date.now()+days.value*86400000).toISOString();
  const copySourceProjectId=mayCopy.value?source.value:"";
  const tools=[...selected.value];
  if(tools.includes("prepare-run"))tools.push("discard-run");
  const body={mode:mode.value,name:name.value.trim(),memberId:subject.value,actions:actions.value,tools,
    concurrency:parallel.value,expiresAt,confirm:true,...(copySourceProjectId?{copySourceProjectId}:{})};
  plan.value={path:path.value,body,issue:true,verb:tr("确认签发","Issue grant"),details:[
    body.name,label(body.mode),member(body.memberId)+" #"+body.memberId,body.tools.map(label).join(" / "),
    body.concurrency+tr(" 个并发"," concurrent calls"),tr("到期时间 ","Expires ")+time(expiresAt),
    ...(copySourceProjectId?[tr("只读来源 ","Read-only source ")+project(copySourceProjectId)+" #"+copySourceProjectId]:[]),
  ].join(" · ")};
}
function revoke(grant:View["grants"][number]){
  plan.value={path:path.value+"/"+encodeURIComponent(grant.id)+"/revoke",body:{confirm:true},verb:tr("确认撤销","Revoke"),
    details:grant.name+" · "+member(grant.memberId)+" · "+grant.id+" · "+
      tr("立即停止后续访问。已接纳的运行需单独取消。","Blocks further access immediately. Cancel accepted jobs separately.")};
}
function decision(call:View["approvals"][number],allow:boolean){
  plan.value={path:path.value+"/approvals/"+encodeURIComponent(call.id),body:{allow},verb:allow?tr("批准一次","Approve once"):tr("拒绝请求","Deny"),
    details:[grantName(call.grantId),label(call.tool),call.objectId,call.agentId?tr("代理 ","Agent ")+call.agentId:"",
      call.id,time(call.expiresAt)].filter(Boolean).join(" · ")};
}
async function refresh(action?:Plan){
  if(busy.value)return;
  const current=++generation;
  busy.value=true;
  error.value=notice.value="";
  plan.value=undefined;
  try{
    if(action){
      const result=await props.client.request({method:"POST",path:action.path,body:action.body,schema:action.issue?issued:undefined});
      if(current!==generation)return;
      if(action.issue){
        credential=issued.parse(result).token;
        canCopy.value=true;
        name.value="";
      }else{
        forget();
        notice.value=tr("已提交，结果见下方审计记录。","Submitted. Check the audit log below.");
      }
    }
    const [data,people,items]=await Promise.all([
      props.client.request({method:"GET",path:path.value,schema}),
      props.client.listMembers(props.workspaceId),
      props.client.orgListProjects(props.workspaceId),
    ]);
    if(current!==generation)return;
    view.value=schema.parse(data);
    members.value=people;
    projects.value=items;
  }catch(e){
    if(current!==generation)return;
    if(e instanceof AdminApiError&&[401,403].includes(e.status)){
      clear();
      error.value=tr("需要项目管理权限，请核对成员和动作的有效权限。","Check project administrator permission and the member’s access.");
    }else{
      view.value=undefined;
      error.value=tr("无法确认结果，请刷新后核对审计记录。","Could not verify the outcome. Refresh and check the audit log.");
    }
  }finally{if(current===generation)busy.value=false;}
}
watch(()=>[props.client,props.client.token,path.value],()=>{
  ++generation;
  busy.value=false;
  clear();
  void refresh();
},{immediate:true,flush:"sync"});
onUnmounted(()=>{++generation;forget();});
</script>

<template>
  <section class="admin-page automation" :aria-busy="busy">
    <header class="row">
      <h1>{{ tr("自动化接入","Automation access") }} · {{project(projectId)}} <small>#{{projectId}}</small></h1>
      <button type="button" :disabled="busy||!!plan" @click="refresh()">{{tr("刷新","Refresh")}}</button>
    </header>
    <p v-if="error" role="alert">{{error}}</p>
    <p v-if="notice" role="status">{{notice}}</p>
    <p v-if="busy" role="status">{{tr("正在核对…","Checking…")}}</p>
    <aside v-if="canCopy" class="row" role="status">
      <span>{{tr("签发成功。离开此页后无法取回凭据，请立即保存。","Grant issued. Save the credential before leaving this page.")}}</span>
      <button class="primary" type="button" :disabled="busy" @click="copy">{{tr("复制一次性接入凭据","Copy credential once")}}</button>
      <button type="button" :disabled="busy" @click="forget">{{tr("清除凭据","Clear credential")}}</button>
    </aside>
    <template v-if="view">
      <aside v-if="plan" class="confirm" role="alertdialog" aria-modal="true" :aria-label="plan.verb" @keydown.esc="plan=undefined">
        <strong>{{project(projectId)}} #{{projectId}}</strong>
        <p>{{plan.details}}</p>
        <div class="buttons">
          <button ref="cancelButton" type="button" data-testid="action-cancel" @click="plan=undefined">{{tr("取消","Cancel")}}</button>
          <button type="button" class="primary" data-testid="action-confirm" @click="refresh(plan)">{{plan.verb}}</button>
        </div>
      </aside>
      <section class="card">
        <h2>{{tr("待审批","Awaiting approval")}} ({{view.approvals.length}})</h2>
        <p>{{tr("仅批准同一授权、对象、代理和完整参数的一次调用。批准后由调用方重新提交。","Approval covers one matching grant, object, agent and parameter set. The caller must resubmit.")}}</p>
        <article v-for="call in view.approvals" :key="call.id" class="row">
          <div>
            <strong>{{label(call.tool)}} · {{grantName(call.grantId)}}</strong>
            <p>{{call.objectId}} <span v-if="call.agentId"> · {{tr("代理","Agent")}} #{{call.agentId}}</span></p>
            <small>{{tr("确认编号","Request")}} {{call.id}} · {{tr("到期","Expires")}} {{time(call.expiresAt)}}</small>
          </div>
          <div class="buttons">
            <button :disabled="busy||!!plan" @click="decision(call,false)">{{tr("拒绝","Deny")}}</button>
            <button :data-testid="'approve-'+call.id" :disabled="busy||!!plan" @click="decision(call,true)">{{tr("批准一次","Approve once")}}</button>
          </div>
        </article>
      </section>
      <section class="card">
        <h2>{{tr("项目授权","Project grants")}} ({{view.grants.length}})</h2>
        <p>{{tr("有效权限受成员和委托方当前权限限制。调整授权时请撤销原授权并重新签发。","Both parties’ current permissions apply. To change a grant, revoke it and issue a new one.")}}</p>
        <article v-for="g in view.grants" :key="g.id" class="row">
          <div>
            <strong>{{g.name}} · {{label(g.mode)}}</strong> · {{label(g.revoked?"revoked":Date.parse(g.expiresAt)<=Date.now()?"expired":"active")}}
            <p>{{tr("成员","Member")}} {{member(g.memberId)}} #{{g.memberId}} · {{tr("委托方","Delegator")}} {{member(g.delegatorId)}} #{{g.delegatorId}}</p>
            <p>{{g.concurrency}}{{tr(" 个并发"," concurrent calls")}} · {{tr("到期","Expires")}} {{time(g.expiresAt)}}</p>
            <p>{{g.tools.map(label).join(" / ")}}</p>
            <p v-if="g.copySourceProjectId">{{tr("只读复制来源","Read-only copy source")}} {{project(g.copySourceProjectId)}} #{{g.copySourceProjectId}}</p>
            <small>{{tr("授权编号","Grant")}} {{g.id}}</small>
          </div>
          <button v-if="!g.revoked" :disabled="busy||!!plan" :data-testid="'revoke-'+g.id" @click="revoke(g)">{{tr("撤销","Revoke")}}</button>
        </article>
      </section>
      <form class="card" @submit.prevent="review">
        <h2>{{tr("签发接入凭据","Issue a credential")}}</h2>
        <fieldset :disabled="busy||!!plan||canCopy">
          <div class="grid">
            <label>{{tr("授权名称","Grant name")}}
              <input v-model.trim="name" data-testid="grant-name" maxlength="64" required />
            </label>
            <label>{{tr("身份类型","Identity type")}}
              <select v-model="mode" data-testid="grant-mode">
                <option v-for="entry in modes" :key="entry" :value="entry">{{label(entry)}}</option>
              </select>
            </label>
            <label>{{tr("成员","Member")}}
              <select v-model="subject" data-testid="grant-member" required>
                <option disabled value="">{{tr("选择成员","Select member")}}</option>
                <option v-for="person in members" :key="person.userId" :value="person.userId">
                  {{person.displayName}} ({{person.username}}) #{{person.userId}}
                </option>
              </select>
            </label>
            <label>{{tr("并发上限（1–64 个）","Concurrent calls (1–64)")}}
              <input v-model.number="parallel" data-testid="grant-concurrency" type="number" min="1" max="64" required />
            </label>
            <label>{{tr("有效期（1–90 天）","Validity (1–90 days)")}}
              <input v-model.number="days" type="number" min="1" max="90" required />
            </label>
            <label v-if="mayCopy">{{tr("只读复制来源","Read-only copy source")}}
              <select v-model="source" data-testid="grant-source">
                <option value="">{{tr("仅本项目","This project only")}}</option>
                <option v-for="p in projects.filter(item=>item.id!==projectId)" :key="p.id" :value="p.id">{{p.name}} #{{p.id}}</option>
              </select>
            </label>
          </div>
          <p>{{tr("按动作选择工具。并发上限分别适用于此授权、项目、动作和代理。","Select tools by action. Concurrency applies per grant, project, action and agent.")}}</p>
          <section v-for="[action,tools] in sections" :key="action" class="tools">
            <strong>{{label(action)}}</strong>
            <div class="grid">
              <label v-for="tool in tools" :key="tool" class="check">
                <input v-model="selected" :data-testid="'grant-'+tool" type="checkbox" :value="tool" /> {{label(tool)}}
                <small v-if="tool==='prepare-run'">{{tr("含放弃准备","Includes discard")}}</small>
              </label>
            </div>
          </section>
          <button class="primary" type="button" data-testid="grant-review" :disabled="!valid" @click="review">{{tr("核对授权","Review grant")}}</button>
        </fieldset>
      </form>
      <section class="card">
        <h2>{{tr("操作审计","Audit log")}}</h2>
        <p>{{tr("显示最近 200 条记录。结果未知时请先核对原调用，避免重复执行。","Latest 200 events. Check the original call before retrying an unknown outcome.")}}</p>
        <div v-if="view.events.length" class="scroll" tabindex="0">
          <table>
            <thead><tr>
              <th>{{tr("时间与结果","Time and outcome")}}</th>
              <th>{{tr("授权与成员","Grant and member")}}</th>
              <th>{{tr("工具与对象","Tool and object")}}</th>
              <th>{{tr("调用与任务","Call and job")}}</th>
            </tr></thead>
            <tbody>
              <tr v-for="event in view.events" :key="event.id">
                <td><strong>{{label(event.outcome)}}</strong><br />{{time(event.createdAt)}}</td>
                <td>{{grantName(event.grantId)}} · {{member(event.memberId)}} #{{event.memberId}}<br />
                  {{tr("委托方","Delegator")}} {{member(event.delegatorId)}} #{{event.delegatorId}}<br />
                  {{tr("操作人","Actor")}} {{member(event.actorId)}} #{{event.actorId}}
                </td>
                <td><strong>{{label(event.tool)}}</strong><br />{{event.objectId}}</td>
                <td>{{event.callId||"—"}}<p v-if="event.jobId">{{tr("任务","Job")}} #{{event.jobId}}</p></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else>{{tr("暂无操作记录。","No events yet.")}}</p>
      </section>
    </template>
  </section>
</template>
<style scoped>
.automation{display:grid;gap:16px;min-width:0;overflow-wrap:anywhere}
h1,h2,p{margin:0} h1{font-size:20px} h2{font-size:16px} small,.card>p{color:var(--text-muted);font-size:13px}
.row,.buttons{display:flex;align-items:center;flex-wrap:wrap;gap:10px}.row{justify-content:space-between}
.row>div:first-child{flex:1 1 320px;min-width:0}
.card,aside{background:var(--bg,#fff);padding:16px;border:1px solid var(--border,#dce1e9);border-radius:10px;min-width:0;box-sizing:border-box}
.card,fieldset{display:grid;gap:12px}
article,.tools{padding-top:12px;border-top:1px solid var(--border,#dce1e9)}
fieldset{padding:0;border:0;margin:0;min-width:0}
label{display:grid;gap:5px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:10px 16px}
.check{display:flex;align-items:center;gap:6px}
.tools .grid{margin-top:8px}
button,input:not([type=checkbox]),select{background:var(--bg,#fff);color:inherit;min-width:0;max-width:100%;padding:7px 10px;border-radius:6px;border:1px solid var(--border-strong,#b9c5d8);font:inherit}
button{justify-self:start;cursor:pointer}button:disabled{opacity:.55;cursor:default}
.primary{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
.confirm{position:fixed;z-index:100;inset:50% auto auto 50%;transform:translate(-50%,-50%);width:min(520px,92vw);max-height:90vh;overflow:auto;box-shadow:0 0 0 100vmax #12203855}
.confirm p{margin:12px 0}.confirm .buttons{justify-content:end}
[role=alert]{color:#b02d33}
.scroll{overflow:auto;min-width:0}
table{table-layout:fixed;width:100%;min-width:760px;border-collapse:collapse}
th,td{padding:10px;text-align:left;vertical-align:top;border-bottom:1px solid var(--border,#dce1e9)}
</style>

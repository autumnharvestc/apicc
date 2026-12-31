<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, toRaw, watch } from "vue";
import type { CollaborationStore } from "../stores/collaboration.js";
import RevisionAssociations from "./RevisionAssociations.vue";
import { localEventTime } from "../execution/recordMessages.js";
import { useI18n } from "vue-i18n";
import { Modal as AModal, Button as AButton } from "ant-design-vue";
import { useWorkbenchPosition } from "../stores/workbenchPosition.js";
import type { ContractProject } from "@apitern/core/schema";
import type { ApiccApi } from "../../../shared/types.js";
import type { PendingRestore, RevisionEntry, RevisionInput } from "../../../shared/revisions.js";
import { revisionChanges, revisionItems, revisionDraft, type RevisionChange } from "../../../shared/revisionChanges.js";

const props=defineProps<{
  api: Pick<ApiccApi,"projectRevision"|"debugHistoryList"|"debugHistoryGet">;
  collaboration: Pick<CollaborationStore,"readRelated">;
  scope:RevisionInput["scope"];
  initial:{library?:true;version?:string;digest?:string;sourceRef?:string;apiIds?:string[];key?:string;hash?:string};
  writable:boolean;
  dirty:boolean;
  openApiDraft?: (id:string, baseline:ContractProject, candidate:ContractProject)=>Promise<void>;
  applyReceipt?:(scope:RevisionInput["scope"],result:import("../../../shared/revisions.js").RevisionResult)=>Promise<void>;
}>();
const emit=defineEmits<{scope:[library:boolean];close:[];denied:[];restored:[];sync:[id:string]}>();
const {locale}=useI18n();
const label=(zh:string,en:string)=>locale.value.startsWith("zh")?zh:en;
const typeName=(name:string)=>({
  project:label("项目","Project"),module:label("模块","Module"),folder:label("文件夹","Folder"),
  api:label("接口","API"),case:label("用例","Case"),model:label("模型","Model"),component:label("组件","Component"),
  environment:label("环境","Environment"),suite:label("套件","Suite"),dataset:label("数据集","Dataset"),
  workflow:label("工作流","Workflow"),stress:label("压测计划","Load plan"),
  observed:label("首次观察","First seen"),external:label("外部变化","External change"),import:label("导入","Import"),
  batch:label("批量写入","Batch"),edit:label("编辑","Edit"),delete:label("删除","Delete"),sync:label("规范同步","Sync"),
  rollback:label("同步回滚","Rollback"),restore:label("版本恢复","Restore"),
  added:label("新增","Added"),removed:label("删除","Removed"),modified:label("修改","Changed"),moved:label("移动","Moved"),renamed:label("改名","Renamed"),
  breaking:label("可能不兼容","Possible break"),review:label("需复核","Review"),compatible:label("描述变更","Descriptive"),
} as Record<string,string>)[name]??name;
const fieldLabel=(path:string)=>path.split(".").map(key=>locale.value.startsWith("zh")?({
  metadata:"基本信息",name:"名称",version:"版本",request:"请求",responses:"响应",parameters:"参数",required:"必填",
  content:"内容",schema:"结构",properties:"属性",modelId:"模型引用",componentId:"组件引用",type:"类型",enum:"枚举",
  description:"说明",documentation:"文档",path:"路径",method:"方法",status:"状态",kind:"类型",body:"正文",
  query:"查询",headers:"请求头",url:"地址",values:"变量",items:"数组项",example:"示例",examples:"示例"
} as Record<string,string>)[key]??key:key).join(" › ");
const entries=shallowRef<RevisionEntry[]>([]);
const selected=ref(""),baseline=ref(""),query=ref(""),source=ref(""),actor=ref(""),since=ref(""),until=ref("");
const objects=shallowRef(new Map<string,ReturnType<typeof revisionItems>>());
const indexed=ref(false);
const pendingNames=computed(()=>!!query.value.trim()&&!indexed.value);
const current=shallowRef<ContractProject>(),before=shallowRef<ContractProject>(),after=shallowRef<ContractProject>();
const atCapacity=ref(false);
const pendingRestore=ref<PendingRestore>();
const busy=ref(false),issue=ref(""),feedback=ref(""),truncated=ref(false);
const subject=ref(props.initial.key??"");
const linked=ref(new Set(props.initial.apiIds??[]));
const inspectKey=ref("");
const scopeMatches=(item:{asset:string;key:string;id:string})=>library&&item.asset!=="stress"?false:subject.value?subject.value===item.key:
  !linked.value.size||item.asset==="api"&&linked.value.has(item.id);
const inspectItem=computed(()=>lookup.value.get(inspectKey.value));
function semanticVersion(item:{key:string}){
  const meta=lookup.value.get(item.key)?.data as {metadata?:{version?:string}}|undefined;
  return meta?.metadata?.version;
}
function clearScope(){
  subject.value="";linked.value=new Set();query.value="";filterText.value="";inspectKey.value="";
}
const mode=ref<"compare"|"pin"|"unpin"|"draft"|"copy"|"restore">("compare");
const name=ref(""),note=ref(""),target=ref("");
const apiFields=ref<{version:string;description:string}>();
const owner=useWorkbenchPosition().value;
let originalEdit = "";
const fields = () => JSON.stringify([name.value,apiFields.value]);
const head=computed(()=>entries.value[0]);
const candidateHead=ref("");
const staleCandidate=computed(()=>(mode.value==="draft" || mode.value==="copy") && candidateHead.value!==head.value?.version);
const active=computed(()=>visible.value.find(row=>row.version===selected.value));
const scope=JSON.parse(JSON.stringify(props.scope)) as RevisionInput["scope"];
const library=scope.kind==="local" && (owner.revisionCandidate?.library ??
  (props.initial.library || scope.library===true || subject.value.startsWith('["stress",')));
if(scope.kind==="local"){
  if(library)scope.library=true;
  else delete scope.library;
}
const dates=(s:string)=>localEventTime(s,locale.value);
const actorName=(row:RevisionEntry)=>row.actor==="本机"?label("本机","This device"):row.actor||label("未知","Unknown");
const cache=new Map<string,ContractProject>();
const sourceGroups=ref(new Map<string,string>());
let closed=false;
watch(fields, value => {
  if (closed || !head.value || (mode.value!=="draft" && mode.value!=="copy")) return;
  owner.revisionCandidate = value === originalEdit && !staleCandidate.value ? null : {
    version:selected.value, head:candidateHead.value, mode:mode.value, library:!!library, target:target.value,
    name:name.value, apiFields:apiFields.value && {...apiFields.value},
  };
},{flush:"sync"});
onBeforeUnmount(()=>{closed=true;cache.clear()});
function message(error:unknown){
  const text=String(error);
  if(text.endsWith("execution-requires-https"))return label("在线修订需要受信 HTTPS 连接。请在管理连接中切换服务器地址并重新登录。","Online revisions require trusted HTTPS. Switch the server address in Manage connections and sign in again.");
  if(/project_scope_conflict|online-project-scope-mismatch/.test(text))return label("项目分组已变化。请重新进入项目并核对版本。","Project group changed. Reopen the project and review revisions again.");
  if(/version_conflict|revision-conflict|checkpoint.conflict/.test(text))return label("项目已变化，请刷新后重新比较。","Project changed. Refresh and compare again.");
  if(/revision-parent|identity-conflict/.test(text))return label("目标位置或依赖已不存在，请先恢复其上级或选择整个项目。","Restore the missing parent first, or choose the full project.");
  if(/revision-dependency:/.test(text))return label("缺少依赖，请先恢复对应资产","Restore the missing dependency first")+" · "+typeName(text.split(":").at(-1)??"");
  if(/revision-name/.test(text))return label("名称已存在。","Name already in use.");
  if(/capacity/.test(text))return label("保留空间不足，请解除不再需要的检查点。","Storage limit reached. Release unused checkpoints.");
  if(/forbidden|403/.test(text))return label("没有此项权限。","Permission denied.");
  if(/unavailable|404|410/.test(text))return label("修订未留存或已清理。","Revision unavailable or removed.");
  return label("未能核对版本或依赖。请先刷新，核对结果后再操作。","Could not verify changes. Refresh and check the result before retrying.");
}
async function request(input:RevisionInput){
  if (closed) throw Error("revision-unavailable");
  try {
    return await props.api.projectRevision(input);
  } catch(error) {
    if(!closed && scope.kind==="online" && /forbidden|403|online-project-(?:access-lost|gone)|online-session-changed|unauthorized|401/i.test(String(error))){
      closed=true;
      cache.clear();sourceGroups.value.clear();objects.value=new Map();entries.value=[];
      before.value=after.value=current.value=undefined;
      cancel();
      emit("denied");
    }
    throw error;
  }
}
async function snapshot(version:string){
  const cached=cache.get(version);
  if(cached)return cached;
  const {project,sourceGroupId}=await request({scope,operation:"read",version});
  if(!project || closed)throw Error("revision-unavailable");
  if(sourceGroupId)sourceGroups.value.set(version,sourceGroupId);
  cache.set(version,project);
  if(cache.size>6)cache.delete(cache.keys().next().value!);
  return project;
}
function abandon(){
  if(owner.revisionCandidate && !window.confirm(label("放弃尚未保存的恢复候选？","Discard this unsaved recovery candidate?")))return;
  owner.revisionCandidate=null;
  cancel();
}
function cancel(){
  mode.value="compare";
  candidateHead.value="";
  apiFields.value=undefined;
  name.value="";note.value="";target.value="";issue.value="";
}
async function run(task:()=>Promise<void>){
  if(busy.value)return;
  busy.value=true;issue.value="";feedback.value="";
  try{await task()}catch(e){issue.value=message(e)}finally{busy.value=false}
}
async function compare(version:string,other?:string){
  cancel();inspectKey.value="";filterText.value="";
  before.value=after.value=undefined;
  selected.value=version;
  const index=entries.value.findIndex(entry=>entry.version===version);
  if(index<0)throw Error("revision-unavailable");
  baseline.value=other??entries.value[index+1]?.version??"";
  after.value=await snapshot(version);
  if(baseline.value)before.value=await snapshot(baseline.value);
}
async function load(focus?:string){
  cancel();cache.clear();sourceGroups.value.clear();objects.value=new Map();indexed.value=false;truncated.value=false;before.value=after.value=current.value=undefined;
  const result=await request({scope,operation:"list"});
  pendingRestore.value=result.pendingRestore;
  atCapacity.value=!!result.capacity;
  entries.value=result.entries??[];
  if(!head.value)return;
  current.value=await snapshot(head.value.version);
  const {version,sourceRef,digest,hash}=props.initial;
  const item=focus?entries.value.find(e=>e.version===focus):
    entries.value.find(e=>(!version||e.version===version)&&(!sourceRef||e.sourceRef===sourceRef)&&(!digest||e.manifestHash===digest)&&(!hash||e.manifestHash===hash));
  if(!item)throw Error("revision-unavailable");
  await compare(item.version,linked.value.size?"":undefined);
  if(subject.value)await searchObjects();
}
async function loadCandidate(recompare=false){
  const saved=owner.revisionCandidate;
  await load(saved?.version);
  if (!saved || closed || !props.writable || !head.value) return;
  if (saved.library!==!!library || saved.version!==selected.value || !items.value.some(x=>x.key===saved.target)) throw Error("revision-conflict");
  const reviewed=recompare?head.value.version:saved.head;
  edit(saved.mode,saved.target,reviewed);
  name.value=saved.name;
  apiFields.value=saved.apiFields && {...saved.apiFields};
  owner.revisionCandidate={...saved,head:reviewed};
  if(staleCandidate.value)issue.value=message("revision-conflict");
  else if(recompare)feedback.value=label("已按最新修订重新比较，请核对差异后再操作。","Compared against the latest revision. Review changes before proceeding.");
}
async function discardUnavailable(){
  if (busy.value || !owner.revisionCandidate) return;
  abandon();
  if (!owner.revisionCandidate) await run(()=>load(head.value?.version));
}
onMounted(()=>run(()=>loadCandidate()));
const visible=computed(()=>entries.value.filter(row=>{
  if(source.value&&source.value!==row.source || actor.value&&actorName(row)!==actor.value)return false;
  const date=new Date(row.createdAt);
  if(since.value&&date<new Date(since.value+"T00:00:00") || until.value&&date>new Date(until.value+"T23:59:59.999"))return false;
  const text=query.value.trim().toLocaleLowerCase();
  const matches=objects.value.get(row.version);
  if(subject.value && !matches?.some(x=>x.key===subject.value))return false;
  return !text||[row.version,row.checkpoint,row.note,actorName(row),typeName(row.source),row.sourceRef,
    ...(matches??[]).flatMap(x=>[x.id,x.name,x.location])].some(s=>s?.toLocaleLowerCase().includes(text));
}));
async function searchObjects(){
  const map=new Map<string,ReturnType<typeof revisionItems>>();
  truncated.value=false;
  let newer:ContractProject|undefined;
  for(const row of entries.value){
    if(closed)return;
    try{
      const older=await snapshot(row.version);
      const list=revisionItems(older);
      const changes= newer?revisionChanges(older,newer):[];
      if(newer){
        const version=entries.value[entries.value.indexOf(row)-1]!.version;
        map.set(version, [...list,...revisionItems(newer)].filter(x=>changes.some(c=>c.key===x.key)).map(x=>({...x,data:null})));
      }
      map.set(row.version,list.map(x=>({...x,data:null})));
      newer=older;
    }catch{truncated.value=true;newer=undefined}
  }
  if(closed)return;
  objects.value=map;
  indexed.value=true;
  if(!visible.value.some(x=>x.version===selected.value)&&visible.value[0])await compare(visible.value[0].version);
}
const candidate=computed<{project?:ContractProject;error?:string}>(()=>{
  if(!current.value||!after.value)return {};
  if(mode.value==="restore")return {project:after.value};
  if(mode.value!=="copy"&&mode.value!=="draft")return {};
  if(!name.value.trim())return {error:label("请填写名称","Enter a name")};
  try{return {project:revisionDraft(current.value,after.value,target.value,name.value,mode.value==="copy",apiFields.value,library)}}
  catch(error){return {error:message(error)}}
});
const preview=computed(()=>candidate.value.project);
const restoring=computed(()=>["restore","draft","copy"].includes(mode.value));
const from=computed(()=>restoring.value?current.value:before.value);
const to=computed(()=>restoring.value?preview.value:after.value);
const items=computed(()=>to.value?revisionItems(to.value):[]);
const lookup=computed(()=>new Map([...(from.value?revisionItems(from.value):[]),...items.value].map(item=>[item.key,item])));
const changes=computed(()=>from.value&&to.value?revisionChanges(from.value,to.value,{showDescriptions:true}):[]);
const shown=computed(()=>changes.value.filter(row=>restoring.value || scopeMatches(row)));
function edit(kind:"pin"|"unpin"|"draft"|"copy"|"restore",key="",reviewed=head.value?.version??""){
  cancel();feedback.value="";target.value=key;filterText.value="";inspectKey.value="";
  const original=lookup.value.get(key);
  name.value=kind==="unpin"?active.value?.checkpoint??"":original?original.name+(kind==="copy"?label(" 副本"," copy"):""):"";
  if(original?.asset==="api"){
    const {version,description}=(original.data as {metadata:{version:string;description:string}}).metadata;
    apiFields.value={version,description};
  }
  originalEdit=fields();
  candidateHead.value=reviewed;
  mode.value=kind;
}
const transferable = computed(() => mode.value === "draft" && !!apiFields.value && props.openApiDraft && current.value &&
  revisionItems(current.value).some(item => item.key === target.value && item.asset === "api"));
async function openInEditor() {
  if (staleCandidate.value || !transferable.value || !props.writable || props.dirty || !props.openApiDraft || !current.value || !preview.value || issue.value) return;
  const id = items.value.find(item=>item.key===target.value)?.id;
  if (!id) return;
  await props.openApiDraft(id,current.value,preview.value);
  if (closed) return;
  owner.revisionCandidate=null;
  emit("close");
}
async function confirm(){
  const entry=active.value;
  if(staleCandidate.value||!entry||!props.writable||!head.value||issue.value||atCapacity.value&&mode.value!=="unpin")return;
  const version=entry.version;
  if(mode.value==="pin"||mode.value==="unpin"){
    const pin=mode.value==="pin";
    await request(pin?{scope,operation:"pin",name:name.value,note:note.value,version}:{scope,operation:"unpin",name:name.value,version});
    await load(version);
    feedback.value=pin?label("已创建检查点","Checkpoint created"):label("已解除保护","Checkpoint released");
    return;
  }
  if(!restoring.value||pendingRestore.value||!preview.value||props.dirty||!changes.value.length)return;
  const saved=await request({scope,operation:"restore",version,expectedVersion:head.value.version,
    ...(library&&mode.value==="copy"?{planCopySource:JSON.parse(target.value)[1]}:{}),
    ...(mode.value==="restore"?{}:{draft:structuredClone(toRaw(preview.value))})});
  if(!saved.project)throw Error("revision-unavailable");
  owner.revisionCandidate=null;
  pendingRestore.value=saved.pendingRestore;
  if(closed)return;
  try {
    await props.applyReceipt?.(scope,saved);
  } catch {
    cancel();
    issue.value=label("修订已写入，未能刷新编辑区。请重开项目核对后再操作。","Revision saved. Reopen the project to refresh the editor before continuing.");
    return;
  }
  emit("restored");
  if(saved.pendingRestore){cancel();return;}
  await load(saved.version??"");
  feedback.value=label("已写入新修订，恢复前的版本已保护","New revision created. Previous revision protected.");
}
async function retryHistory() {
  if (!pendingRestore.value || !props.writable || scope.kind !== "local") return;
  const response = await props.api.projectRevision({ scope, operation:"recordRestore", manifestHash:pendingRestore.value.manifestHash });
  if (!response.version) throw Error("revision-unavailable");
  pendingRestore.value=undefined;
  feedback.value=label("已核实磁盘内容并补记恢复历史，未再次改写定义。","Verified the files and recorded the recovery without rewriting the definition.");
  await load(response.version);
}
const heading=computed(()=>({
  compare:library?label("本地计划库历史","Local plan history"):label("版本历史","Version history"), pin:label("创建检查点","Create checkpoint"),unpin:label("解除检查点保护","Release checkpoint"),
  restore:label("恢复整个项目","Restore project"),draft:label("恢复草稿","Restore draft"),copy:label("另存副本","Save a copy"),
})[mode.value]);
const filterText=ref("");
const rows=computed(()=>shown.value.filter(row=>!filterText.value||[row.previous,row.name,row.location,row.id].some(x=>x?.toLowerCase().includes(filterText.value.toLowerCase()))));
function focusObject(id:string){
  inspectKey.value="";filterText.value="";subject.value=id;
  void run(searchObjects);
}
function exit(){if(inspectKey.value){inspectKey.value="";return;}if(busy.value && mode.value!=="compare")return;if(mode.value!=="compare")abandon();else emit("close")}
</script>
<template>
  <a-modal open :width="1080" :z-index="1500" :footer="null" :title="heading" :mask-closable="false" :keyboard="!busy||mode==='compare'" :closable="!busy||mode==='compare'" @cancel="exit">
    <section v-if="owner.revisionCandidate && mode==='compare'" data-testid="revision-recovery-blocked" :aria-busy="busy">
      <p role="alert" class="warning">{{ busy ? label("正在核对恢复候选…","Checking recovery candidate…") :
        (issue || label("当前无法继续编辑恢复候选。","The recovery candidate is unavailable.")) }}</p>
      <div class="toolbar">
        <a-button :disabled="busy" @click="run(()=>loadCandidate())">{{label("重试","Retry")}}</a-button>
        <a-button @click="emit('close')">{{label("保留并关闭","Keep and close")}}</a-button>
        <a-button danger data-testid="revision-abandon-unavailable" :disabled="busy" @click="discardUnavailable">{{label("放弃候选","Discard candidate")}}</a-button>
      </div>
    </section>
    <section v-else class="versions" data-testid="project-revisions" :aria-busy="busy">
      <aside>
        <fieldset :disabled="busy||mode!=='compare'" style="padding:0;border:none;min-width:0;margin:0">
        <div v-if="scope.kind==='local'" class="filters">
          <a-button size="small" data-testid="project-revisions-scope" :type="!library?'primary':'default'" :aria-pressed="!library"
            @click="library && emit('scope',false)">{{label("当前项目","Project")}}</a-button>
          <a-button size="small" data-testid="plan-revisions-entry" :type="library?'primary':'default'" :aria-pressed="!!library"
            @click="!library && emit('scope',true)">{{label("本地计划库","Plan library")}}</a-button>
        </div>
        <form class="filters" @submit.prevent="run(searchObjects)">
          <input v-model="query" type="search" :placeholder="label('对象名称、标识或检查点','Object, ID or checkpoint')" :aria-label="label('搜索历史','Search history')">
          <a-button html-type="submit" :disabled="busy">{{label("查找","Search")}}</a-button>
        </form>
        <div class="filters">
          <select v-model="actor" :aria-label="label('操作者','Actor')">
            <option value="">{{label("全部操作者","All authors")}}</option>
            <option v-for="item in [...new Set(entries.map(actorName))]" :key="item">{{ item }}</option>
          </select>
          <select v-model="source" :aria-label="label('来源','Source')">
            <option value="">{{label("全部来源","All sources")}}</option>
            <option v-for="item in [...new Set(entries.map(x=>x.source))]" :key="item" :value="item">{{typeName(item)}}</option>
          </select>
        </div>
        <div class="filters">
          <input v-model="since" type="date" :aria-label="label('从','From')">
          <input v-model="until" type="date" :aria-label="label('至','Until')">
        </div>
        <button v-if="subject||linked.size" class="link" @click="clearScope">{{label("显示全部对象","All objects")}} ×</button>
        </fieldset>
        <div class="revisions">
          <button v-for="entry of visible" :key="entry.version" class="entry" data-testid="revision-row" :class="{chosen:selected===entry.version}" :disabled="busy||mode!=='compare'" @click="run(()=>compare(entry.version))">
            <span><strong>#{{entry.version}} · {{typeName(entry.source)}}</strong> {{actorName(entry)}}</span>
            <small><time :datetime="entry.createdAt" :title="entry.createdAt">{{dates(entry.createdAt)}}</time></small>
            <b v-if="entry.checkpoint">◆ {{entry.checkpoint}}</b>
          </button>
          <p v-if="pendingNames" role="status" data-testid="revision-search-pending">{{busy
            ?label("正在查找对象…","Searching objects…")
            :label("按回车或点击查找，搜索历史对象名称","Press Enter or Search to include object names")}}</p>
          <p v-else-if="!visible.length&&!busy&&!truncated&&!issue">{{label("没有匹配的修订","No matching revisions")}}</p>
        </div>
        <small v-if="head">{{label("保留上限","Limits")}} · {{head.retentionDays}} {{label("天","days")}} / 100 {{label("条","revisions")}} / 256 MiB</small>
      </aside>
      <main>
        <div class="toolbar">
          <strong v-if="active">#{{active.version}} · {{typeName(active.source)}}</strong>
          <span class="spacer"></span>
          <template v-if="active && mode==='compare'">
            <a-button :disabled="busy||!writable||(atCapacity&&!active.checkpoint)" @click="edit(active.checkpoint?'unpin':'pin')">{{active.checkpoint?label("解除保护","Release"):label("创建检查点","Checkpoint")}}</a-button>
            <a-button v-if="!library" :disabled="busy||!writable||dirty||!!pendingRestore||atCapacity||head===active||!after" @click="edit('restore')">{{label("恢复项目","Restore project")}}</a-button>
          </template>
          <a-button v-if="mode==='compare'" :disabled="busy" @click="run(()=>load())">{{label("刷新","Refresh")}}</a-button>
        </div>
        <section v-if="pendingRestore" class="review" role="alert" data-testid="revision-partial">
          <strong>{{label("定义已落盘，原修订已保护，新修订尚未核实。","Definition saved and previous revision protected. New history entry unverified.")}}</strong>
          <span>{{label("恢复来源","Restored from")}} #{{pendingRestore.source}} · {{label("已保护","Protected")}} #{{pendingRestore.previous}}</span>
          <small>{{label("定义摘要","Definition digest")}} · {{pendingRestore.manifestHash}}</small>
          <a-button v-if="writable" :disabled="busy" data-testid="revision-retry-history" @click="run(retryHistory)">{{label("仅核验并补记历史","Verify and record history only")}}</a-button>
        </section>
        <p v-if="atCapacity" class="warning" role="alert">{{label("空间不足，当前修改尚未归档。请解除不需要的检查点。","Storage full. Current changes are not in history. Release unused checkpoints.")}}</p>
        <div v-if="issue || truncated" role="alert" class="warning">{{issue||label("部分版本不可用，筛选结果不完整。","Some revisions were unavailable.")}}</div>
        <div v-if="feedback||busy" role="status">{{busy?label("正在核对…","Checking…"):feedback}}</div>
        <p v-if="!busy&&!active&&visible.length&&!issue">{{label("请从左侧选择修订","Select a revision")}}</p>
        <template v-if="active">
          <p v-if="scope.kind==='online' && sourceGroups.has(active.version) && sourceGroups.get(active.version)!==scope.context.scope.groupId" data-testid="revision-source-group">
            {{label("修订来源分组","Revision group")}} #{{sourceGroups.get(active.version)}} · {{label("当前项目分组","Current project group")}} #{{scope.context.scope.groupId}}
          </p>
          <p v-if="active.checkpoint"><b>◆ {{active.checkpoint}}</b> {{active.note}}</p>
          <button v-if="active.sourceRef&&['sync','rollback'].includes(active.source)" class="link" @click="emit('sync',active.sourceRef)">{{label("同步记录","Sync record")}} ↗</button>
          <div v-if="mode==='compare'&&after" class="toolbar">
            <label>{{label("比较","Compare")}}
              <select :value="baseline" :disabled="busy" @change="run(()=>compare(selected,($event.target as HTMLSelectElement).value))">
                <option value="">{{label("当前快照","Snapshot")}}</option>
                <option v-for="e in entries.filter(x=>x.version!==selected)" :key="e.version" :value="e.version">#{{ e.version }} · {{typeName(e.source)}}</option>
              </select>
            </label>
            <span>→ #{{selected}}</span>
            <input v-model="filterText" type="search" :placeholder="label('筛选对象','Filter objects')" :aria-label="label('筛选对象','Filter objects')">
          </div>
          <form v-if="mode!=='compare'" class="review" @submit.prevent="!staleCandidate&&!issue&&run(confirm)">
            <label v-if="mode!=='restore'&&mode!=='unpin'">{{label("名称","Name")}} <input :disabled="busy" v-model="name" required maxlength="100" data-testid="revision-name"></label>
            <label v-if="mode==='pin'">{{label("说明","Note")}} <input v-model="note" maxlength="500"></label>
            <span v-if="mode==='unpin'">{{label("解除后此修订将参与到期清理。","This revision will be eligible for retention cleanup.")}}</span>
            <template v-if="apiFields">
              <label>{{label("接口版本","API version")}} <input :disabled="busy" v-model="apiFields.version" data-testid="revision-api-version"></label>
              <label>{{label("接口说明","Description")}} <textarea :disabled="busy" v-model="apiFields.description" rows="2" data-testid="revision-api-description"></textarea></label>
            </template>
            <p v-if="restoring && candidate.error" role="alert">{{candidate.error}}</p>
            <p v-else-if="staleCandidate" role="alert">{{label("候选原基线","Original baseline")}} #{{candidateHead}} · {{label("当前修订","Current revision")}} #{{head?.version}}</p>
            <p v-else-if="restoring">{{label("将基于","Based on")}} #{{head?.version}} · {{changes.length}} {{label("项变化，写入前自动保护当前修订","changes. Current revision will be protected.")}}</p>
            <div class="toolbar">
              <a-button data-testid="revision-abandon" :disabled="busy" @click="abandon">{{label("取消","Cancel")}}</a-button>
              <a-button v-if="owner.revisionCandidate" data-testid="revision-keep" :disabled="busy" @click="emit('close')">
                {{label("保留候选并关闭","Keep candidate and close")}}
              </a-button>
              <a-button v-if="staleCandidate && owner.revisionCandidate" data-testid="revision-recompare" :disabled="busy||!writable" @click="run(()=>loadCandidate(true))">
                {{label("按最新修订重新比较","Compare against latest revision")}}
              </a-button>
              <a-button v-if="transferable" data-testid="revision-to-editor" :disabled="busy||dirty||!writable||staleCandidate||!!issue||!changes.length" @click="run(openInEditor)">
                {{label("带回接口编辑器（不保存）","Open in API editor without saving")}}
              </a-button>
              <a-button type="primary" html-type="submit" data-testid="revision-confirm" :disabled="busy||!writable||staleCandidate||!!issue||(restoring&&(dirty||!preview||!changes.length))">{{restoring?label("保存为新修订","Save as new revision"):label("确认","Confirm")}}</a-button>
            </div>
          </form>
          <small v-if="!writable">{{label("只读","Read only")}}</small>
          <small v-else-if="dirty">{{label("请先处理未保存的修改，再恢复版本。","Resolve unsaved changes to restore.")}}</small>
          <section v-if="inspectItem" class="review" data-testid="affected-detail">
            <div class="toolbar">
              <strong>{{typeName(inspectItem.asset)}} · {{inspectItem.name}}</strong>
              <span class="spacer"></span>
              <button class="link" @click="inspectKey=''">{{label("收起","Close")}}</button>
            </div>
            <small>{{inspectItem.location}}</small>
            <p>{{ items.some(x=>x.key===inspectKey) ? label("在所选修订中","In the selected revision") : label("所选修订已移除","Removed from this revision") }}</p>
            <span v-if="changes.some(x=>x.key===inspectKey)">{{typeName(changes.find(x=>x.key===inspectKey)!.change)}}</span>
          </section>
          <div v-if="to && (mode==='compare'||restoring)" class="detail">
            <div v-if="from" class="summary">
              <b>{{rows.length}} {{label("项变化","changes")}}</b>
              <span v-for="kind in ['added','modified','moved','renamed','removed']" :key="kind">{{typeName(kind)}} {{rows.filter(x=>x.change===kind).length}}</span>
            </div>
            <p v-else>{{label("修订快照","Snapshot")}} · #{{selected}}</p>
            <p v-if="from?!rows.length:!items.some(scopeMatches)">{{label("没有匹配的对象变化","No matching changes")}}</p>
            <article v-for="row of from?rows:items.filter(x=>scopeMatches(x)&&(!filterText||x.name.includes(filterText)))" :key="row.key" data-testid="revision-change">
              <div class="toolbar">
                <small>{{typeName(row.asset)}}</small><strong>{{row.name}}</strong>
                <span v-if="'change' in row" class="kind">{{typeName(row.change)}}</span>
                <span class="spacer"></span>
                <template v-if="mode==='compare'">
                  <button class="link" @click="focusObject(row.key)">{{label("历史","History")}}</button>
                  <template v-if="writable&&!dirty&&!atCapacity&&!pendingRestore&&items.some(x=>x.key===row.key)&&!(scope.kind==='local'&&!library&&row.asset==='stress')">
                    <button class="link" @click="edit('draft',row.key)">{{label("恢复为草稿","Restore draft")}}</button>
                    <button v-if="!['module','folder','project'].includes(row.asset)" class="link" @click="edit('copy',row.key)">{{label("另存副本","Copy")}}</button>
                  </template>
                  <button v-if="'change' in row&&row.change==='removed'&&baseline" class="link" @click="run(()=>compare(baseline,''))">{{label("查看删除前","Before removal")}}</button>
                </template>
              </div>
              <small v-if="row.location">{{row.location}}</small>
              <template v-if="row.asset==='api'&&mode==='compare'">
                <div class="toolbar">
                  <small>{{label("接口版本","API version")}} · {{ semanticVersion(row)||"—" }}</small>
                  <RevisionAssociations v-if="items.some(x=>x.key===row.key)" :key="selected+'-'+row.id"
                    :api="api" :scope="scope" :entry="active" :api-id="row.id" :collaboration="collaboration"/>
                </div>
              </template>
              <template v-if="'change' in row">
                <div v-if="row.previous&&row.previous!==row.name">{{row.previous}} → {{row.name}}</div>
                <div v-for="field of row.fields" :key="field.path" class="change">
                  <span :title="field.path">{{fieldLabel(field.path)}}</span><span v-if="!field.description && field.before!==field.after">{{field.before}} → {{field.after}}</span>
                  <span :class="{warning:field.risk==='breaking'}">{{typeName(field.risk)}}</span>
                  <div class="description-change" v-if="field.description" data-testid="revision-description">
                    <b>{{label("变更前","Before")}}</b><del>{{field.before || label("空白","Empty")}}</del>
                    <b>{{label("变更后","After")}}</b><ins>{{field.after || label("空白","Empty")}}</ins>
                    <small v-if="field.description.omitted">{{label("仅显示首处差异附近的文字","Showing text around the first difference")}}</small>
                    <small v-if="field.description.masked">{{label("已遮罩疑似凭据","Possible credentials masked")}}</small>
                  </div>
                </div>
                <details v-if="row.affected.length"><summary>{{label("影响范围","Affected")}} · {{row.affected.length}}</summary>
                  <button v-for="key of row.affected" :key="key" class="link" :disabled="mode!=='compare'" @click="inspectKey=key">{{typeName(lookup.get(key)?.asset??'')}} · {{lookup.get(key)?.name}}</button>
                </details>
              </template>
            </article>
          </div>
        </template>
      </main>
    </section>
  </a-modal>
</template>

<style scoped>
summary{cursor:pointer;color:var(--text-secondary);margin-top:6px}
details .link{margin:6px 12px 0 0;text-align:left}
textarea{width:100%;resize:vertical;border:1px solid var(--border);background:var(--panel);color:inherit;border-radius:6px}
.versions{display:grid;grid-template-columns:clamp(240px,29%,305px) minmax(0,1fr);height:min(640px,68vh);gap:20px;padding-top:12px;color:var(--text);font-size:13px;overflow-wrap:anywhere}
aside,main{display:flex;flex-direction:column;gap:10px;min-width:0;min-height:0}
aside{border-right:1px solid var(--border);padding-right:16px}
.filters,.toolbar,.change,.summary{display:flex;align-items:center;gap:8px}
.filters>*:not(button),.spacer,.toolbar>input,.change>span:first-child{flex:1;min-width:0}
.toolbar,.summary{flex-wrap:wrap}
input,select{max-width:100%;min-width:0;color:inherit;background:var(--surface);border:1px solid var(--border);border-radius:6px;padding:5px 7px;height:32px}
.detail,.revisions{overflow:auto;min-height:0;flex:1;scrollbar-gutter:stable}
.entry{display:grid;text-align:left;border:0;border-left:3px solid transparent;background:none;color:inherit;padding:9px 10px;border-radius:6px;width:100%;gap:3px}
.entry span,.change{display:flex;justify-content:space-between}
.entry.chosen,.entry:hover,.summary,.review{background:color-mix(in srgb,var(--accent) 7%,transparent)}
.entry.chosen{border-color:var(--accent)}
small,.change,.summary{font-size:12px;color:var(--text-secondary,var(--muted))}
.link,.kind,.entry b{color:var(--accent)}
.link{border:0;background:none;padding:2px 3px;font:inherit}
button{cursor:pointer}button:disabled{cursor:default;opacity:.65}
.warning{color:var(--danger,#b34322)}
.summary,.review{padding:10px;border-radius:6px}.review{display:grid;gap:8px}
article{padding:12px 4px;border-bottom:1px solid var(--border)}
.change{margin-top:6px;flex-wrap:wrap}
.description-change{display:grid;grid-template-columns:auto minmax(0,1fr);gap:6px 12px;flex:0 0 100%;min-width:0;padding-block:6px;line-height:1.6}
.description-change :is(del,ins){white-space:pre-wrap;text-decoration:none;color:var(--text);overflow-wrap:anywhere}
.description-change small{grid-column:1/-1}
p{margin:0}
@media(max-width:720px){.versions{display:flex;flex-direction:column;overflow:auto}aside{min-height:215px;border-right:0}main{min-height:370px}}
</style>

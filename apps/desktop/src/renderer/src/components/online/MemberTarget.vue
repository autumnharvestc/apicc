<script setup lang="ts">
import {computed,ref,shallowRef,watch,onBeforeUnmount} from "vue";
import {Modal as AModal,Button as AButton} from "ant-design-vue";
import {useI18n} from "vue-i18n";
import type { CollaborationPublication } from "@apitern/execution/client/collaboration";
import type { ApiccApi } from "../../../../shared/types.js";
import {matchesMemberTarget,parseMemberTarget} from "../../../../shared/memberTarget.js";
import {OnlineProjectViewSchema,type OnlineExecutionContext} from "../../../../shared/online/execution.js";
import {revisionItems} from "../../../../shared/revisionChanges.js";
import CollaborationArtifact from "./CollaborationArtifact.vue";

const props=defineProps<{
  api:Pick<ApiccApi,"onlineCollaboration"|"onlineExecution"|"projectRevision"|"onMemberTarget">;
  context?:OnlineExecutionContext|null;
  version?:string;
  blocked:boolean;
}>();
const emit=defineEmits<{locate:[id:string]}>();
const {locale,t}=useI18n();
const text=(zh:string,en:string)=>locale.value.startsWith("zh")?zh:en;
const target=shallowRef<ReturnType<typeof parseMemberTarget>>();
const ready=computed(()=>!!target.value&&!!props.context&&!props.blocked&&matchesMemberTarget(target.value,props.context));
const publication=shallowRef<CollaborationPublication>();
const matches=shallowRef<{id:string;name:string;current?:string;location?:string}[]>([]);
const busy=ref(false),issue=ref("");
const editing=ref(false),input=ref(""),invalid=ref(false);
let generation=0;
function clear(){
  generation++;busy.value=false;publication.value=undefined;matches.value=[];issue.value="";
}
function close(){clear();target.value=undefined;editing.value=false;input.value="";invalid.value=false;}
function pasteLink(){close(); editing.value=true;}
function acceptLink(){
  const parsed=parseMemberTarget(input.value.trim());
  if(!parsed){invalid.value=true;return;}
  close();target.value=parsed;
}
defineExpose({pasteLink});
const stop=props.api.onMemberTarget?.(arg=>{
  const parsed=parseMemberTarget(arg);
  if(parsed){close();target.value=parsed;}
});
onBeforeUnmount(()=>{stop?.();clear();});
watch(()=>[ready.value,props.version,props.context?.scope.groupId],clear,{flush:"sync"});
async function open(){
  const link=target.value;
  if(!link||!ready.value||busy.value||!props.context)return;
  const context=JSON.parse(JSON.stringify(props.context)) as OnlineExecutionContext;
  clear();
  const ticket=generation;
  busy.value=true;
  const input={publicationId:link.publicationId};
  try{
    const result=await props.api.onlineCollaboration({operation:"read-publication",context,input});
    if(ticket!==generation)return;
    if(result.stage!=="publication"||result.publication.id!==link.publicationId||result.publication.digest!==link.digest||
       !("artifact" in result.publication)||result.publication.kind==="mock")throw Error("unavailable");
    const copy=result.publication;
    if(link.destination==="copy"){publication.value=copy;return;}
    if(copy.source.kind!=="document")throw Error("unavailable");
    const origin=await props.api.onlineCollaboration({operation:"read-origin",context,input});
    if(ticket!==generation)return;
    if(origin.stage!=="origin"||origin.origin.publicationId!==copy.id||origin.origin.digest!==copy.digest||
       !origin.origin.scope||!["project","apis"].includes(origin.origin.scope.kind))throw Error("unavailable");
    const snapshot=await props.api.projectRevision({operation:"read",scope:{kind:"online",context},version:copy.source.revision});
    if(ticket!==generation)return;
    if(!snapshot.project)throw Error("unavailable");
    const latest=OnlineProjectViewSchema.parse(await props.api.onlineExecution({operation:"assets",context}));
    if(ticket!==generation)return;
    if(!latest.project || latest.assets.workspaceId!==context.scope.workspaceId || latest.assets.groupId!==context.scope.groupId
      || latest.assets.projectId!==context.scope.projectId || latest.assets.contractProjectId!==latest.project.id
      || snapshot.project.id!==latest.project.id)throw Error("unavailable");
    if(latest.assets.version!==props.version){
      issue.value=text("当前项目已有更新，请先刷新再定位。","Refresh this project before locating the latest API.");
      return;
    }
    const saved=revisionItems(snapshot.project).filter(row=>row.asset==="api");
    const ids=origin.origin.scope.kind==="apis"?new Set(origin.origin.scope.contractIds):new Set(saved.map(row=>row.id));
    const now=new Map(revisionItems(latest.project).filter(row=>row.asset==="api").map(row=>[row.id,row]));
    const rows=saved.filter(row=>ids.has(row.id));
    if(!rows.length||rows.length!==ids.size)throw Error("unavailable");
    matches.value=rows.map(({id,name})=>({id,name,current:now.get(id)?.name,location:now.get(id)?.location}));
    publication.value=copy;
  }catch{
    if(ticket===generation)issue.value=text("无法核对副本或项目权限，请在成员页重新查看。","Copy or project access could not be verified. Reopen the member page.");
  }finally{if(ticket===generation)busy.value=false;}
}
function locate(id:string){
  if(!ready.value||!matches.value.some(row=>row.id===id&&row.current))return;
  close();emit("locate",id);
}
</script>
<template>
  <a-modal v-if="editing" open :title="t('memberLink.open')" :footer="null" @cancel="close">
    <form class="member-link-form" @submit.prevent="acceptLink">
      <label for="member-url">{{ t("memberLink.input") }}</label>
      <input id="member-url" v-model="input" autofocus autocomplete="off" :spellcheck="false" placeholder="apitern://member/…"
        :aria-invalid="invalid" @input="invalid=false" />
      <p v-if="invalid" role="alert">{{ t("memberLink.invalid") }}</p>
      <div><a-button @click="close">{{ text("取消","Cancel") }}</a-button>
        <a-button type="primary" html-type="submit" :disabled="!input.trim()">{{ t("memberLink.check") }}</a-button></div>
    </form>
  </a-modal>
  <aside v-if="target&&!publication&&!blocked" data-testid="member-target" class="jump" role="status">
    <span v-if="issue">{{issue}}</span>
    <span v-else-if="!ready">{{text("请使用成员页的账号和服务器打开对应项目","Open the same project with the member account and server")}} · {{target.workspaceId}} / {{target.projectId}}</span>
    <span v-else>{{ text("项目","Project") }} #{{ target.projectId }} · {{ text("发布副本","Publication") }} #{{ target.publicationId }}</span>
    <a-button v-if="ready" type="primary" data-testid="member-open" :loading="busy" @click="open">
      {{target.destination==="copy"?text("查看成员副本","View member copy"):text("定位当前接口","Find current APIs")}}
    </a-button>
    <a-button @click="close">{{text("关闭","Close")}}</a-button>
  </aside>
  <a-modal v-if="target&&publication&&ready" open :footer="null" :width="820" :title="target.destination==='copy'?text('成员副本','Member copy'):text('当前接口','Current APIs')" @cancel="close">
    <section data-testid="member-destination" class="reader">
      <template v-if="target.destination==='copy'&&'artifact' in publication">
        <p>{{text("发布副本","Publication")}} · #{{publication.id}} · {{text("版本","Version")}} {{publication.version}}</p>
        <CollaborationArtifact :artifact="publication.artifact"/>
      </template>
      <template v-else>
        <h3>{{text("当前接口","Current APIs")}}</h3>
        <div v-for="row in matches" :key="row.id" class="match">
          <span>{{row.name}}</span><span>{{row.location}}</span>
          <button v-if="row.current" data-testid="member-locate" class="btn-secondary" @click="locate(row.id)">{{row.current}} ↗</button>
          <span v-else>{{text("已移除","Removed")}}</span>
        </div>
      </template>
    </section>
  </a-modal>
</template>
<style scoped>
.member-link-form{display:grid;gap:10px}
.member-link-form input{padding:8px;min-width:0;border:1px solid var(--border);color:inherit;background:transparent}
.member-link-form div{display:flex;gap:8px;justify-content:flex-end}
.jump{position:fixed;bottom:42px;right:18px;z-index:1050;display:flex;align-items:center;gap:10px;padding:12px;background:var(--panel,#fff);box-shadow:0 3px 14px #16335022;border:1px solid var(--border);border-radius:8px}
.reader{max-height:66vh;overflow:auto;overflow-wrap:anywhere}
.match{display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;padding:10px;border-bottom:1px solid var(--border);align-items:center}
</style>

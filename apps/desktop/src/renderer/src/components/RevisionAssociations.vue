<script setup lang="ts">
import { onBeforeUnmount, ref } from "vue";
import { useI18n } from "vue-i18n";
import type { ApiccApi } from "../../../shared/types.js";
import type { RevisionEntry,RevisionInput } from "../../../shared/revisions.js";
import type { CollaborationStore } from "../stores/collaboration.js";

const props=defineProps<{
  api: Pick<ApiccApi,"debugHistoryList"|"debugHistoryGet">;
  scope: RevisionInput["scope"];
  collaboration: Pick<CollaborationStore,"readRelated">;
  entry: RevisionEntry;
  apiId: string;
}>();
const {locale}=useI18n();
const t=(zh:string,en:string)=>locale.value.startsWith("zh")?zh:en;
const busy=ref(false),expanded=ref(false),partial=ref(false);
const lines=ref<Array<{key:string;title:string;when?:string;kind:"task"|"document"|"debug"}>>([]);
const history=ref<string>(),publications=ref<string>(),offset=ref<number>();
let stopped=false;
onBeforeUnmount(()=>{stopped=true;});
async function load(reset=false){
  if(busy.value)return;
  if(reset){lines.value=[];partial.value=false;history.value=publications.value=offset.value=undefined;}
  expanded.value=true;busy.value=true;
  try{
    const {scope,entry,apiId}=props;
    if(scope.kind==="local"){
      const {workspaceId,groupId,projectId}=scope.locator;
      const page=await props.api.debugHistoryList({projectId,apiId,sourceKind:"asset",offset:offset.value??0,limit:25});
      if(page.diagnostics.length)partial.value=true;
      for(const item of page.items){
        if(stopped)return;
        if(item.workspaceId!==workspaceId || item.groupId!==groupId || item.projectId!==projectId || item.apiId!==apiId)continue;
        const {record}=await props.api.debugHistoryGet(item.historyId);
        if(!record){partial.value=true;continue;}
        if(record.result.sourceProjectRevision!==entry.manifestHash)continue;
        lines.value.push({key:item.historyId,title:item.caseName||item.apiName||item.method||"—",when:item.createdAt,kind:"debug"});
      }
      offset.value=page.nextOffset;
    }else{
      const {history:jobs,publications:docs}=await props.collaboration.readRelated(scope.context,entry.version,apiId,
        {history:history.value,publications:publications.value});
      if(stopped)return;
      if(reset||history.value){
        if(!jobs)partial.value=true;
        for(const job of jobs?.items??[]){
          if(job.definitionVersion!==entry.version || job.definitionDigest!==entry.manifestHash){partial.value=true;continue;}
          lines.value.push({key:"task-"+job.jobId,title:"#"+job.jobId,when:job.createdAt,kind:"task"});
        }
        history.value=jobs?.nextCursor??undefined;
      }
      if(reset||publications.value){
        if(!docs)partial.value=true;
        for(const doc of docs?.items??[]){
          if(doc.source.revision!==entry.version || doc.source.digest!==entry.manifestHash){partial.value=true;continue;}
          lines.value.push({key:"pub-"+doc.id,title:("title" in doc&&typeof doc.title==="string"&&doc.title?doc.title:"#"+doc.id)+" · v"+doc.version,kind:"document"});
        }
        publications.value=docs?.nextCursor??undefined;
      }
    }
  }catch{partial.value=true;}
  finally{busy.value=false;}
}
</script>
<template>
  <button class="relation" type="button" :disabled="busy" @click="expanded?expanded=false:load(true)">
    {{expanded?t("收起","Collapse"):scope.kind==="local"?t("关联调试记录","Related debug history"):t("关联代理任务与发布文档","Related agent tasks and publications")}}
  </button>
  <ul v-if="expanded" class="related">
    <li v-for="row in lines" :key="row.key">
      <span>{{row.kind==="debug"?t("调试","Debug"):row.kind==="document"?t("发布文档","Document"):t("代理任务","Agent task")}}</span>
      <b>{{row.title}}</b>
      <time v-if="row.when">{{new Date(row.when).toLocaleString(locale)}}</time>
    </li>
    <li v-if="busy" role="status">{{t("正在核对…","Checking…")}}</li>
    <li v-else-if="!lines.length">{{t("本页没有已核实的关联","No verified links on this page")}}</li>
    <li v-if="partial">{{t("部分记录不可用或无权查看","Some records are unavailable or restricted")}}
      <button class="relation" :disabled="busy" @click="load(true)">{{t("重试","Retry")}}</button>
    </li>
    <li v-if="offset!==undefined||history||publications"><button class="relation" :disabled="busy" @click="load()">{{t("加载更多","More")}}</button></li>
  </ul>
</template>
<style scoped>
.relation{border:0;background:transparent;padding:5px 0;color:var(--accent);cursor:pointer}
.related{margin:4px 0;padding:0;list-style:none}
li{display:flex;align-items:center;gap:12px;line-height:1.8;overflow-wrap:anywhere}
time{margin-left:auto}
</style>

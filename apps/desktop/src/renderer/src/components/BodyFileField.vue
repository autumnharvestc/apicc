<script lang="ts">
import { shallowReactive } from "vue";
import type { ApiccApi, DebugFileReference } from "../../../shared/types.js";
// A picked file is local UI information. The path alone cannot establish the
// size of the file currently available on an executor.
const picks = shallowReactive(new WeakMap<object, DebugFileReference>());
</script>
<script setup lang="ts">
import { computed, ref, toRaw, onBeforeUnmount, watch } from "vue";
import { useI18n } from "vue-i18n";
type FileTarget={kind:"binary"|"file"; file:{path:string;sampleBytes?:number}; filename?:string; contentType?:string};
const props=defineProps<{target:FileTarget;api?:Pick<ApiccApi,"debugPickFile">;readOnly:boolean;index?:number;design?:boolean;contextKey?:string;online?:boolean;caseOverride?:boolean}>();
const {t,locale}=useI18n();
const zh=computed(()=>locale.value==="zh-CN");
const info=computed(()=>{
  const pick=picks.get(toRaw(props.target.file));
  return pick?.path===props.target.file.path ? pick : undefined;
});
const name=computed(()=>info.value?.name || props.target.file.path.split(/[\\/]/).at(-1));
const pathLabel=computed(()=>t(props.online?"quality.boundFile":props.caseOverride?"quality.caseMaterial":"design.filePath"));
const absolute=computed(()=>props.online && /^(?:[A-Za-z]:|[\\/])/.test(props.target.file.path));
const test=(key:string)=>props.caseOverride ? "case-file-"+key : props.index===undefined ? "body-binary-"+key :
  props.design ? "design-body-entry-"+key+"-"+props.index :
  (key==="filename"?"body-":"body-file-")+key+"-"+props.index;
let version=0;
const error=ref(""), busy=ref(false);
function invalidate(){version++;busy.value=false;error.value=""}
onBeforeUnmount(invalidate);
watch(()=>[props.target,props.target.file,props.target.file.path,props.readOnly,props.contextKey,props.online,props.api],invalidate,{flush:"sync"});
function replace(path:string, selected?:DebugFileReference){
  if(props.readOnly)return;
  if(!selected && path===props.target.file.path && path)return;
  const target=props.target;
  const wasSample=target.file.sampleBytes!==undefined;
  target.file={path};
  if(!path || target.kind==="file" && (selected || wasSample))delete target.filename;
  if(selected)picks.set(toRaw(target.file),selected);
}
async function choose(){
  if(props.readOnly || !props.api || busy.value)return;
  const id=++version;
  busy.value=true;error.value="";
  try{
    const result=await props.api.debugPickFile();
    if(result && version===id)replace(result.path,result);
  }catch(e){
    if(version===id)error.value=e instanceof Error?e.message:String(e);
  }finally{if(version===id)busy.value=false}
}
</script>
<template>
  <div class="body-file">
    <div class="line">
      <span class="file" :title="target.file.path">{{ target.file.sampleBytes!==undefined ? (zh?'受控样例':'Controlled sample') : name || t('debugLoop.noFileSelected') }}</span>
      <span v-if="target.file.sampleBytes!==undefined" class="size">{{target.file.sampleBytes}} B</span>
      <span v-else-if="info" class="size">{{ info.size.toLocaleString(locale) }} B</span>
      <button type="button" v-if="api" :data-testid="test('pick')" :disabled="readOnly || busy" @click="choose">{{ name || target.file.sampleBytes!==undefined ? (zh?'更换':'Replace') : t('debugLoop.chooseFile') }}</button>
      <button type="button" v-if="target.file.path || target.file.sampleBytes!==undefined" :data-testid="test('clear')" :disabled="readOnly" @click="replace('')">{{zh?'移除':'Remove'}}</button>
    </div>
    <span v-if="absolute" role="alert">{{zh?'在线执行无法使用本机绝对路径。请在项目材料中绑定文件，填入项目相对路径。':'Online runs cannot use absolute local paths. Bind the file in Project materials and enter its project-relative path.'}}</span>
    <details :open="caseOverride || index===undefined || !api">
      <summary>{{zh?'文件与媒体类型':'File and media type'}}</summary>
      <label>{{pathLabel}}<input :data-testid="test('path')" :disabled="readOnly" :value="target.file.path" @input="replace(($event.target as HTMLInputElement).value)"></label>
      <label v-if="target.kind==='file'">{{t('debugLoop.filename')}}<input v-model="target.filename" :placeholder="t('debugLoop.filename')" :disabled="readOnly" :data-testid="test('filename')"></label>
      <label>{{t('design.contentType')}}<input v-model="target.contentType" :disabled="readOnly" :data-testid="test('content-type')"></label>
    </details>
    <span v-if="error" role="alert">{{ error }}</span>
  </div>
</template>
<style scoped>
.body-file{display:grid;gap:4px;min-width:0;max-width:660px}
.line{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.file{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
summary,.size{color:var(--text-muted);font-size:12px}
summary,button{cursor:pointer}
button{border:1px solid var(--border);border-radius:5px;background:var(--panel);color:var(--accent);padding:3px 7px}
label{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin:5px 0}
input{min-width:0;flex:1 1 140px;padding:4px 6px;border-radius:5px;border:1px solid var(--border);background:var(--panel);color:inherit}
[role=alert]{color:var(--fail)}
</style>

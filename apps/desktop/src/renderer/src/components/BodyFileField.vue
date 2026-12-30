<script lang="ts">
import { shallowReactive } from "vue";
import type { ApiccApi, DebugFileReference } from "../../../shared/types.js";
import type { UploadConstraints } from "@apitern/core/schema";
// A picked file is local UI information. The path alone cannot establish the
// size of the file currently available on an executor.
const picks = shallowReactive(new WeakMap<object, DebugFileReference>());
</script>
<script setup lang="ts">
import { computed, inject, ref, toRaw, onBeforeUnmount, watch } from "vue";
import { boundFileSizeKey } from "./bodyRuleDrafts.js";
import { useI18n } from "vue-i18n";
type FileTarget={kind:"binary"|"file"; file:{path:string;sampleBytes?:number}; filename?:string; contentType?:string; upload?:UploadConstraints};
const props=defineProps<{target:FileTarget;api?:Pick<ApiccApi,"debugPickFile">;readOnly:boolean;copyable?:boolean;index?:number;design?:boolean;contextKey?:string;online?:boolean;caseOverride?:boolean}>();
const {t,locale}=useI18n();
const zh=computed(()=>locale.value==="zh-CN");
const info=computed(()=>{
  const pick=picks.get(toRaw(props.target.file));
  return pick?.path===props.target.file.path ? pick : undefined;
});
const name=computed(()=>info.value?.name || props.target.file.path.split(/[\\/]/).at(-1));
const boundFileSize=inject(boundFileSizeKey,undefined);
const knownSize=computed(()=>props.target.file.sampleBytes??(props.online?boundFileSize?.(props.target.file.path):info.value?.size));
const feedback=computed(()=>{
  const {upload,filename,contentType}=props.target;
  if(!upload)return;
  const {minBytes:min,maxBytes:max,extensions,mediaTypes}=upload;
  const rules:string[]=[], warnings:string[]=[];
  const size=knownSize.value;
  if(min!==undefined||max!==undefined){
    rules.push((min!==undefined&&max!==undefined?`${min}–${max}`:min!==undefined?`≥ ${min}`:`≤ ${max}`)+" B");
    if(size===undefined)warnings.push(zh.value?"大小待执行端核对":"Size unknown until execution");
    else if(min!==undefined&&size<min)warnings.push(zh.value?"小于最小大小":"Below minimum size");
    else if(max!==undefined&&size>max)warnings.push(zh.value?"大于最大大小":"Above maximum size");
  }
  if(extensions?.length){
    rules.push(extensions.join(", "));
    const actual=filename||name.value;
    if(!actual||actual.includes("{{"))warnings.push(zh.value?"扩展名待核对":"Extension unknown");
    else if(!extensions.some(ext=>actual.toLowerCase().endsWith(ext.toLowerCase())))warnings.push(zh.value?"扩展名不符":"Extension mismatch");
  }
  if(mediaTypes?.length){
    rules.push(mediaTypes.join(", "));
    const actual=contentType?.split(";")[0]?.trim().toLowerCase();
    if(!actual||actual.includes("{{"))warnings.push(zh.value?"媒体类型待核对":"Media type unknown");
    else if(!mediaTypes.some(type=>type.toLowerCase()===actual))warnings.push(zh.value?"媒体类型不符":"Media type mismatch");
  }
  return rules.length?{rules,warnings}:undefined;
});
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
      <span v-if="knownSize!==undefined" class="size">{{ knownSize.toLocaleString(locale) }} B</span>
      <button type="button" v-if="api" :data-testid="test('pick')" :disabled="readOnly || busy" @click="choose">{{ name || target.file.sampleBytes!==undefined ? (zh?'更换':'Replace') : t('debugLoop.chooseFile') }}</button>
      <button type="button" v-if="target.file.path || target.file.sampleBytes!==undefined" :data-testid="test('clear')" :disabled="readOnly" @click="replace('')">{{zh?'移除':'Remove'}}</button>
    </div>
    <div v-if="feedback" class="constraints" role="status" data-testid="file-constraints">
      <span>{{ zh ? "文件约束" : "File rules" }} · {{ feedback.rules.join(' · ') }}</span>
      <span v-if="feedback.warnings.length">{{ feedback.warnings.join(' · ') }}</span>
    </div>
    <span v-if="absolute" role="alert">{{zh?'在线执行无法使用本机绝对路径。请在项目材料中绑定文件，填入项目相对路径。':'Online runs cannot use absolute local paths. Bind the file in Project materials and enter its project-relative path.'}}</span>
    <details :open="caseOverride || index===undefined || !api">
      <summary>{{zh?'文件与媒体类型':'File and media type'}}</summary>
      <label>{{pathLabel}}<input :data-testid="test('path')" :readonly="copyable" :disabled="readOnly && !copyable" :value="target.file.path" @input="replace(($event.target as HTMLInputElement).value)"></label>
      <label v-if="target.kind==='file'">{{t('debugLoop.filename')}}<input v-model="target.filename" :placeholder="t('debugLoop.filename')" :readonly="copyable" :disabled="readOnly && !copyable" :data-testid="test('filename')"></label>
      <label>{{t('design.contentType')}}<input v-model="target.contentType" :readonly="copyable" :disabled="readOnly && !copyable" :data-testid="test('content-type')"></label>
    </details>
    <span v-if="error" role="alert">{{ error }}</span>
  </div>
</template>
<style scoped>
.body-file{display:grid;gap:4px;min-width:0;max-width:660px}
.constraints{display:grid;gap:3px;color:var(--text-muted);font-size:12px;overflow-wrap:anywhere}
.constraints span + span{color:var(--warn)}
.line{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.file{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
summary,.size{color:var(--text-muted);font-size:12px}
summary,button{cursor:pointer}
button{border:1px solid var(--border);border-radius:5px;background:var(--panel);color:var(--accent);padding:3px 7px}
label{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin:5px 0}
input{min-width:0;flex:1 1 140px;padding:4px 6px;border-radius:5px;border:1px solid var(--border);background:var(--panel);color:inherit}
[role=alert]{color:var(--fail)}
</style>

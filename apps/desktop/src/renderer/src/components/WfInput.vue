<script setup lang="ts">
import { ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { encodeEntry, type InputMode } from "../wf/inputs.js";
const props=defineProps<{raw?:string; placeholder?:string; disabled?:boolean; invalid?:boolean; name:string; initialMode?:InputMode}>();
const emit=defineEmits<{change:[raw:string]}>();
const {t}=useI18n();
const mode=ref<InputMode>(props.initialMode??"auto");
const text=ref(props.raw??"");
watch(()=>props.raw,value=>{
  const current=encodeEntry(mode.value,text.value);
  if(current!==(value??"")){
    if(value!==undefined && current) {
      try {if(JSON.stringify(JSON.parse(current))===JSON.stringify(JSON.parse(value)))return;}
      catch { /* The raw value is being corrected. */ }
    }
    mode.value=props.initialMode??"auto";
    text.value=value??"";
  }
});
function enter(value:string) {
  text.value=value;
  emit("change",encodeEntry(mode.value,value));
}
function choose(value:InputMode){
  mode.value=value;
  if(value==="boolean")enter(text.value==="false"?"false":"true");
  else if(value==="null")enter("null");
  else if(value==="text"){
    let raw=text.value;
    try {const current=JSON.parse(raw); if(typeof current==="string")raw=current;} catch{/* plain text */}
    enter(raw);
  } else enter(props.raw??"");
}
</script>
<template>
  <span class="entry">
    <select :disabled="disabled" :aria-label="name+' · '+t('wf.entry.type')" :value="mode" @change="choose(($event.target as HTMLSelectElement).value as InputMode)">
      <option v-for="key in ['auto','text','number','boolean','null','json']" :key="key" :value="key">{{t('wf.entry.'+key)}}</option>
    </select>
    <select v-if="mode==='boolean'" :disabled="disabled" :aria-label="name" :value="text" @change="enter(($event.target as HTMLSelectElement).value)"><option>true</option><option>false</option></select>
    <textarea v-else-if="mode==='json'" :value="text" :aria-label="name" :aria-invalid="invalid" :placeholder="placeholder" :disabled="disabled" @input="enter(($event.target as HTMLTextAreaElement).value)" />
    <input v-else :value="text" :type="mode==='number'?'number':'text'" :aria-label="name" :aria-invalid="invalid" :placeholder="placeholder" :disabled="disabled||mode==='null'" @input="enter(($event.target as HTMLInputElement).value)" />
    <button v-if="raw!==undefined && raw!==''" type="button" :title="t('wf.entry.reset')" :aria-label="t('wf.entry.reset')" :disabled="disabled" @click="mode=initialMode??'auto';enter('')">×</button>
  </span>
</template>
<style scoped>
.entry{display:flex;align-items:stretch;gap:4px;min-width:0}
.entry :is(input,select,textarea,button){border:1px solid var(--border);border-radius:5px;min-width:0;padding:5px 6px;color:inherit;background:var(--bg);font:inherit}
.entry :is(input,textarea,select+select){flex:1;width:50px}
.entry [aria-invalid=true]{border-color:var(--fail)}
.entry button{cursor:pointer}
</style>

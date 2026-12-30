<script setup lang="ts">
import { ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { RequestBody } from "@apitern/core";
import { bodyExampleText } from "../lib/requestBody.js";
type Source = Extract<RequestBody,{kind:"xml"|"json"|"text"}>;
const props = defineProps<{ body: Source; readOnly: boolean }>();
const {t,locale}=useI18n();
const undo=ref<{before:string;after:string}>();
const invalid=ref(false);
watch(()=>props.body,()=>{undo.value=undefined;invalid.value=false;},{flush:"sync"});
watch(()=>props.body.content,content=>{if(content!==undo.value?.after) undo.value=undefined; invalid.value=false;},{flush:"sync"});
function apply(value:unknown) {
  if(props.readOnly)return;
  const after=bodyExampleText(props.body.kind,value);
  invalid.value=after===undefined;
  if(after===undefined || props.body.content===after)return;
  undo.value={before:props.body.content,after};
  props.body.content=after;
}
function revert() {
  if(!props.readOnly && undo.value && undo.value.after===props.body.content)props.body.content=undo.value.before;
}
</script>
<template>
  <div v-if="body.schema?.examples?.length || undo" class="example-bar" data-testid="body-examples">
    <span>{{t(body.kind==='json'?'contract.schemaExamples':'contract.bodyExamples')}}</span>
    <button v-for="(example,i) in body.schema?.examples" :key="i" type="button" :disabled="readOnly"
      :data-testid="'body-example-use-'+i" @click="apply(example)">{{ t('contract.useExample',{index:i+1}) }}</button>
    <button v-if="undo" type="button" :disabled="readOnly" data-testid="body-example-undo" @click="revert">{{locale==='zh-CN'?'撤回替换':'Undo replacement'}}</button>
    <span v-if="invalid" role="alert" data-testid="body-example-error">{{locale==='zh-CN'?'请选择字符串示例，原文已保留。':'Choose a string example. The original content is unchanged.'}}</span>
  </div>
</template>
<style scoped>
.example-bar{display:flex;gap:6px;align-items:center;flex-wrap:wrap;color:var(--text-muted);font-size:12px}
button{padding:3px 8px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel);color:var(--accent);cursor:pointer}
button:disabled{opacity:.5;cursor:default}
[role=alert]{color:var(--fail)}
</style>

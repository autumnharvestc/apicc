<script setup lang="ts">
import { computed, inject, nextTick, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { Modal as AModal, Button as AButton } from "ant-design-vue";
import { ThunderboltOutlined } from "@ant-design/icons-vue";
import type { ApiLocator } from "../../../../shared/locations.js";
defineProps<{ disabled?:boolean; compact?:boolean }>();
const source=inject<{choices():Array<{label:string;locator:ApiLocator}>;start(locator:ApiLocator):Promise<void>}>("aiDatasetSource");
const {locale}=useI18n();
const open=ref(false), search=ref(''), selected=ref('');
const en=computed(()=>locale.value.startsWith('en'));
const choices=computed(()=>open.value ? source?.choices().map(item=>({...item,id:JSON.stringify(item.locator)}))??[] : []);
const current=computed(()=>choices.value.find(c=>c.id===selected.value));
async function start(){
  if(!current.value)return;
  const entry=current.value;
  open.value=false;
  await nextTick();
  await source?.start(entry.locator);
}
</script>
<template>
  <a-button v-if="source" type="text" size="small" :disabled="disabled" :data-testid="compact?'ai-dataset-list':'ai-dataset-editor'"
    :title="en?'Generate dataset':'生成数据集'" :aria-label="en?'Generate dataset':'生成数据集'" @click="search='';selected='';open=true">
    <ThunderboltOutlined/>{{compact?'AI':en?'Generate data':'生成数据'}}</a-button>
  <a-modal v-if="source" :open="open" :title="en?'Generate dataset':'生成数据集'" @cancel="open=false" :ok-button-props="{disabled:!current || disabled}"
    :ok-text="en?'Continue':'继续'" @ok="start">
    <label>{{en?'Saved HTTP API':'已保存的 HTTP 接口'}}<input v-model="search" type="search" :placeholder="en?'Find API':'查找接口'" /></label>
    <ul class="ar-apis">
      <li v-for="item in choices.filter(c=>c.label.toLowerCase().includes(search.trim().toLowerCase()))" :key="item.id">
        <label><input type="radio" v-model="selected" :value="item.id"/> {{item.label}}</label>
      </li>
      <li v-if="!choices.length">{{en?'Save an HTTP API first.':'请先保存一个 HTTP 接口。'}}</li>
    </ul>
  </a-modal>
</template>
<style scoped>
input[type=search]{margin:8px 0;padding:6px 10px;width:100%;color:var(--text);border:1px solid var(--border);border-radius:6px;background:var(--control-bg)}
.ar-apis{list-style:none;padding:0;margin:6px 0;max-height:45vh;overflow:auto}
.ar-apis label{display:block;padding:8px;cursor:pointer;overflow-wrap:anywhere}
.ar-apis label:hover{background:var(--hover)}
</style>

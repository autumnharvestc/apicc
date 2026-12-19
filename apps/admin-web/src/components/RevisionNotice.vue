<script setup lang="ts">
import {useI18n} from 'vue-i18n';
const {locale}=useI18n();
defineProps<{kind:string}>();
defineEmits<{rebase:[];discard:[]}>();
</script>
<template>
  <div role="alert" class="revision-notice">
    {{locale==='zh-CN'?'当前版本已更新，请核对已保存值和草稿。':'The revision changed. Compare the saved values with your draft.'}}
    <button type="button" :data-testid="'rebase-'+kind" @click="$emit('rebase')">{{locale==='zh-CN'?'将草稿应用到此版本':'Apply draft to this revision'}}</button>
    <button type="button" @click="$emit('discard')">{{locale==='zh-CN'?'放弃修改':'Discard changes'}}</button>
  </div>
</template>
<style scoped>.revision-notice{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px;color:#884700;background:#fff8e5;border-radius:6px}.revision-notice button{font:inherit;color:#2f4fc0;cursor:pointer;border:1px solid #dce1ed;background:white;border-radius:5px;padding:4px 9px}</style>

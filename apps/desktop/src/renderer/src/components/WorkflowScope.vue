<script setup lang="ts">
import {computed} from "vue";
import {useI18n} from "vue-i18n";
import type { Workflow } from "@apitern/core";
const props=defineProps<{workflow:Workflow; workflows?: readonly {id:string;name:string}[]}>();
const start = computed(() => {
  const incoming = new Set(props.workflow.edges.map(edge=>edge.to));
  return props.workflow.nodes.find(node=>!incoming.has(node.id))?.label;
});
const dependencies = computed(() => {
  const ids = new Set<string>();
  for (const node of props.workflow.nodes) {
    if (node.kind === "loop" || node.kind === "subflow") ids.add(node.workflowId);
    if (node.kind === "parallel") node.branches.forEach(branch=>ids.add(branch.workflowId));
    if (node.policy?.onError) ids.add(node.policy.onError.workflowId);
    if (node.policy?.finally) ids.add(node.policy.finally.workflowId);
  }
  const names = new Map(props.workflows?.map(item=>[item.id,item.name]));
  return [...ids].map(id=>names.get(id) || t("runImprovements.unknown")).join(" / ");
});
const {t}=useI18n();
const summary=computed(()=>["request","condition","loop","subflow","parallel"].map(kind=>({kind,n:props.workflow.nodes.filter(node=>node.kind===kind).length})).filter(item=>item.n)
  .map(({kind,n})=>t("runImprovements."+kind,{n})).join(" · "));
</script>
<template>
  <small v-if="start" class="workflow-scope">{{ t('runImprovements.entry',{name:start}) }}</small>
  <small v-if="summary" class="workflow-scope">{{summary}}</small>
  <small v-if="dependencies" class="workflow-scope">{{ t('runImprovements.dependencies',{names:dependencies}) }}</small>
</template>
<style scoped>.workflow-scope{display:block;color:var(--text-secondary);font-size:inherit}</style>

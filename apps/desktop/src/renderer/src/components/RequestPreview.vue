<script setup lang="ts">
import { ref, watch } from "vue";
import { Modal as AModal } from "ant-design-vue";
import { useI18n } from "vue-i18n";
import type { ApiRequest, ComponentAsset, ContractProject, ContainerSettings } from "@apitern/core";
import { ContractProjectSchema } from "@apitern/core/schema";
import type { ProjectLocator } from "../../../shared/locations.js";
import type { ApiccApi } from "../../../shared/types.js";
import type { LocalProjectTreeNodeDTO } from "../../../shared/tree-dto.js";
import { previewRequest } from "../lib/requestPreview.js";

const props = defineProps<{
  request: ApiRequest; parameters?: Record<string,string>; collectionId?:string;
  folderIds?: readonly string[];
  components?: ComponentAsset[];
  environmentId?:string; location?:string; project?:ContractProject;
  local?:{ api:ApiccApi; locator:ProjectLocator; node:LocalProjectTreeNodeDTO; root?:string };
}>();
defineEmits<{ close: [] }>();
const { t } = useI18n();
const preview = ref<ReturnType<typeof previewRequest>>();
const failed = ref(false);
watch(() => [props.local, props.project, props.components, props.collectionId, props.folderIds, props.request, props.environmentId, props.parameters], async (_,__,cleanup)=>{
  let current = true;
  cleanup(()=>{ current=false; });
  failed.value = false;
  preview.value = undefined;
  try {
    const { local, collectionId } = props;
    let project = props.project;
    let moduleVariables: { id: string; variables: Record<string, string> } | undefined;
    if (local?.root && collectionId) {
      project = (await local.api.directoryInspect({ root: local.root, locator: { ...local.locator } })).project;
      if (!current) return;
    } else if (local) {
      const {api,node,locator} = local;
      const [globals, detail] = await Promise.all([api.globalsGet({...locator}), collectionId
        ? api.containerGet({kind:"collection", locator:{...locator,collectionId}}) : undefined]);
      if (!current) return;
      const { variables, ...defaults } = globals;
      project = ContractProjectSchema.parse({ id:locator.projectId, name:node.label, globals:defaults, variables, components:props.components,
        environments:node.envs.map(({id,name,extends:parent,variables,baseUrls})=>({id,name,extends:parent,variables,baseUrls})) });
      if (detail?.kind === "collection") moduleVariables={id:detail.locator.collectionId, variables:detail.operations.variables};
    }
    const settings: ContainerSettings[] = [];
    const collection = project?.collections.find(item=>item.id === collectionId);
    if (collection) {
      moduleVariables = collection;
      if (collection.settings) settings.push(collection.settings);
      let folders = collection.folders;
      for (const id of props.folderIds ?? []) {
        const folder = folders.find(item => item.id === id);
        if (!folder) throw Error("preview-unavailable");
        if (folder.settings) settings.push(folder.settings);
        folders = folder.folders;
      }
    }
    if (!project || (collectionId && !moduleVariables)) throw Error("preview-unavailable");
    preview.value = previewRequest(props.request,project,moduleVariables,props.environmentId,props.parameters,settings);
  } catch { if (current) failed.value = true; }
}, {immediate:true});
</script>
<template>
  <a-modal open :title="t('requestPreview.title')" :footer="null" @cancel="$emit('close')">
    <section data-testid="request-preview" class="preview">
      <p v-if="failed" role="alert">{{ t("requestPreview.failed") }}</p>
      <template v-else-if="preview">
        <strong>{{ 'method' in request ? request.method : 'WebSocket' }} · {{ preview.origin || t("requestPreview.unresolved") }}</strong>
        <div>{{ preview.environment || t("requestPreview.none") }} · {{ location || t("onlineExecution.local") }}</div>
        <table v-if="preview.rows.length">
          <thead><tr><th>{{ t("requestPreview.variable") }}</th><th>{{ t("requestPreview.source") }}</th></tr></thead>
          <tbody><tr v-for="row in preview.rows" :key="row.key">
            <td>{{ row.key }}</td><td :class="{ warn: row.scope==='cycle' || row.scope==='missing' }">{{ t('requestPreview.'+row.scope) }}{{ row.name ? ' · '+row.name : '' }}</td>
          </tr></tbody>
        </table>
        <div v-else>{{ t("requestPreview.empty") }}</div>
      </template>
      <div v-else role="status">{{ t('onlineExecution.loading') }}</div>
    </section>
  </a-modal>
</template>
<style scoped>
.preview { display:grid; gap:12px; overflow-wrap:anywhere; max-height:58vh; overflow:auto; color:var(--text); }
table { width:100%; table-layout:fixed; border-collapse:collapse; }
td,th { padding:8px; text-align:start; border-bottom:1px solid var(--border); }
.warn,[role=alert] { color:var(--fail); }
</style>

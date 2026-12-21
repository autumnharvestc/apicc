<script setup lang="ts">
import { computed, inject, ref } from "vue";
import { Button as AButton, Input as AInput } from "ant-design-vue";
import { useI18n } from "vue-i18n";
import type { AiStore } from "../../stores/ai.js";
import type { GenerationResult, GenerationRow, materialize } from "../../../../shared/ai/generation.js";
const props=defineProps<{ai:AiStore;info:GenerationResult}>();
const {t}=useI18n();
const create=inject<(data:ReturnType<typeof materialize>)=>Promise<boolean>>("aiDatasetDraft");
const rows=ref<GenerationRow[]>(JSON.parse(JSON.stringify(props.info.rows)));
const selected=ref(rows.value[0]!.cells.map(c=>c.field));
const kind=props.info.task.kind;
const error=ref(""),busy=ref(false);
const chosen=computed(()=>rows.value.map(r=>({...r,cells:r.cells.filter(c=>selected.value.includes(c.field))})));
function fieldInfo(id:string) {
  const f=props.info.fields.find(f=>f.id===id)!;
  const min=f.minimum??f.minLength,max=f.maximum??f.maxLength;
  return [...(f.responses??[]),f.type, min!==undefined?'≥ '+min:'',max!==undefined?'≤ '+max:'',f.exclusiveMinimum!==undefined?'> '+f.exclusiveMinimum:'',f.exclusiveMaximum!==undefined?'< '+f.exclusiveMaximum:''].filter(Boolean).join(" · ");
}
async function apply(){
  if(busy.value)return;
  busy.value=true;error.value="";
  try {if(!await props.ai.adoptGeneration(chosen.value,create))error.value=t("generation.stale")}
  catch {error.value=t("generation.error")}
  finally {busy.value=false}
}
</script>
<template>
  <section data-testid="ai-fields-review">
    <h3>{{t('generation.'+kind)}} · {{t('generation.model')}}</h3>
    <p v-if="kind==='extract'">{{t('generation.scope')}}</p>
    <article v-for="(row,index) in rows" :key="index">
      <header v-if="kind==='dataset'">
        <strong>{{index+1}} · {{t('generation.'+row.kind)}}</strong>
        <a-button size="small" :disabled="rows.length===1" @click="rows.splice(index,1)">{{t("generation.remove")}}</a-button>
      </header>
      <div v-for="cell in row.cells" :key="cell.field" class="field-row">
        <label><input v-if="kind!=='dataset'" v-model="selected" type="checkbox" :value="cell.field" />{{cell.field}}<small>{{fieldInfo(cell.field)}}</small>
          <small v-if="kind==='request'||kind==='bind'">{{t('generation.current')}} · {{ai.priorGenerationValue(cell.field)??'—'}}</small>
        </label>
        <select v-if="kind==='bind'" v-model="cell.value" :aria-label="cell.field" :disabled="!selected.includes(cell.field)">
          <option v-for="column in info.columns" :key="column">{{column}}</option>
        </select>
        <a-input v-else v-model:value="cell.value" :aria-label="cell.field" :disabled="!selected.includes(cell.field)" :maxlength="512" />
      </div>
    </article>
    <p v-if="error" role="alert">{{error}}</p>
    <a-button type="primary" data-testid="ai-fields-adopt" :disabled="busy||!selected.length" @click="apply">{{t(kind==='dataset'?'generation.draft':'generation.adopt')}}</a-button>
  </section>
</template>
<style scoped>
article{border:1px solid var(--border);border-radius:8px;margin:12px 0;padding:12px}
header,.field-row{display:flex;align-items:center;justify-content:space-between;gap:10px}
.field-row{display:grid;grid-template-columns:1fr 1fr;margin:8px 0}
label,select{min-width:0;overflow-wrap:anywhere}
input[type=checkbox]{margin-right:6px}
small{display:block;color:var(--text-secondary);font-size:12px}
[role=alert]{color:var(--danger)}
</style>

<script setup lang="ts">
import { selectEffectiveCases } from "@apitern/core/domain/execution-selection";
import type { StressPlan, StressTarget } from "@apitern/core";
import { computed } from "vue";
import { useI18n } from "vue-i18n";
const props=defineProps<{plan:StressPlan; showCaps?:boolean;workflows?:readonly {id:string;name:string}[];
  chain?:readonly string[]|null|((id:string)=>readonly string[]);
  cases:readonly {caseId:string;scope:string;label:string;route:{apiId:string;moduleId:string;apiName:string}}[]}>();
const {t}=useI18n();
function targetName(target:StressTarget) {
  if(target.kind==="workflow") return props.workflows?.find(w=>w.id===target.workflowId)?.name || t("runImprovements.unknown");
  const options=props.cases.filter(c=>c.route.moduleId===target.collectionId && c.route.apiId===target.apiId && c.caseId===target.caseId);
  const env=typeof props.chain==="function" ? props.chain(target.collectionId) : props.chain;
  const entry=selectEffectiveCases(options.map(item=>({...item,id:item.caseId})),env ?? [])[0];
  return entry ? entry.route.apiName+" / "+entry.label : t("runImprovements.unknown");
}
const independent=computed(()=>props.plan.scenarios?.some(s=>s.schedule));
function loadText(load:StressPlan["load"]) {
  if(load.kind==="constant-vus") return load.vus+" VU";
  if(load.kind==="constant-arrival") return t("runImprovements.rate",{n:load.rate});
  return t("stress.workbench.stages")+" · "+[load.startTarget,...load.stages.map(step=>step.target+" ("+step.durationMs/1000+" s)")].join(" → ")+
    (load.executor==="vus" ? " VU" : " "+t("runImprovements.iterSec"));
}
function limits(p:Pick<StressPlan,"load"|"maxVus"|"termination">) {
  return [loadText(p.load), p.termination.durationMs && p.termination.durationMs/1000+" s",
    p.termination.maxIterations && t("runImprovements.iterations",{n:p.termination.maxIterations}),
    p.load.kind!=="constant-vus" && t("runImprovements.pool",{n:p.maxVus})].filter(Boolean).join(" · ");
}
</script>
<template>
  <section class="plan-scope">
    <strong>{{ t("runImprovements.scenarios",{n:plan.scenarios?.length || 1}) }}</strong>
    <span v-if="plan.scenarios"> · {{ t(independent ? "runImprovements.independent" : "runImprovements.weighted") }}</span>
    <p v-if="!independent">{{ limits(plan) }}</p>
    <div v-for="(row,i) in plan.scenarios" :key="i" class="scenario">
      <div><b>{{ row.name }}</b><small>{{targetName(row.target)}}</small></div>
      <div v-if="row.schedule">{{limits(row.schedule)}}<small v-if="row.schedule.delayMs">{{ t("runImprovements.delay",{n:row.schedule.delayMs/1000}) }}</small></div>
      <span v-else>{{ t("runImprovements.weight",{n:row.weight}) }}</span>
    </div>
    <div v-if="!plan.scenarios" class="scenario">{{ targetName(plan.target) }}</div>
    <p v-if="showCaps && (plan.maxRps || plan.maxRequestConcurrency)"><span v-if="plan.maxRps">{{ plan.maxRps }} RPS </span>
      <span v-if="plan.maxRequestConcurrency">{{ t("runImprovements.concurrency",{n:plan.maxRequestConcurrency}) }}</span></p>
  </section>
</template>
<style scoped>
.plan-scope{margin-block:10px; overflow-wrap:anywhere}
.scenario{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px;border-top:1px solid var(--border);padding:7px 0}
.plan-scope p,.scenario small{display:block;margin:4px 0;color:var(--text-secondary)}
</style>

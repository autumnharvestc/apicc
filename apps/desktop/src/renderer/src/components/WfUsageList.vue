<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { ApartmentOutlined, DashboardOutlined, ExperimentOutlined, RightOutlined } from "@ant-design/icons-vue";
import type { WorkflowSummary } from "../../../shared/types.js";
import type { WorkflowLocator } from "../../../shared/locations.js";
import { stressLoadMessages } from "./stressLoadMessages.js";

const props = defineProps<{ item: WorkflowSummary }>();
const emit = defineEmits<{
  select: [locator: WorkflowLocator, node?: string];
  usage: [kind: "suite" | "stress", id: string, source: string, index?: number | string, phase?: string];
}>();
type Owner = NonNullable<WorkflowSummary["consumers"]>[number];
type Site = NonNullable<Owner["sites"]>[number];
type Link = { owner: Owner; site?: Site; title: string; detail?: string };
type Group = { kind: Owner["kind"]; name?: string; links: Link[] };
const icons = { stress: DashboardOutlined, suite: ExperimentOutlined, workflow: ApartmentOutlined };
const { t, locale } = useI18n();

function location(owner: Owner, site?: Site, ordinal = 0) {
  if (!owner.direct) return t("wf.manage.indirect");
  if (!site) return "";
  if (site.phase) {
    const text = stressLoadMessages[locale.value === "zh-CN" ? "zh-CN" : "en"];
    return text[site.phase as "setup" | "vuSetup" | "vuTeardown" | "teardown"] ?? site.phase;
  }
  if (site.index !== undefined) {
    return t(owner.kind === "suite" ? "wf.manage.entry" : "wf.manage.scenario", { n: site.index + 1 });
  }
  const name = site.label || t("wf.manage.node", { n: ordinal + 1 });
  if (site.branchIndex !== undefined) return name + " · " + t("wf.control.branch", { n: site.branchIndex + 1 });
  if (site.handler) return name + " · " + t("wf.control." + site.handler);
  return name;
}

// Single locations share a type heading. Multiple calls in one resource share the owner's name.
const groups = computed(() => {
  const byKind = new Map<Owner["kind"], Group[]>();
  for (const owner of props.item.consumers ?? []) {
    const output = byKind.get(owner.kind) ?? [];
    byKind.set(owner.kind, output);
    const sites = owner.sites ?? [];
    if (sites.length > 1) {
      const titles = sites.map((s, i) => location(owner, s, i));
      const seen = new Set<string>();
      const repeated = new Set<string>();
      for (const title of titles) {
        if (seen.has(title)) repeated.add(title);
        seen.add(title);
      }
      output.push({ kind: owner.kind, name: owner.name, links: sites.map((site, i) => ({
        owner, site, title: titles[i]!, detail: repeated.has(titles[i]!) ? t("wf.manage.node", { n: i + 1 }) : undefined,
      })) });
    } else {
      let group = output.find(g => g.kind === owner.kind && g.name === undefined);
      if (!group) {
        group = { kind: owner.kind, links: [] };
        output.push(group);
      }
      group.links.push({ owner, site: sites[0], title: owner.name, detail: location(owner, sites[0]) });
    }
  }
  return Array.from(byKind.values()).flat();
});

function follow({ owner, site }: Link) {
  if (owner.definitionOnly) return;
  if (owner.kind === "workflow") {
    emit("select", { ...props.item.locator, workflowId: owner.id }, site?.node);
  } else {
    emit("usage", owner.kind, owner.id, props.item.id, site?.entryId ?? site?.index, site?.phase);
  }
}
</script>

<template>
  <div class="group" v-for="(group,i) in groups" :key="group.kind + '/' + i">
    <div class="kind">
      <component :is="icons[group.kind]" aria-hidden="true" />
      <span :title="group.name">{{ t('wf.manage.' + group.kind) }}<template v-if="group.name"> · {{ group.name }}</template></span>
    </div>
    <div class="links">
      <button v-for="(link,index) in group.links" :key="link.owner.id + '/' + index"
        data-testid="wf-usage-site" type="button" :disabled="link.owner.definitionOnly" @click="follow(link)"
        :title="[group.name,link.title,link.detail].filter(Boolean).join(' · ')"
        :aria-label="[t('wf.manage.' + group.kind),group.name,link.title,link.detail,link.owner.definitionOnly && t('wf.manage.definitionOnly')].filter(Boolean).join(' · ')">
        <span :class="{ target: link.detail }">{{ link.title }}</span>
        <small v-if="link.detail">{{ link.detail }}</small>
        <small v-if="link.owner.definitionOnly">{{ t('wf.manage.definitionOnly') }}</small>
        <RightOutlined v-else aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.group {
  --connector: color-mix(in srgb, var(--accent-border) 56%, var(--border));
  padding: 9px 24px 11px 48px;
  display: flex;
  align-items: flex-start;
  gap: 21px;
  font-size: 13px;
}
.group + .group { padding-top: 0; }
.kind {
  display: flex;
  align-items: center;
  color: var(--text-muted);
  gap: 7px;
  line-height: 30px;
  flex: none;
  max-width: 35%;
}
.kind .anticon { font-size: 15px; color: var(--icon); }
.kind span, button > span, button small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.anticon { flex: none; }
.links { display: flex; flex-direction: column; min-width: 0; gap: 1px; flex: 1; }
button {
  display: flex;
  align-items: center;
  height: 30px;
  padding: 0 8px 0 13px;
  position: relative;
  color: var(--text-secondary);
  align-self: flex-start;
  max-width: 100%;
  gap: 10px;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: 6px;
  font: inherit;
  text-align: left;
}
button::before {
  content: "";
  width: 10px;
  position: absolute;
  left: -6px;
  top: 0;
  height: 15px;
  border-bottom: 1px solid var(--connector);
  border-left: 1px solid var(--connector);
  border-radius: 0 0 0 6px;
}
button:first-child::before { top: 14px; height: 0; }
button:not(:last-child)::after { content: ""; position: absolute; left: -6px; background: var(--connector); top: 0; height: 32px; width: 1px; }
button:first-child:not(:only-child)::after { top: 14px; height: 18px; }
.target { width: 186px; min-width: 0; }
button small {
  color: var(--text-muted);
  font-size: 12px;
  flex: none;
  max-width: 45%;
  line-height: 1.2;
  padding-left: 10px;
  border-left: 1px solid var(--border-strong);
}
button .anticon { font-size: 10px; color: var(--icon); }
button:disabled { cursor: default; color: var(--text-muted); }
button:not(:disabled):hover, button:not(:disabled):hover small, button:hover .anticon { color: var(--accent); }
button:focus-visible { outline: 2px solid var(--accent); }
@container (max-width: 720px) {
  .group { padding: 8px 16px 12px 24px; gap: 0; flex-direction: column; }
  .kind { max-width: 100%; }
  .links { max-width: calc(100% - 10px); margin-left: 10px; }
}
</style>

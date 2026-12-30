<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { AssetDiagnostic, ComponentAsset, ModelAsset } from "@apitern/core";
import type { SchemaNode } from "@apitern/core/schema";
import type { DirectoryEntry } from "../directoryTools.js";
import { projectAssetText } from "../i18n/projectAssets.js";
import { type Asset, identity } from "./assetNavigation.js";
import { schemaRows } from "./schemaTree.js";

const props = defineProps<{
  item: Asset;
  usages?: AssetDiagnostic[];
  models: ModelAsset[];
  components: ComponentAsset[];
  directory?: Pick<DirectoryEntry, "key" | "id" | "title" | "type">[];
}>();
const emit = defineEmits<{ jump: [key: string]; locate: [key: string] }>();
const { t, locale } = useI18n();
const copy = computed(() => projectAssetText(locale.value));
type Row = { id: string; name: string; location: string; target?: string; owner?: string };
function label(item: Asset) {
  return ("kind" in item ? t("contract.componentKind." + item.kind) : t("contract.models")) + " · " + item.name;
}
function outgoing(item: Asset) {
  const rows: Row[] = [];
  function add(id: string, location: string, found?: Asset) {
    rows.push({ id, location, name: found ? label(found) : copy.value.missing, target: found && identity(found) });
  }
  function schema(value?: SchemaNode, section = "") {
    for (const { node, path } of schemaRows(value)) {
      if (node.kind === "modelRef") add(node.modelId, [section, path].filter(Boolean).join(" · "), props.models.find(row => row.id === node.modelId));
    }
  }
  if (!("kind" in item)) schema(item.schema);
  else if (item.kind === "parameter") schema(item.definition.schema, item.definition.name);
  else if (item.kind === "response") {
    for (const [type, media] of Object.entries(item.definition.content)) {
      schema(media.schema, type);
      media.examples.forEach((example, index) => {
        if (example.kind !== "componentRef") return;
        add(example.componentId, type + " · " + t("design.example") + " " + (index + 1),
          props.components.find(row => row.id === example.componentId && row.kind === "example"));
      });
    }
  }
  return rows;
}
function location(path: string) {
  const zh = locale.value === "zh-CN";
  const labels: Record<string, string> = {
    auth: t("design.authKind"), pathParams: t("contract.location.path"), headers: t("contract.location.header"),
    query: t("contract.location.query"), cookies: t("contract.location.cookie"), body: t("design.bodySection"),
    responses: t("contract.responses"), examples: t("design.example"), cases: zh ? "用例" : "Case",
    assertions: zh ? "断言" : "Assertion", settings: zh ? "设置" : "Settings",
    items: zh ? "数组项" : "Items", variants: zh ? "分支" : "Variant",
  };
  const result: string[] = [];
  for (const [, token, index, name] of path.matchAll(/(\w+)(?:\[(?:(\d+)|("(?:\\.|[^"\\])*"))\])?/g)) {
    if (name) result.push(JSON.parse(name));
    if (Object.hasOwn(labels, token)) result.push(labels[token] + (index === undefined ? "" : " " + (Number(index) + 1)));
  }
  return result.join(" › ") || t("contract.schemaKind");
}
function incoming({ ownerId: id, path }: AssetDiagnostic): Row {
  const asset = [...props.models, ...props.components].find(row => row.id === id);
  if (asset) return { id, location: location(path), name: label(asset), target: identity(asset) };
  const matches = props.directory?.filter(entry => entry.id === id && (path === "settings.auth" ? entry.type !== "api" : entry.type === "api"));
  const row = matches?.length === 1 ? matches[0] : undefined;
  return { id, location: location(path), name: row ? copy.value.source[row.type] + " · " + row.title : copy.value.missing + " · " + id, owner: row?.key };
}
const rows = computed(() => props.usages ? props.usages.map(incoming) : outgoing(props.item));
</script>

<template>
  <div class="relations">
    <span v-if="!rows.length">{{ usages ? copy.noUsages : copy.noRefs }}</span>
    <button v-for="(row,index) in rows" :key="index" type="button" :disabled="!row.target && !row.owner"
      :data-testid="'asset-reference-' + row.id" @click="row.target ? emit('jump', row.target) : row.owner && emit('locate', row.owner)">
      <strong>{{ row.name }}</strong><span>{{ row.location }}</span>
    </button>
  </div>
</template>

<style scoped>
.relations { display:grid; min-width:0; max-height:120px; overflow:auto; gap:4px; color:var(--text-muted); }
.relations button { display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; text-align:start; border:1px solid var(--border); background:var(--bg); border-radius:var(--radius-sm); padding:5px 9px; color:var(--text-muted); gap:6px; cursor:pointer; overflow-wrap:anywhere; }
.relations button:enabled:hover { background:var(--hover); }
.relations button:enabled strong { color:var(--accent); }
.relations button:disabled { cursor:default; }
</style>

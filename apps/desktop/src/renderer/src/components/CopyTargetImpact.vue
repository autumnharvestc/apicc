<script setup lang="ts">
import { inject, ref, watch, type ComputedRef } from "vue";
import { useI18n } from "vue-i18n";
import type { DirectoryBridge } from "../directoryTools.js";
import { copyImpact } from "../directoryPreview.js";

const props = defineProps<{
  source?: string;
  target?: { expectedCollectionId: string | null } | { collectionId: string; folderIds?: readonly string[] } | null;
}>();
const { locale } = useI18n();
const bridge = inject<ComputedRef<DirectoryBridge | undefined>>("copyDirectory");
const label = ref("");
const say = (zh: string, en: string) => (locale.value === "zh-CN" ? zh : en);
watch(
  () => [props.source, props.target, bridge?.value?.scope, bridge?.value?.revision, locale.value],
  async (_, __, invalidate) => {
    let current = true;
    invalidate(() => {
      current = false;
    });
    label.value = "";
    const { source, target } = props,
      directory = bridge?.value;
    if (!source || !target || !directory) return;
    const path =
      "expectedCollectionId" in target
        ? target.expectedCollectionId
        : [target.collectionId, ...(target.folderIds ?? [])].join("/");
    const unknown = say("请核对新位置的继承设置", "Review inherited settings at the destination");
    if (!path) {
      label.value = unknown;
      return;
    }
    try {
      const snapshot = await directory.inspect();
      if (!current) return;
      const changes = copyImpact(snapshot.project, source, path, say);
      label.value = !changes
        ? unknown
        : changes.length
          ? say("继承变化", "Inheritance changes") + " · " + changes.join(" · ")
          : "";
    } catch {
      if (current) label.value = unknown;
    }
  },
  { immediate: true },
);
</script>
<template>
  <span v-if="label" data-testid="copy-inheritance" role="status">{{ label }}</span>
</template>

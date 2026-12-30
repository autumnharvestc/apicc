<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { ApiRequest } from "@apitern/core";

const props = defineProps<{ request?: ApiRequest }>();
const { locale } = useI18n();
const protocol = computed(() => props.request?.protocol === "http" ? props.request.enterprise : undefined);
</script>

<template>
  <div v-if="protocol" data-testid="recorded-protocol" class="recorded-protocol">
    <span>{{ locale === "zh-CN" ? "企业协议" : "Enterprise protocol" }}</span>
    <strong>{{ protocol.id }} · {{ protocol.version }}</strong>
    <span>{{ locale === "zh-CN" ? "操作" : "Operation" }} · {{ protocol.operation }}</span>
  </div>
</template>

<style scoped>
.recorded-protocol {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 10px;
  color: var(--text-muted);
  overflow-wrap: anywhere;
  font-size: var(--font-size-sm);
}
.recorded-protocol strong { color: var(--text); }
</style>

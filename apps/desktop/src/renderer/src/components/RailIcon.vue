<script setup lang="ts">
import { ApiOutlined } from "@ant-design/icons-vue";
import type { SwitchView } from "../viewSwitch.js";
defineProps<{ name: SwitchView | "tools" }>();
const paths = {
  run: "M21.5 12A9.5 9.5 0 1 1 2.5 12a9.5 9.5 0 0 1 19 0ZM10 8l6 4-6 4Z",
  wf: "M3 9h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1ZM17 2.5h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1ZM17 15.5h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1ZM8 12h4M16 5.5h-2a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h2",
  test: "M8.5 2.5h7M10 2.5v6L3.6 18.6a1.8 1.8 0 0 0 1.6 2.7h13.6a1.8 1.8 0 0 0 1.6-2.7L14 8.5v-6M6.7 14h10.6",
  envs: "m2 7 10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5",
  tools: "M4 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2ZM8.5 7V5a1.5 1.5 0 0 1 1.5-1.5h4A1.5 1.5 0 0 1 15.5 5v2M2 12.5h20M7 11v3M17 11v3",
};
</script>

<template>
  <ApiOutlined v-if="name === 'api'" aria-hidden="true" style="font-size:20px" />
  <svg v-else width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path :d="paths[name]" />
  </svg>
</template>

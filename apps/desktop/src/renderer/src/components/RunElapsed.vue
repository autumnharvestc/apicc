<script setup lang="ts">
import {ref,computed,onBeforeUnmount} from "vue";
const props=defineProps<{start:string|number}>();
const now=ref(Date.now());
const timer=setInterval(()=>{now.value=Date.now();},1000);
onBeforeUnmount(()=>clearInterval(timer));
const duration=computed(()=>Math.max(0,Math.floor((now.value-new Date(props.start).getTime())/1000)));
</script>
<template><time v-if="Number.isFinite(duration)">{{ duration }} s</time></template>
<style scoped>time{font-variant-numeric:tabular-nums;white-space:nowrap}</style>

<script setup lang="ts">
import {inject} from 'vue';
import {RouterLink, routerKey} from 'vue-router';
defineProps<{to:string}>();
const router=inject(routerKey,null);
</script>
<template>
  <RouterLink v-if="router" :to="to"><slot/></RouterLink>
  <a v-else :href="to"><slot/></a>
</template>

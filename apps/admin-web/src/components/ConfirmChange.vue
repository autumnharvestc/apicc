<script setup lang="ts">
import { Modal, Button } from "ant-design-vue";
import { useI18n } from "vue-i18n";

defineProps<{ action: string; prompt: string; testId: string }>();
const emit = defineEmits<{ confirm: []; cancel: [] }>();
const { t } = useI18n();
</script>
<template>
  <Modal open centered :title="action" @cancel="emit('cancel')">
    <p class="prompt">{{ prompt }}</p>
    <template #footer>
      <Button :data-testid="testId + '-cancel'" @click="emit('cancel')">{{ t('common.cancel') }}</Button>
      <Button type="primary" danger :data-testid="testId + '-confirm'" @click="emit('confirm')">{{ action }}</Button>
    </template>
  </Modal>
</template>
<style scoped>
.prompt { overflow-wrap: anywhere; }
</style>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Button as AButton, Input as AInput, Modal as AModal } from 'ant-design-vue';
import { useI18n } from 'vue-i18n';
import type { DebugResult } from '@apitern/core';
import { addressError } from '../lib/requestAddress.js';
import { sentSource, type RequestSource } from '../stores/requestCapture.js';

const props = defineProps<{
  subject: string;
  name: string;
  current: RequestSource;
  result?: DebugResult | null;
  disabled?: boolean;
  save: (name: string, source: RequestSource) => Promise<void>;
}>();
const { locale, t } = useI18n();
const zh = computed(() => locale.value.startsWith('zh'));
const open = ref(false), busy = ref(false), name = ref(''), useSent = ref(false), error = ref(false);
const sent = computed(() => sentSource(props.result));
const distinct = computed(() => sent.value && JSON.stringify(sent.value) !== JSON.stringify(props.current));
const invalid = computed(() => !!addressError(useSent.value ? sent.value?.request : props.current.request));
const title = computed(() => zh.value ? '保存为用例' : 'Save as case');
let intent = 0;
watch(() => [props.subject, props.result?.runId], () => { intent++; open.value = false; busy.value = false; }, {flush:'sync'});
function start() {
  name.value = props.name;
  useSent.value = !!sent.value;
  error.value = false;
  open.value = true;
}
async function submit() {
  const source = useSent.value ? sent.value : props.current;
  if (invalid.value || !source || !open.value || !name.value.trim() || props.disabled || busy.value) return;
  const current = ++intent;
  error.value = false;
  busy.value = true;
  try {
    await props.save(name.value.trim(), JSON.parse(JSON.stringify(source)));
    if (intent === current) open.value = false;
  } catch {
    if (intent === current) error.value = true;
  } finally {
    if (intent === current) busy.value = false;
  }
}
</script>

<template>
  <button type="button" class="capture" data-testid="capture-case" :disabled="disabled || busy" @click="start">{{ title }}</button>
  <a-modal :open="open" :title="title" :closable="!busy" :keyboard="!busy" :mask-closable="!busy" @cancel="open = false">
    <label>{{ zh ? '用例名称' : 'Case name' }}
      <a-input data-testid="capture-name" v-model:value="name" :disabled="busy" @press-enter="submit" />
    </label>
    <div class="sources">
      <label v-if="distinct"><input type="radio" data-testid="capture-sent" :disabled="busy" :checked="useSent" @change="useSent = true" />
        {{ zh ? '所选结果的请求' : 'Request from selected result' }}</label>
      <label v-if="distinct"><input type="radio" data-testid="capture-draft" :disabled="busy" :checked="!useSent" @change="useSent = false" />
        {{ zh ? '当前草稿' : 'Current draft' }}</label>
      <span v-else>{{ sent ? (zh ? '所选结果的请求' : 'Request from selected result') : (zh ? '当前草稿' : 'Current draft') }}</span>
    </div>
    <p v-if="result && !sent" role="status">{{ zh ? '本次结果没有完整可复制的请求，请核对当前草稿。' : 'This result has no complete request. Review the current draft.' }}</p>
    <p v-if="invalid" role="alert">{{ zh ? '请先修正所选请求的地址。' : 'Correct the selected request address first.' }}</p>
    <p v-if="error" role="alert">{{ zh ? '用例未保存。请核对请求协议、写入权限和项目版本。' : 'Case not saved. Check protocol, permissions and project version.' }}</p>
    <template #footer>
      <a-button :disabled="busy" @click="open = false">{{ t('common.cancel') }}</a-button>
      <a-button data-testid="capture-submit" type="primary" :disabled="disabled || invalid || !name.trim()" :loading="busy" @click="submit">{{ t('editor.save') }}</a-button>
    </template>
  </a-modal>
</template>
<style scoped>
.capture { color: var(--accent); font: inherit; font-size: 12px; background: transparent; border: 0; white-space: nowrap; cursor: pointer; }
.capture:disabled { opacity: .55; cursor: not-allowed; }
.sources { display:flex; gap:16px; margin:16px 0; flex-wrap:wrap; }
[role=alert] { color:var(--fail); }
</style>

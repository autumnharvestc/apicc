<script setup lang="ts">
import { onBeforeUnmount, ref, shallowRef, toRaw, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Popover as APopover } from "ant-design-vue";
import { UpOutlined } from "@ant-design/icons-vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import type { DraftLink } from "../stores/navigation.js";
const props = defineProps<{ items: DraftLink[]; owner: object }>();
const emit = defineEmits<{ visit: [item: DraftLink]; discard: [item: DraftLink] }>();
const { t } = useI18n();
const opened = ref(false);
const target = shallowRef<DraftLink>();
const stale = ref(false);
let stop: (() => void) | undefined;
function cancel() {
  stop?.();
  stop = undefined;
  target.value = undefined;
}
function ask(item: DraftLink) {
  close();
  cancel();
  stale.value = false;
  target.value = item;
  stop = watch([() => props.items.find(entry => entry.key === item.key), () => item.discardState?.()], () => {
    stale.value = true;
    cancel();
  }, { deep: true, flush: "sync" });
}
onBeforeUnmount(cancel);
const trigger = ref<HTMLButtonElement>();
watch(() => props.owner, () => { cancel(); stale.value = false; opened.value = false; }, { flush: "sync" });
function close() { opened.value = false; trigger.value?.focus(); }
function discard() {
  const item = target.value;
  cancel();
  if (item && !item.blocked && props.items.some(current => toRaw(current) === toRaw(item))) emit("discard", item);
}
</script>
<template>
  <div class="drafts">
    <a-popover v-model:open="opened" placement="topRight" trigger="click" :arrow="false">
      <template #content>
        <section class="draft-list" data-testid="nav-drafts" @keydown.esc.stop="close">
          <header>{{ t('nav.unsaved') }}</header>
          <div v-for="item of items" :key="item.key" class="draft-row">
            <button type="button" class="name" :title="item.place.title" @click="close(); emit('visit',item)">
              <span>{{ item.place.title }}</span>
              <small>{{ item.status || t('nav.' + (item.place.pane || item.place.view)) }}</small>
            </button>
            <button v-if="item.discard" :disabled="item.blocked" class="discard" type="button"
              @click="ask(item)">{{ t("common.discardChanges") }}</button>
          </div>
        </section>
      </template>
      <button ref="trigger" data-testid="nav-dirty" type="button" :aria-expanded="opened">
        <i />{{ t("nav.count", { n: items.length }) }}<UpOutlined />
      </button>
    </a-popover>
    <span v-if="stale" role="status"><button type="button" @click="stale=false; opened=true">{{ t('nav.discardStale') }}</button></span>
    <ConfirmDialog :open="!!target" :title="t('common.discardChanges')" danger
      :confirm-text="t('common.discardChanges')" @cancel="cancel" @confirm="discard">
      {{ t("nav.discard", { name: target?.place.title }) }}
    </ConfirmDialog>
  </div>
</template>
<style scoped>
.drafts { margin-inline-start:auto; flex:none }
.draft-list { width:min(328px,76vw); max-height:54vh; overflow:auto }
header { font-size:12px; opacity:.76; padding:0 8px 5px }
button { display:flex; align-items:center; justify-content:flex-start; color:inherit; font:inherit; cursor:pointer; border:none; padding:5px 8px; gap:7px; background:transparent; border-radius:6px }
button:enabled:hover { background:var(--hover) }
button:disabled { opacity:.4; cursor:default }
.draft-row { display:flex; align-items:center; gap:6px; padding:2px 0 }
.name { min-width:0; flex:1; font-size:13px; align-items:flex-start; flex-direction:column; gap:2px }
.name span { max-width:100%; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
small { opacity:.72 }
.discard { font-size:12px; color:var(--danger,#cf3846); flex:none }
i { width:7px; height:7px; flex:none; border-radius:50%; background:#de8512 }
</style>

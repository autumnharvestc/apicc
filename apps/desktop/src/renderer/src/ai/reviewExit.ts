import { computed, inject, provide, shallowReactive, watch, type InjectionKey, type Ref } from "vue";

// Review edits live in a transient dialog until the user explicitly adopts them.
// Never include the model input, suggestions, or draft itself in the quit list.
const pendingKey: InjectionKey<Set<symbol>> = Symbol("unsaved-ai-reviews");

export function provideReviewExitGuard() {
  const pending = shallowReactive(new Set<symbol>());
  provide(pendingKey, pending);
  return computed(() => pending.size > 0);
}

export function trackPlanReviewChanges(changed: Readonly<Ref<boolean>>) {
  const pending = inject(pendingKey, null);
  if (!pending) return;
  const editor = Symbol();
  watch(changed, (dirty, _, cleanup) => {
    if (!dirty) return;
    pending.add(editor);
    cleanup(() => { pending.delete(editor); });
  }, { immediate: true, flush: "sync" });
}

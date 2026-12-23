// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import StressOverlay from "../../../src/renderer/src/components/StressOverlay.vue";
import StressPolicyDialog from "../../../src/renderer/src/components/StressPolicyDialog.vue";
import StressPlanTransfer from "../../../src/renderer/src/components/StressPlanTransfer.vue";

enableAutoUnmount(afterEach);
const locked = ref(false);
const global = { plugins: [createI18nInstance().i18n], provide: { projectSessionLocked: locked } };
afterEach(() => { locked.value = false; });

it("A02-6 releases the native modal layer for sign-in and restores a still active preview", async () => {
  const view = mount(StressOverlay, { props: { title: "Run preview" }, global });
  await nextTick();
  const panel = view.get("dialog").element as HTMLDialogElement;
  expect(panel.open).toBe(true);
  locked.value = true; await nextTick();
  expect(panel.open).toBe(false);
  locked.value = false; await nextTick();
  expect(panel.open).toBe(true);
  locked.value = true; await view.setProps({ visible: false });
  locked.value = false; await nextTick();
  expect(panel.open).toBe(false);
});

it("A02-6 keeps stress policy and late import dialogs out of the way while locked", async () => {
  locked.value = true;
  const policy = mount(StressPolicyDialog, { props: { save: vi.fn() }, global });
  const transfer = mount(StressPlanTransfer, { props: {
    mode: "online", revision: "1", targets: [], plans: [], envs: [], disabled: false, save: vi.fn(),
  }, global });
  const input = transfer.get("input[type=file]");
  Object.defineProperty(input.element, "files", { value: [{ size: 1, text: async () => "!" }] });
  await input.trigger("change"); await flushPromises();
  const dialogs = [policy.get("dialog").element, transfer.get("dialog").element] as HTMLDialogElement[];
  expect(dialogs.map(item => item.open)).toEqual([false, false]);
  locked.value = false; await nextTick();
  expect(dialogs.map(item => item.open)).toEqual([true, true]);
});

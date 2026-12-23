// @vitest-environment jsdom
import { mount, flushPromises } from "@vue/test-utils";
import { reactive } from "vue";
import { expect, it, vi } from "vitest";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import PendingApiSave from "../../../src/renderer/src/components/PendingApiSave.vue";
import type { InterruptedSave, RecoveryAction } from "../../../src/shared/saveRecovery.js";
import { IDS, makeWorkspace, projectOne } from "../../main/helpers/contract-assets.js";

function fixture(matched: boolean) {
  const target = { collectionId: IDS.collectionOne, folderIds: [], apiId: IDS.sharedApi };
  const scope = { kind: "online" as const, target, projectId: IDS.projectOne,
    context: { serverId: "https://example.test/api/v1", ownerId: "7", scope: { workspaceId: "8", groupId: "9", projectId: "10" } } };
  const baseline = projectOne(makeWorkspace()).collections[0]!.apis[0]!;
  const submitted = structuredClone(baseline);
  submitted.contract.request.path = "/interrupted";
  const latest = structuredClone(matched ? submitted : baseline);
  latest.contract.metadata.name = "Other writer";
  const record: InterruptedSave = { id: crypto.randomUUID(), unit: "request", matched, baseline, submitted, latest };
  const apiSaveRecovery = vi.fn(async (input: RecoveryAction) => input.forget ? [] : [record]);
  const editor = reactive({ api: structuredClone(latest), snapshot: JSON.stringify(latest) });
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  const wrapper = mount(PendingApiSave, { props: { scope, editor, api: { apiSaveRecovery }, cases: false, dirty: () => false }, global: { plugins: [i18n] } });
  return { wrapper, editor, apiSaveRecovery, record, scope };
}

it("checks a completed interrupted save once and never resends or discards it on opening", async () => {
  const { wrapper, apiSaveRecovery, record, scope } = fixture(true);
  try {
    await flushPromises();
    expect(wrapper.text()).toContain("已包含");
    expect(wrapper.find('[data-testid="draft-conflict-review"]').exists()).toBe(false);
    expect(apiSaveRecovery).toHaveBeenCalledTimes(1);
    expect(apiSaveRecovery).toHaveBeenCalledWith({ scope });
    await wrapper.get('[data-testid="interrupted-dismiss"]').trigger("click");
    await flushPromises();
    expect(apiSaveRecovery).toHaveBeenLastCalledWith({ scope, forget: record.id });
    expect(wrapper.text()).toBe("");
  } finally { wrapper.unmount(); }
});

it("offers a selective draft restore only after fresh verification, without overwriting an unrelated edit", async () => {
  const { wrapper, editor, apiSaveRecovery, record } = fixture(false);
  try {
    await flushPromises();
    expect(wrapper.text()).toContain("保存中断");
    expect(editor.api).toEqual(record.latest);
    await wrapper.setProps({ dirty: () => true });
    expect(wrapper.find('[data-testid="draft-conflict-review"]').exists()).toBe(false);
    await wrapper.setProps({ dirty: () => false });
    await wrapper.get('[data-testid="draft-conflict-review"]').trigger("click");
    await flushPromises();
    expect(document.body.textContent).toContain("/interrupted");
    document.querySelector<HTMLInputElement>('.ant-modal input[type="checkbox"]')!.click();
    await flushPromises();
    document.querySelector<HTMLButtonElement>('[data-testid="draft-conflict-apply"]')!.click();
    await flushPromises();
    expect(editor.api.contract.request.path).toBe("/interrupted");
    expect(editor.api.contract.metadata.name).toBe("Other writer");
    expect(JSON.parse(editor.snapshot)).toEqual(record.latest);
    expect(apiSaveRecovery).toHaveBeenCalledTimes(1);
  } finally { wrapper.unmount(); }
});

// @vitest-environment jsdom
import {afterEach,expect,it,vi} from "vitest";
import {enableAutoUnmount,flushPromises,mount} from "@vue/test-utils";
import {createAdminI18n} from "../../src/i18n/index.js";
import FactorPanel from "../../src/components/FactorPanel.vue";

enableAutoUnmount(afterEach);
it("hides setup material immediately and requires a confirmed read before starting again",async()=>{
  const start=vi.fn(async()=>({secret:"X".repeat(32),attemptId:"first"}));
  const cancel=vi.fn(async()=>{throw Error("no receipt");});
  const pending=vi.fn(async()=>"").mockResolvedValueOnce("").mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce("first").mockResolvedValueOnce("");
  const { i18n }=createAdminI18n();
  i18n.global.locale.value="en";
  const panel=mount(FactorPanel,{props:{start,cancel,pending,confirm:vi.fn()},
    global:{plugins:[i18n]}});
  await flushPromises();
  expect(panel.text()).toContain("Current or temporary password");
  await panel.get("input").setValue("test password");
  await panel.get("form").trigger("submit"); await flushPromises();
  expect(panel.text()).toContain("X".repeat(32));
  await panel.get("[data-testid=factor-cancel]").trigger("click");
  expect(panel.text()).not.toContain("X".repeat(32));
  await flushPromises();
  expect(cancel).toHaveBeenCalledWith("first");
  expect(panel.text()).toContain("could not be checked");
  await panel.get("form").trigger("submit");
  expect(start).toHaveBeenCalledTimes(1);
  await panel.get("[data-testid=factor-check]").trigger("click"); await flushPromises();
  expect(panel.text()).toContain("still pending");
  await panel.get("[data-testid=factor-cancel]").trigger("click"); await flushPromises();
  expect(panel.text()).toContain("No setup is pending");
  expect(panel.find("[data-testid=factor-apply]").exists()).toBe(true);
  await panel.get("input").setValue("test password");
  await panel.get("form").trigger("submit"); await flushPromises();
  expect(start).toHaveBeenCalledTimes(2);
  expect(panel.text()).toContain("X".repeat(32));
  expect(panel.text()).not.toContain("No setup is pending");
});

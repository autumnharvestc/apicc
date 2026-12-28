// @vitest-environment jsdom
import { mount, flushPromises } from "@vue/test-utils";
import { it, expect, vi } from "vitest";
import MemberTarget from "../../../src/renderer/src/components/online/MemberTarget.vue";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";

it("checks a pasted member URL against current identity and requires a second action before reading", async () => {
  const api = { onlineCollaboration: vi.fn(async () => ({ stage:"denied" })), onlineExecution: vi.fn(), projectRevision: vi.fn() };
  const context = { serverId:"https://control.test/api/v1", ownerId:"5", scope:{workspaceId:"1",groupId:"22",projectId:"2"} };
  const {i18n} = createI18nInstance();
  const view = mount(MemberTarget, {props:{api:api as never,context,blocked:false},global:{plugins:[i18n],stubs:{
    AModal:{template:"<div><slot/></div>"}, AButton:{template:"<button><slot/></button>"}
  }}});
  const url = "apicc://member/copy/1/2/41/5/" + "a".repeat(64) + "?server=https%3A%2F%2Fcontrol.test";
  view.vm.pasteLink(); await flushPromises();
  await view.get("#member-url").setValue(url + "&untrusted=1");
  await view.get("form").trigger("submit");
  expect(view.find('[role="alert"]').exists()).toBe(true);
  await view.get("#member-url").setValue(url); await view.get("form").trigger("submit");
  expect(view.get('[data-testid="member-target"]').text()).toContain("#41");
  expect(api.onlineCollaboration).not.toHaveBeenCalled();
  await view.setProps({context:{...context,ownerId:"7"}});
  expect(view.find('[data-testid="member-open"]').exists()).toBe(false);
  await view.setProps({context});
  await view.get('[data-testid="member-open"]').trigger("click"); await flushPromises();
  expect(api.onlineCollaboration).toHaveBeenCalledExactlyOnceWith({operation:"read-publication",context,input:{publicationId:"41"}});
  expect(view.find('[data-testid="member-destination"]').exists()).toBe(false);
  expect(api.onlineExecution).not.toHaveBeenCalled();
  view.unmount();
});

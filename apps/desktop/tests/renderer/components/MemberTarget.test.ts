// @vitest-environment jsdom
import { mount, flushPromises } from "@vue/test-utils";
import { it, expect, vi } from "vitest";
import MemberTarget from "../../../src/renderer/src/components/online/MemberTarget.vue";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";

it.each(["apitern","apicc"])("checks a pasted %s member URL against current identity and requires a second action before reading", async scheme => {
  const api = { onlineCollaboration: vi.fn(async () => ({ stage:"denied" })), onlineExecution: vi.fn(), projectRevision: vi.fn() };
  const context = { serverId:"https://control.test/api/v1", ownerId:"5", scope:{workspaceId:"1",groupId:"22",projectId:"2"} };
  const {i18n} = createI18nInstance();
  const view = mount(MemberTarget, {props:{api:api as never,context,blocked:false},global:{plugins:[i18n],stubs:{
    AModal:{template:"<div><slot/></div>"}, AButton:{template:"<button><slot/></button>"}
  }}});
  const url = scheme + "://member/copy/1/2/41/5/" + "a".repeat(64) + "?server=https%3A%2F%2Fcontrol.test";
  view.vm.pasteLink(); await flushPromises();
  expect(view.get("#member-url").attributes("placeholder")).toBe("apitern://member/…");
  await view.get("#member-url").setValue(url + "&untrusted=1");
  await view.get("form").trigger("submit");
  expect(view.find('[role="alert"]').exists()).toBe(true);
  await view.get("#member-url").setValue(url); await view.get("form").trigger("submit");
  expect(view.get('[data-testid="member-target"]').text()).toContain("#41");
  expect(api.onlineCollaboration).not.toHaveBeenCalled();
  for (const other of [{...context,ownerId:"7"},{...context,serverId:"https://other.test/api/v1"},
    {...context,scope:{...context.scope,workspaceId:"7"}},{...context,scope:{...context.scope,projectId:"7"}}]) {
    await view.setProps({context:other});
    expect(view.find('[data-testid="member-open"]').exists()).toBe(false);
  }
  await view.setProps({context,blocked:true});
  expect(view.find('[data-testid="member-open"]').exists()).toBe(false);
  expect(api.onlineCollaboration).not.toHaveBeenCalled();
  await view.setProps({blocked:false});
  await view.get('[data-testid="member-open"]').trigger("click"); await flushPromises();
  expect(api.onlineCollaboration).toHaveBeenCalledExactlyOnceWith({operation:"read-publication",context,input:{publicationId:"41"}});
  expect(view.find('[data-testid="member-destination"]').exists()).toBe(false);
  expect(api.onlineExecution).not.toHaveBeenCalled();
  expect(api.projectRevision).not.toHaveBeenCalled();
  view.unmount();
});

it.each(["apitern","apicc"])("requires confirmation and rejects a mismatched publication digest from a %s launch", async scheme => {
  let receive!: (url: string) => void;
  const stop = vi.fn();
  const api = {
    onMemberTarget(listener: typeof receive) { receive = listener; return stop; },
    onlineCollaboration: vi.fn(async () => ({stage:"publication",publication:{
      id:"41", digest:"b".repeat(64), kind:"document", source:{kind:"document"}, artifact:{}
    }})),
    onlineExecution: vi.fn(), projectRevision: vi.fn()
  };
  const context = {serverId:"https://control.test/api/v1",ownerId:"5",scope:{workspaceId:"1",groupId:"22",projectId:"2"}};
  const {i18n} = createI18nInstance();
  const view = mount(MemberTarget, {props:{api:api as never,context,blocked:false},global:{plugins:[i18n],stubs:{
    AModal:{template:"<div><slot/></div>"}, AButton:{template:"<button><slot/></button>"}
  }}});
  const url = scheme + "://member/current/1/2/41/5/" + "a".repeat(64) + "?server=https%3A%2F%2Fcontrol.test";
  receive(url + "#untrusted"); await flushPromises();
  expect(view.find('[data-testid="member-target"]').exists()).toBe(false);
  receive(url); await flushPromises();
  expect(api.onlineCollaboration).not.toHaveBeenCalled();
  await view.get('[data-testid="member-open"]').trigger("click"); await flushPromises();
  expect(api.onlineCollaboration).toHaveBeenCalledExactlyOnceWith({operation:"read-publication",context,input:{publicationId:"41"}});
  expect(view.find('[data-testid="member-destination"]').exists()).toBe(false);
  expect(api.projectRevision).not.toHaveBeenCalled();
  expect(api.onlineExecution).not.toHaveBeenCalled();
  view.unmount();
  expect(stop).toHaveBeenCalledTimes(1);
});

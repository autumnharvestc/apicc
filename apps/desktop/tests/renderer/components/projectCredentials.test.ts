// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import CredentialEditor from "../../../src/renderer/src/components/CredentialEditor.vue";
import { mountSyncPanel, onlineScope } from "./sync/fixtures.js";

describe("project credential version pinning", () => {
  it("explains the server key prerequisite before saving and strips private IPC details", async () => {
    const api = createMemoryApi(), { i18n } = createI18nInstance();
    api.credentialPut = async () => { throw new Error("private path (credential_unavailable)"); };
    const wrapper = mount(CredentialEditor, { props: {
      api, locator: { workspaceId:"11", groupId:"22", projectId:"33" },
      projectCredential: { refId:"shared", status:"missing", version:"0" },
    }, global: { plugins: [i18n] } });
    try {
      expect(wrapper.text()).toContain("32");
      await wrapper.get("[data-testid=credential-value]").setValue("dummy");
      await wrapper.get("[data-testid=credential-save]").trigger("click");
      await flushPromises();
      expect(wrapper.get("[data-testid=credential-error]").text()).toMatch(/主密钥|master key/i);
      expect(wrapper.text()).not.toContain("private path");
      expect(wrapper.find("[data-testid=credential-saved]").exists()).toBe(false);
    } finally { wrapper.unmount(); }
  });
  it.each(["save", "remove"])("requires an explicit refresh after stale %s and never retries automatically", async action => {
    const api = createMemoryApi(), { i18n } = createI18nInstance();
    const ref = { id: "shared", policy: "test-auto" as const };
    const locator = { workspaceId: "11", groupId: "22", projectId: "33" };
    const writes: unknown[] = [];
    let version = "1";
    api.credentialStatus = async () => ({ ok: true, status: "available", version });
    api.credentialPut = api.credentialRemove = async input => {
      writes.push(input);
      return writes.length === 1 ? { ok: false, error: { code: "CREDENTIAL_VERSION_CONFLICT", message: "private", refId: ref.id } } : { ok: true };
    };
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const wrapper = mount(CredentialEditor, { props: { api, locator, auth: { kind: "bearer", token: ref } }, global: { plugins: [i18n] } });
    try {
      await flushPromises();
      version = "2";
      const submit = async () => {
        if (action === "save") await wrapper.get("[data-testid=credential-value]").setValue("new value");
        await wrapper.get("[data-testid=credential-" + action + "]").trigger("click");
        await flushPromises();
      };
      await submit();
      expect(writes).toEqual([expect.objectContaining({ expectedVersion: "1" })]);
      expect(wrapper.text()).not.toContain("private");
      expect(wrapper.get("[data-testid=credential-" + action + "]").attributes("disabled")).toBeDefined();
      await wrapper.get("[data-testid=credential-reload]").trigger("click");
      await flushPromises();
      expect(writes).toHaveLength(1);
      expect(wrapper.get("[data-testid=credential-status]").text()).toContain("2");
      confirm.mockReturnValueOnce(false);
      await submit();
      expect(writes).toHaveLength(1);
      await submit();
      expect(writes[1]).toMatchObject({ expectedVersion: "2" });
    } finally { wrapper.unmount(); confirm.mockRestore(); }
  });
  it("pins the source credential while the surrounding list refreshes", async () => {
    const api = createMemoryApi(), writes: unknown[] = [];
    api.onlineExecution = async input => { writes.push(input); return { ok: false, error: { code: "CREDENTIAL_VERSION_CONFLICT", refId: "owned-auth", message: "private" } }; };
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const f = await mountSyncPanel("en", { api });
    try {
      f.store.activate(onlineScope); await f.store.load(); await f.flush();
      await f.wrapper.get("[data-testid=sync-edit-source]").trigger("click");
      const setup = f.wrapper.get(".sync-material-setup");
      await setup.get("input[type=password]").setValue("owned credential");
      f.store.materials = [{ refId: "owned-auth", status: "available", version: "3", kind: "credential" }];
      await f.flush();
      await setup.get("button").trigger("click"); await f.flush();
      expect(writes).toEqual([expect.objectContaining({ expectedVersion: "2" })]);
      expect(setup.get("input[type=password]").element).toHaveProperty("value", "");
      expect(f.wrapper.text()).toContain("changed");
      expect(f.wrapper.text()).not.toContain("private");
    } finally { f.unmount(); confirm.mockRestore(); }
  });
});

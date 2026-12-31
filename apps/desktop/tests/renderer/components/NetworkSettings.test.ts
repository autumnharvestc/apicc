// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import NetworkSettings from "../../../src/renderer/src/components/NetworkSettings.vue";
import { contractAssetFixture } from "../helpers/contract-assets.js";

enableAutoUnmount(afterEach);

describe("NetworkSettings", () => {
  it("saves a project/environment selection and keeps secret import as a separate host outcome", async () => {
    const fixture = await contractAssetFixture();
    await fixture.api.envCreate({ locator: fixture.projectLocator, name: "dev", variables: {}, baseUrls: {} });
    const { i18n } = createI18nInstance();
    i18n.global.locale.value = "en";
    const wrapper = mount(NetworkSettings, {
      props: { api: fixture.api, locator: fixture.projectLocator, readOnly: false },
      global: { plugins: [i18n] },
    });
    await flushPromises();

    expect(wrapper.find('[data-testid=network-changes]').exists()).toBe(false);
    expect(wrapper.find('[data-testid=network-profile-name]').exists()).toBe(false);
    await wrapper.get('[data-testid=network-new]').trigger('click');
    const initial = await fixture.api.networkProfilesGet(fixture.projectLocator);
    const environment = initial.environments[0]!;
    await wrapper.get('[data-testid="network-scope"]').setValue(environment.id);
    await wrapper.get('[data-testid="network-profile-name"]').setValue("Local proxy");
    await wrapper.get('[data-testid="network-profile-kind"]').setValue("proxy");
    await wrapper.get('[data-testid="network-proxy-url"]').setValue("http://127.0.0.1:8080");
    await wrapper.get('[data-testid="network-proxy-username"]').setValue("proxy-user");
    await wrapper.get('[data-testid="network-proxy-password-ref"]').setValue("proxy-password");
    await wrapper.get('[data-testid="network-proxy-password"]').setValue("synthetic-password");
    await wrapper.get('[data-testid="network-target-origin"]').setValue("https://api.example.test");
    await wrapper.get('[data-testid="network-ca-paths"]').setValue("C:\\owned\\ca.pem");
    await wrapper.get('[data-testid="network-client-cert-paths"]').setValue("C:\\owned\\client.pem");
    await wrapper.get('[data-testid="network-client-key-ref"]').setValue("client-key");
    await wrapper.get('[data-testid="network-client-passphrase-ref"]').setValue("client-key-passphrase");
    await wrapper.get('[data-testid="network-client-passphrase"]').setValue("synthetic-passphrase");
    await wrapper.get('[data-testid="network-target-verify"]').setValue(false);
    await wrapper.get('[data-testid="network-proxy-password-save"]').trigger("click");
    expect(wrapper.get('[data-testid=network-confirm]').text()).not.toBe("");
    await wrapper.get('[data-testid=network-confirm-yes]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="network-passphrase-save"]').trigger("click");
    expect(wrapper.get('[data-testid=network-confirm]').text()).not.toBe("");
    await wrapper.get('[data-testid=network-confirm-yes]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="network-form-secret-result"]').text()).toContain("saved");
    await wrapper.get('[data-testid="network-profile-add"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="network-verification-warning"]').exists()).toBe(true);

    const profileId=wrapper.get<HTMLSelectElement>('[data-testid=network-profile-select]').element.value;
    await wrapper.get('[data-testid="network-scope"]').setValue("");
    expect(wrapper.get<HTMLSelectElement>('[data-testid=network-selection]').element.value).toBe("direct");
    await wrapper.get('[data-testid="network-scope"]').setValue(environment.id);
    expect(wrapper.get<HTMLSelectElement>('[data-testid=network-profile-select]').element.value).toBe(profileId);
    expect(wrapper.get('[data-testid=network-delete]').attributes("disabled")).toBeDefined();
    await wrapper.get('[data-testid=network-copy]').trigger("click");
    expect(wrapper.findAll('[data-testid=network-delete]')).toHaveLength(2);
    const copy=JSON.parse(wrapper.get<HTMLTextAreaElement>('[data-testid=network-profiles-json]').element.value)[1];
    expect(JSON.stringify(copy)).not.toMatch(/proxy-password|proxy-user|client-key|client.pem/);
    await wrapper.findAll('[data-testid=network-delete]')[1]!.trigger("click");
    await wrapper.get('[data-testid=network-confirm-no]').trigger('click');
    expect(wrapper.findAll('[data-testid=network-delete]')).toHaveLength(2);
    await wrapper.findAll('[data-testid=network-delete]')[1]!.trigger('click');
    await wrapper.get('[data-testid=network-confirm-yes]').trigger('click');
    await wrapper.get('[data-testid=network-edit]').trigger("click");
    expect(wrapper.get<HTMLInputElement>('[data-testid=network-profile-name]').element.value).toBe("Local proxy");
    await wrapper.get('[data-testid=network-profile-add]').trigger("click");
    await wrapper.get('[data-testid=network-check]').trigger("click");
    await flushPromises();
    expect(wrapper.get('[data-testid=network-config-result]').text()).toContain('Local proxy');
    expect(wrapper.get('[data-testid=network-config-result]').classes()).toContain('tone-ok');
    const originalGet = fixture.api.networkProfilesGet.bind(fixture.api);
    const originalSave = fixture.api.networkProfilesSave.bind(fixture.api);
    const saveRevisions: string[] = [];
    const refreshFlags: boolean[] = [];
    let failNextRefresh = false;
    fixture.api.networkProfilesGet = async (locator) => {
      refreshFlags.push(failNextRefresh);
      if (failNextRefresh) {
        failNextRefresh = false;
        throw new Error("synthetic status refresh failure");
      }
      return originalGet(locator);
    };
    fixture.api.networkProfilesSave = async (input) => {
      saveRevisions.push(input.revision);
      const result = await originalSave(input);
      failNextRefresh = saveRevisions.length === 1;
      return result;
    };

    await wrapper.get('[data-testid="network-save"]').trigger("click");
    await flushPromises();
    expect(saveRevisions).toHaveLength(1);
    expect(refreshFlags.at(-1)).toBe(true);
    expect(wrapper.get('[data-testid="network-config-result"]').text()).toContain("saved");
    expect(wrapper.get('[data-testid="network-config-result"]').text()).toContain("status could not be refreshed");

    await wrapper.get('[data-testid="network-save"]').trigger("click");
    await flushPromises();
    expect(saveRevisions).toHaveLength(2);
    expect(saveRevisions[1]).not.toBe(saveRevisions[0]);
    expect(wrapper.text()).toContain("Credential available");

    const saved = await fixture.api.networkProfilesGet(fixture.projectLocator);
    expect(saved.configuration.profiles).toMatchObject([{
      name: "Local proxy",
      kind: "proxy",
      proxyUrl: "http://127.0.0.1:8080",
      username: "proxy-user",
      passwordRef: { id: "proxy-password", policy: "test-auto" },
      targetTlsBindings: [{
        origin: "https://api.example.test",
        tls: {
          verify: false,
          caCertificatePaths: ["C:\\owned\\ca.pem"],
          clientCertificatePaths: ["C:\\owned\\client.pem"],
          clientPrivateKeyRef: { id: "client-key", policy: "test-auto" },
          clientKeyPassphraseRef: { id: "client-key-passphrase", policy: "test-auto" },
        },
      }],
    }]);
    expect(saved.configuration.environmentSelections).toEqual([{ environmentId: environment.id, selection: { kind: "profile", profileId: saved.configuration.profiles[0]!.id } }]);
    expect(wrapper.get('[data-testid="network-config-result"]').text()).toContain("saved");
    expect(saved.secretStatuses).toEqual(expect.arrayContaining([
      { ref: { id: "proxy-password", policy: "test-auto" }, status: "available" },
      { ref: { id: "client-key-passphrase", policy: "test-auto" }, status: "available" },
    ]));
    await wrapper.get('[data-testid="network-secret-ref"]').setValue("synthetic-key-ref");
    const importLocales: Array<string | undefined> = [];
    const originalImport = fixture.api.networkSecretImport.bind(fixture.api);
    fixture.api.networkSecretImport = async (input) => {
      importLocales.push(input.locale);
      return originalImport(input);
    };
    await wrapper.get('[data-testid="network-secret-import"]').trigger("click");
    expect(wrapper.get('[data-testid=network-confirm]').text()).not.toBe("");
    await wrapper.get('[data-testid=network-confirm-yes]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="network-secret-result"]').text()).toContain("cancelled");
    expect(importLocales).toEqual(["en"]);
    expect(wrapper.get('[data-testid="network-config-result"]').text()).toContain("saved");

    fixture.api.networkSecretImport = async () => {
      failNextRefresh = true;
      return { outcome: "saved", status: "available" };
    };
    await wrapper.get('[data-testid="network-secret-import"]').trigger("click");
    expect(wrapper.get('[data-testid=network-confirm]').text()).not.toBe("");
    await wrapper.get('[data-testid=network-confirm-yes]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="network-secret-result"]').text()).toContain("saved");
    expect(wrapper.get('[data-testid="network-secret-result"]').text()).toContain("status could not be refreshed");
    const advanced=wrapper.get<HTMLTextAreaElement>('[data-testid=network-profiles-json]');
    const unchanged=advanced.element.value;
    for(const [before,after] of [
      ["http://127.0.0.1:8080","https://other-proxy.example.test"],
      ["https://api.example.test","https://different.example.test"],
    ] as const){
      await advanced.setValue(unchanged.replace(before,after));
      await wrapper.get('[data-testid=network-save]').trigger("click");
      await flushPromises();
      expect(wrapper.get('[data-testid=network-config-result]').text()).toContain(i18n.global.t("quality.newCredential"));
      expect(saveRevisions).toHaveLength(2);
    }
    await advanced.setValue(unchanged);
  });
});

it.each(['zh-CN', 'en'] as const)('P3h projects network drafts without hiding invalid configuration in %s', async locale => {
  const fixture = await contractAssetFixture(); const { i18n } = createI18nInstance(); i18n.global.locale.value = locale;
  const wrapper = mount(NetworkSettings, { props: { api: fixture.api, locator: fixture.projectLocator, readOnly: false }, global: { plugins: [i18n] } });
  await flushPromises();
  const profiles = [{ id: 'direct-1', name: 'Long synthetic profile', kind: 'direct', targetTlsBindings: [{ origin: 'https://api.example.test', tls: { verify: false, caCertificatePaths: [], clientCertificatePaths: [] } }] }];
  await wrapper.get('[data-testid="network-profiles-json"]').setValue(JSON.stringify(profiles));
  expect(wrapper.get('[data-testid="network-profile-summary"]').text()).toContain('Long synthetic profile');
  expect(wrapper.get('[data-testid="network-profile-summary"]').text()).toContain('https://api.example.test');
  expect(wrapper.get('[data-testid="network-profile-summary"]').text()).toContain(locale === 'en' ? 'Disabled' : '已关闭');
  expect(wrapper.get('[data-testid="network-advanced"]').attributes('open')).toBeUndefined();
  expect(wrapper.get('[data-testid="network-verification-warning"]').element.closest('details')).toBeNull();
  await wrapper.get('[data-testid="network-profiles-json"]').setValue('{');
  expect(wrapper.find('[data-testid="network-profile-summary"]').exists()).toBe(false);
  expect(wrapper.get('[data-testid="network-profile-invalid"]').element.closest('details')).toBeNull();
  expect((await fixture.api.networkProfilesGet(fixture.projectLocator)).configuration.profiles).toEqual([]);
});

it("refreshes scopes on reopen, preserves drafts and distinguishes inherit from direct",async()=>{
  const f = await contractAssetFixture();
  const props = {api:f.api,locator:f.projectLocator,readOnly:false,open:true};
  const wrapper = mount(NetworkSettings,{props,global:{plugins:[createI18nInstance().i18n]}});
  await flushPromises();
  const scope=wrapper.get('[data-testid=network-scope]');
  await wrapper.setProps({open:false});
  await f.api.envCreate({locator:f.projectLocator,name:"extra",variables:{},baseUrls:{}});
  await wrapper.setProps({open:true});await flushPromises();
  expect(scope.text()).toContain("extra");
  await scope.setValue((await f.api.networkProfilesGet(f.projectLocator)).environments[0]!.id);
  await wrapper.get('[data-testid=network-selection]').setValue("direct");
  expect(wrapper.get('[data-testid=network-changes]').text()).toContain("extra");
  await wrapper.setProps({open:false});await wrapper.setProps({open:true});await flushPromises();
  expect(wrapper.get<HTMLSelectElement>('[data-testid=network-selection]').element.value).toBe("direct");
  await wrapper.get('[data-testid=network-discard]').trigger("click");
  await wrapper.get('[data-testid=network-confirm-no]').trigger('click');
  expect(wrapper.find('[data-testid=network-changes]').exists()).toBe(true);
  await wrapper.get('[data-testid=network-discard]').trigger("click");
  await wrapper.get('[data-testid=network-confirm-yes]').trigger('click');
  await flushPromises();
  expect(wrapper.find('[data-testid=network-changes]').exists()).toBe(false);
  expect(wrapper.get<HTMLSelectElement>('[data-testid=network-selection]').element.value).toBe("inherit");
});


it("network draft stays scoped and confirmation cannot survive a hidden editor or changed reference",async()=>{
  const f = await contractAssetFixture();
  const wrapper = mount(NetworkSettings,{props:{api:f.api,locator:f.projectLocator,readOnly:false,open:true},global:{plugins:[createI18nInstance().i18n]}});
  const get=(id:string)=>wrapper.get('[data-testid=network-'+id+']');
  await flushPromises();
  await get("new").trigger("click");
  await get("profile-name").setValue("Proxy draft");
  await get("proxy-password-ref").setValue("secret");
  await get("proxy-password").setValue("temporary");
  await get("proxy-password-save").trigger("click");
  expect(get("confirm").text()).toContain("secret");
  expect(get("confirm").text()).not.toContain("temporary");
  await wrapper.setProps({open:false}); await wrapper.setProps({open:true}); await flushPromises();
  expect(wrapper.find("[data-testid=network-confirm]").exists()).toBe(false);
  expect(get("proxy-password").element).toHaveProperty("value","");
  expect(get("profile-name").element).toHaveProperty("value","Proxy draft");
  await get("cancel-edit").trigger("click");
  expect(wrapper.find("[data-testid=network-profile-name]").exists()).toBe(false);
  expect((await f.api.networkProfilesGet(f.projectLocator)).configuration.profiles).toHaveLength(0);
});

it("keeps safe network edits across read-only intervals but rejects pending secret writes", async()=>{
  const f=await contractAssetFixture();
  const wrapper=mount(NetworkSettings,{props:{api:f.api,locator:f.projectLocator,readOnly:false,open:true},
    global:{plugins:[createI18nInstance().i18n]}});
  const get=(id:string)=>wrapper.get('[data-testid=network-'+id+']');
  await flushPromises();
  const before=await f.api.networkProfilesGet(f.projectLocator);
  await get("new").trigger("click");
  await get("profile-name").setValue("Retained proxy");
  await get("proxy-url").setValue("https://127.0.0.1:9091");
  await get("proxy-password-ref").setValue("local-secret");
  await get("proxy-password").setValue("local-only-transient");
  await get("proxy-password-save").trigger("click");
  expect(wrapper.find("[data-testid=network-confirm]").exists()).toBe(true);
  await wrapper.setProps({readOnly:true});
  await flushPromises();
  expect(wrapper.find("[data-testid=network-confirm]").exists()).toBe(false);
  expect(get("proxy-password").element).toHaveProperty("value","");
  expect(get("proxy-password-save").attributes("disabled")).toBeDefined();
  expect(get("save").attributes("disabled")).toBeDefined();
  expect(get("secret-import").attributes("disabled")).toBeDefined();
  expect(get("effective").text()).not.toBe("");
  expect(await f.api.networkProfilesGet(f.projectLocator)).toEqual(before);
  await wrapper.setProps({readOnly:false});
  expect(get("profile-name").element).toHaveProperty("value","Retained proxy");
  await get("proxy-password-ref").setValue("");
  await get("profile-add").trigger("click");
  await get("save").trigger("click");
  await flushPromises();
  expect((await f.api.networkProfilesGet(f.projectLocator)).configuration.profiles.map(p=>p.name)).toEqual(["Retained proxy"]);
  wrapper.unmount();
});

it("locates invalid TLS fields and preflight failures, keeps a conflicted draft without raw host diagnostics",async()=>{
  const f = await contractAssetFixture();
  const {i18n}=createI18nInstance();
  i18n.global.locale.value="zh-CN";
  const wrapper=mount(NetworkSettings,{props:{api:f.api,locator:f.projectLocator,readOnly:false},global:{plugins:[i18n]}});
  const item=(id:string)=>wrapper.get('[data-testid="network-'+id+'"]');
  await flushPromises();
  await item("new").trigger("click");
  await item("profile-name").setValue("验收代理");
  await item("target-origin").setValue("https://target.test");
  await item("ca-paths").setValue("private-ca.pem");
  await item("profile-add").trigger("click");
  expect(item("profile-result").text()).toContain("CA");
  expect(item("profile-result").text()).not.toContain("private-ca");
  await item("ca-paths").setValue("/tmp/private-ca.pem");
  await item("profile-add").trigger("click");
  f.api.networkProfilesCheck=async()=>({ok:false,issue:"targetCertificate"});
  await item("check").trigger("click");await flushPromises();
  expect(item("config-result").text()).toContain("目标证书");
  expect(item("config-result").text()).toContain("验收代理");
  expect(item("config-result").classes()).toContain("tone-error");
  f.api.networkProfilesSave=async()=>{throw new Error("NETWORK_REVISION_CONFLICT:private-ca.pem")};
  await item("save").trigger("click");await flushPromises();
  expect(item("config-result").text()).toContain("草稿已保留");
  expect(item("config-result").text()).not.toContain("private-ca");
  expect(item("profile-summary").text()).toContain("验收代理");
  f.api.networkProfilesSave=async()=>{throw new Error("Do not return this path private-ca.pem")};
  await item("save").trigger("click");await flushPromises();
  expect(item("config-result").text()).toContain("无法保存配置");
  expect(item("config-result").text()).not.toContain("private-ca");
  expect((await f.api.networkProfilesGet(f.projectLocator)).configuration.profiles).toHaveLength(0);
});

it("shows the sync source alone as a blocking dependency",async()=>{
  const f=await contractAssetFixture();
  const load=f.api.networkProfilesGet.bind(f.api);
  f.api.networkProfilesGet=async locator=>{
    const saved=await load(locator);
    return {...saved,configuration:{...saved.configuration,profiles:[{
      id:"sync-only",name:"Sync only",kind:"direct",targetTlsBindings:[],
    }]},syncReferences:[{profileId:"sync-only",name:"Order API"}]};
  };
  const wrapper=mount(NetworkSettings,{props:{api:f.api,locator:f.projectLocator,readOnly:false},global:{plugins:[createI18nInstance().i18n]}});
  await flushPromises();
  expect(wrapper.get('[data-testid=network-profile-summary]').text()).toContain("Order API");
  expect(wrapper.get('[data-testid=network-delete]').attributes("disabled")).toBeDefined();
  await wrapper.get('[data-testid=network-profiles-json]').setValue("[]");
  await wrapper.get('[data-testid=network-save]').trigger("click");
  await flushPromises();
  expect(wrapper.get('[data-testid=network-config-result]').classes()).toContain("tone-error");
  expect((await load(f.projectLocator)).revision).toBe("memory:0");
});

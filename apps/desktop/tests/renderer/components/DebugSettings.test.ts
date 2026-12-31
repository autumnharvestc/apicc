// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import DebugSettings from "../../../src/renderer/src/components/DebugSettings.vue";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import type { useDebugStore } from "../../../src/renderer/src/stores/debug.js";

enableAutoUnmount(afterEach);
it.each(["local","online"] as const)("NET-21 %s stages changes and reset until explicitly applied",async mode=>{
  const debug={settings:{followRedirects:false,totalTimeoutMs:7000}} as ReturnType<typeof useDebugStore>;
  const panel=mount(DebugSettings,{props:{open:true,api:createMemoryApi(),...(mode==="local"?{debug}:{overrides:{...debug.settings}})},
    attachTo:document.body, global:{plugins:[createI18nInstance().i18n],stubs:{ATable:true}}});
  const current=()=>mode==="local"?debug.settings:panel.emitted("update:overrides")?.at(-1)?.[0];
  const click=async(name:string)=>{
    const el=document.querySelector<HTMLElement>('[data-testid="debug-'+name+'"]');
    expect(el,name).toBeTruthy();el!.click();await flushPromises();
  };
  const unchanged=()=>expect(current()).toEqual(mode==="local"?{followRedirects:false,totalTimeoutMs:7000}:undefined);
  await flushPromises();await click("setting-followRedirects");unchanged();
  await click("settings-cancel");unchanged();
  await panel.setProps({open:false});await panel.setProps({open:true});
  expect(document.querySelector('[data-testid="debug-setting-followRedirects"]')).toHaveProperty("checked",false);
  await click("setting-followRedirects");await click("settings-apply");
  expect(current()).toMatchObject({followRedirects:true,totalTimeoutMs:7000});
  await panel.setProps({open:false});await panel.setProps({open:true});
  await click("settings-reset");expect(current()).toMatchObject({followRedirects:true});
  await click("settings-apply");expect(current()).toEqual({});
});

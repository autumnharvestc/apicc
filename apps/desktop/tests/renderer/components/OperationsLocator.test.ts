// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import OperationsLocator from "../../../src/renderer/src/components/OperationsLocator.vue";

it.each(["zh-CN", "en"])("restores focus when cancelling a location, discards late errors across a scope round trip (%s)", async locale => {
  let finish!: (value: boolean) => void;
  const locate=vi.fn(()=>new Promise<boolean>(resolve=>{finish=resolve;}));
  const view=mount(OperationsLocator,{attachTo:document.body,props:{scope:"A",disabled:false,locate},
    global:{plugins:[createI18n({legacy:false,locale,messages:{}})]}});
  try {
    const toggle=view.get('[data-testid=ops-toggle]');
    const input=()=>view.get<HTMLInputElement>('[data-testid=ops-location]');
    await toggle.trigger("click");await flushPromises();
    expect(document.activeElement).toBe(input().element);
    await input().setValue("discard me");
    await input().trigger("keydown",{key:"Escape"});await flushPromises();
    expect(document.activeElement).toBe(toggle.element);
    expect(toggle.attributes("aria-expanded")).toBe("false");
    expect(locate).not.toHaveBeenCalled();
    await toggle.trigger("click");
    expect(input().element.value).toBe("");
    await input().setValue("previous");
    await input().trigger("keydown",{key:"Enter"});
    await view.setProps({scope:"B"});await view.setProps({scope:"A"});
    await toggle.trigger("click");await input().setValue("current");
    finish(false);await flushPromises();
    expect(input().element.value).toBe("current");
    expect(view.find('[role=alert]').exists()).toBe(false);
    expect(toggle.text()).toBe(locale==="en"?"Cancel":"取消");
  }finally{view.unmount();}
});

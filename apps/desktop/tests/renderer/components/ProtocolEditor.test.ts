// @vitest-environment jsdom
import { expect,it,vi } from "vitest";
import {mount,flushPromises} from "@vue/test-utils";
import {createI18nInstance} from "../../../src/renderer/src/i18n/index.js";
import ProtocolEditor from "../../../src/renderer/src/components/ProtocolEditor.vue";

it("F05-6 retains unavailable protocols, cancels without changes, and applies only validated fields",async()=>{
  const digest="a".repeat(64);
  const entry={name:"Orders",format:"apicc-rpc-v1",id:"orders.rpc",version:"1.2.3",digest,operations:["get"],fields:[{id:"page",kind:"integer",name:"Page",required:true}],issuer:"b".repeat(64),source:"Internal",status:"approved",installed:true,enabled:true,agents:[]};
  const binding={id:"orders.rpc",version:"1.2.3",digest,operation:"get",parameters:{page:"2"}};
  const target={mode:"local" as const,root:"a",scope:{workspaceId:"a",groupId:"b",projectId:"c"}};
  const dispatch=vi.fn().mockResolvedValueOnce([]).mockResolvedValue([entry]);
  const {i18n}=createI18nInstance();i18n.global.locale.value="zh-CN";
  const view=mount(ProtocolEditor,{props:{target,dispatch,value:binding},global:{plugins:[i18n]}});
  try{
    await flushPromises();
    expect(view.text()).toContain("orders.rpc");
    expect(view.text()).toContain("缺少");
    expect(view.emitted("apply")).toBeUndefined();
    await view.get("[data-testid=refresh]").trigger("click"); await flushPromises();
    const page=view.get("[data-testid=field-page]");
    await page.setValue("-1");
    expect(view.get("[data-testid=apply]").attributes("disabled")).toBeDefined();
    await page.setValue("3");
    expect(binding.parameters.page).toBe("2");
    await view.get("[data-testid=cancel]").trigger("click");
    expect(view.emitted("apply")).toBeUndefined();
    expect(view.emitted("close")).toHaveLength(1);
    await view.get("[data-testid=apply]").trigger("click");
    expect(view.emitted("apply")).toEqual([[{...binding,parameters:{page:"3"}}]]);
  }finally{view.unmount();}
});

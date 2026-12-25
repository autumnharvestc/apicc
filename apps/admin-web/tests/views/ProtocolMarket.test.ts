// @vitest-environment jsdom
import { expect, test, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createAdminI18n } from "../../src/i18n/index.js";
import ProtocolMarket from "../../src/components/ProtocolMarket.vue";

test("F05-1/3 the review exposes operations, authorization scope and version before a confirmed deployment",async()=>{
  localStorage.setItem("apicc.admin.locale","zh-CN");
  const payload=JSON.stringify({format:"apicc-rpc-v1",id:"orders.rpc",version:"1.0.0",name:"Orders",operations:["get"],fields:[{id:"region",name:"Region",kind:"choice",options:["east","west"],required:true}]});
  const digest="a".repeat(64);
  const call=vi.fn(async(_ws:string,_project:string,change?:Record<string,unknown>)=>({
    revision:change?2:1,items:[{digest,payload,status:change?"approved" as const:"pending" as const,source:"Sample",allowOffline:false,agents:[]}],events:[],
  }));
  const wrapper=mount(ProtocolMarket,{props:{workspace:"1",project:"2",nodes:[{name:"Node A",id:"3"}],request:call},global:{plugins:[createAdminI18n().i18n]}});
  try{
    expect(call).not.toHaveBeenCalled();
    await wrapper.get("summary").trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("Orders");
    expect(wrapper.text()).toContain("east");
    expect(wrapper.text()).not.toContain(payload);
    expect(wrapper.find("[data-testid=deploy]").exists()).toBe(false);
    await wrapper.get("[data-testid=approve]").trigger("click");
    await wrapper.get("[data-testid=cancel]").trigger("click");
    expect(call).toHaveBeenCalledTimes(1);
    await wrapper.get("[data-testid=approve]").trigger("click");
    await wrapper.get("[data-testid=confirm]").trigger("click");
    await flushPromises();
    expect(call).toHaveBeenLastCalledWith("1","2",{action:"approve",digest,revision:1});
    await wrapper.get("select").setValue("3");
    await wrapper.get("[data-testid=deploy]").trigger("click");
    expect(wrapper.text()).toContain("Node A");
    await wrapper.get("[data-testid=confirm]").trigger("click");
    expect(call).toHaveBeenLastCalledWith("1","2",{action:"deploy",digest,agentId:"3",revision:2});
  }finally{wrapper.unmount();}
});

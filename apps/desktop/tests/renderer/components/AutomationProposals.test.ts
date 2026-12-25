// @vitest-environment jsdom
import { mount, flushPromises } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { describe, it, expect, vi } from "vitest";
import AutomationProposals from "../../../src/renderer/src/components/AutomationProposals.vue";

describe("project proposal review",()=>{
  it("shows readable versions and changes, cancels without writing, protects dirty edits, and explicitly confirms once",async()=>{
    const proposal={id:"1",revision:"abc",status:"draft",confirmation:"private",created:"2026-12-24T03:00:00.000Z",
      changes:[{kind:"collection",id:"c1",action:"update",fields:[{field:"name",before:"abc",after:"orders"}],dependencies:[],impacts:["inheritance"]}]};
    const scope={kind:"local",locator:{workspaceId:"w1",groupId:"g1",projectId:"p1"},root:"private root"};
    const automationProposal=vi.fn(async(input)=>({projectName:"北区",projectId:"p1",revision:"abc",
      proposals:[{...proposal,status:input.operation==="apply"?"applied":"draft"}]}));
    const i18n=createI18n({legacy:false,locale:"zh-CN"});
    const wrapper=mount(AutomationProposals,{props:{api:{automationProposal},scope,writable:true,dirty:false} as any,
      global:{plugins:[i18n],stubs:{AModal:{template:"<div><slot/></div>"}}}});
    await flushPromises();
    for(const label of ["北区","模块","名称","orders","继承"]) expect(wrapper.text()).toContain(label);
    expect(wrapper.text()).not.toContain("private");
    await wrapper.get('[data-testid="proposal-apply"]').trigger("click");
    await wrapper.get('[data-testid="proposal-cancel"]').trigger("click");
    expect(automationProposal).toHaveBeenCalledTimes(1);
    await wrapper.setProps({dirty:true});
    expect(wrapper.get('[data-testid="proposal-apply"]').attributes("disabled")).toBeDefined();
    await wrapper.setProps({dirty:false});
    i18n.global.locale.value="en";
    await wrapper.get('[data-testid="proposal-apply"]').trigger("click");
    expect(wrapper.text()).toContain("Apply changes");
    await wrapper.get('[data-testid="proposal-confirm"]').trigger("click");
    await flushPromises();
    expect(automationProposal).toHaveBeenLastCalledWith({scope,operation:"apply",id:"1",confirmation:"private"});
    expect(wrapper.emitted("applied")).toHaveLength(1);
    expect(wrapper.find('[data-testid="proposal-apply"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

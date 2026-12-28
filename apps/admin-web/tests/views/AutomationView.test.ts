import { flushPromises, mount } from "@vue/test-utils";
import { expect, it, vi } from "vitest";
import { createAdminClient } from "../../src/api/client.js";
import { createAdminI18n } from "../../src/i18n/index.js";
import { projectRights } from "../../src/composables/projectRights.js";
import { createAppRoutes } from "../../src/router/index.js";

async function page(locale:"zh-CN"|"en"="zh-CN",short=false) {
  const writes: Array<{url:string;body:unknown}>=[];
  const expiresAt=short?"2099-01-01T07:00:01.000Z":"2099-01-01T08:00:00.123Z";
  const first={ id:"grant-1",name:"夜间回归",memberId:"7",delegatorId:"8",mode:"remote-machine",tools:["list-assets"],
    actions:["read"],concurrency:3,expiresAt,revoked:false };
  const grants=[first];
  let narrowed=false;
  const approvals=[{id:"call-1",grantId:"grant-1",tool:"start-run",objectId:"targetRef:target:order-7",agentId:"4",expiresAt}];
  const events=[{id:"1",grantId:"grant-1",actorId:"8",memberId:"7",delegatorId:"8",tool:"start-run",
    objectId:"targetRef:target:order-7",callId:"call-1",jobId:"100",outcome:"unknown",createdAt:"2026-12-20T14:15:16.900Z"}];
  const client=createAdminClient({fetch:async (url,init)=>{
    const path=String(url);
    if(path.includes("projects/80/")) return Response.json({code:"forbidden",message:"unsafe-response"},{status:403});
    if(path.endsWith("/members")) return Response.json([{userId:"7",username:"member",displayName:"小华",role:"EDITOR"},{userId:"8",username:"admin",displayName:"小李",role:"OWNER"}]);
    if(path.endsWith("/projects")) return Response.json([{id:"3",groupId:"2",name:"订单",createdAt:expiresAt},
      {id:"4",groupId:"2",name:"订单来源",createdAt:expiresAt}]);
    if(init?.method==="POST"){
      const body=JSON.parse(String(init.body));
      writes.push({url:path,body});
      if(path.endsWith("/revoke")) { first.revoked=true;return Response.json({revoked:true}); }
      if(path.includes("/approvals/")) { approvals.length=0;return Response.json({allow:body.allow}); }
      grants.push({...body,id:"grant-2",delegatorId:"8",revoked:false});
      return Response.json({id:"grant-2",token:"SECRET_PRIVATE",expiresAt});
    }
    return Response.json({checkedAt:short?"2099-01-01T07:00:00.000Z":new Date().toISOString(),
      grants:grants.map(item=>item.id==="grant-1"?{...item,tools:["list-assets","start-run"],actions:["read","run"],
        effective:narrowed?{status:"limited",actions:["read"],tools:["list-assets"]}:
          {status:"active",actions:["read","run"],tools:["list-assets","start-run"]}}:item),
      approvals,events,tools:{"list-assets":"read","start-run":"run","prepare-run":"run",
      "changes-preview":"write","discard-run":"run"}});
  }});
  const {i18n}=createAdminI18n(); i18n.global.locale.value=locale;
  const route=createAppRoutes({ client,session:{user:{id:"8"}} } as any).find(item=>item.path==="/")!
    .children?.find(item=>item.name==="project-automation");
  expect(route?.path).toBe("workspaces/:id/projects/:projectId/automation");
  const wrapper=mount(route!.component as any,{props:{workspaceId:"1",projectId:"3",client},global:{plugins:[i18n]}});
  await flushPromises();
  const find=(id:string)=>wrapper.get('[data-testid="'+id+'"]');
  return {wrapper,writes,find,narrow:()=>{narrowed=true;}};
}

it("R02-5 limits the project governance route to an effective project admin",()=>{
  const admin={accountEnabled:true,member:true,workspaceRole:"OWNER",effectiveRole:"OWNER",capabilities:[]} as const;
  expect(projectRights(admin as any).canOpen("project-automation","")).toBe(true);
  expect(projectRights({...admin,effectiveRole:"VIEWER"} as any).canOpen("project-automation","")).toBe(false);
});

it("R02-5 explains linked tools and the selected read-only source in the immutable grant review",async()=>{
  const {wrapper,writes,find}=await page();
  await find("grant-name").setValue("复用接口");
  await find("grant-member").setValue("7");
  await find("grant-prepare-run").setValue(true);
  await find("grant-changes-preview").setValue(true);
  await find("grant-source").setValue("4");
  await find("grant-review").trigger("click");
  const dialog=wrapper.get('[role="alertdialog"]');
  expect(dialog.text()).toContain("只读来源 订单来源 #4");
  expect(dialog.text()).toContain("放弃准备");
  expect(dialog.findAll("dt").map(row=>row.text())).toEqual(["读取","运行","变更"]);
  expect(dialog.findAll("dd").map(row=>row.text())).toEqual(["列出资产","准备运行 / 放弃准备","预览变更"]);
  expect(dialog.attributes("aria-modal")).toBe("true");
  await dialog.trigger("keydown",{key:"Escape"});
  expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false);
  expect(writes).toHaveLength(0);
  await find("grant-review").trigger("click");
  await find("action-confirm").trigger("click");await flushPromises();
  const grant=wrapper.get("article details");
  expect(grant.get("summary").text()).toContain("4 项工具");
  expect(grant.attributes("open")).toBeUndefined();
  expect(grant.get("summary").text()).toContain("读取、运行、变更");
  expect(grant.text()).toContain("准备运行 / 放弃准备");
  wrapper.unmount();
});

it("R02-5 explains audit outcomes and roles, sends only confirmed grants and never renders a credential",async()=>{
  const {wrapper,writes,find}=await page();
  for (const text of ["自动化接入","订单","夜间回归","小华","小李","启动运行","结果未知","14:15:16.900 UTC","3 个并发","target:order-7"])
    expect(wrapper.text()).toContain(text);
  expect(wrapper.text()).not.toMatch(/remote-machine|start-run|unknown/);
  expect(wrapper.get("table").text()).toContain("执行目标 target:order-7");
  expect(wrapper.text()).not.toContain("targetRef:");
  expect(wrapper.find("pre").exists()).toBe(false);
  await find("grant-name").setValue("持续集成");
  await find("grant-member").setValue("7");
  await find("grant-mode").setValue("cli");
  await find("grant-concurrency").setValue("2");
  await find("grant-review").trigger("click");
  expect(find("action-confirm").text()).toContain("签发");
  await find("action-cancel").trigger("click");
  expect(writes).toEqual([]);
  await find("grant-review").trigger("click");
  await find("action-confirm").trigger("click");
  await flushPromises();
  expect(writes).toEqual([{url:"/api/v1/workspaces/1/projects/3/automation",body:expect.objectContaining({
    memberId:"7",name:"持续集成",mode:"cli",tools:["list-assets"],actions:["read"],concurrency:2,confirm:true,
  })}]);
  expect(wrapper.text()).toContain("复制");
  expect(wrapper.html()).not.toContain("SECRET_PRIVATE");
  wrapper.unmount();
});

it("R02-5 binds revocation and approvals to their original project and hides stale details on access loss",async()=>{
  const {wrapper,writes,find}=await page("en");
  expect(wrapper.text()).toContain("Outcome unknown");
  await find("approve-call-1").trigger("click");
  expect(wrapper.get('[role="alertdialog"]').text()).toContain("Execution target target:order-7");
  await find("action-confirm").trigger("click"); await flushPromises();
  expect(writes.at(-1)).toEqual({url:"/api/v1/workspaces/1/projects/3/automation/approvals/call-1",body:{allow:true}});
  await find("revoke-grant-1").trigger("click");
  expect(find("action-confirm").text()).toContain("Revoke");
  await find("action-cancel").trigger("click");
  expect(writes).toHaveLength(1);
  await find("revoke-grant-1").trigger("click");
  await find("action-confirm").trigger("click"); await flushPromises();
  expect(writes.at(-1)).toEqual({url:"/api/v1/workspaces/1/projects/3/automation/grant-1/revoke",body:{confirm:true}});
  expect(wrapper.text()).toContain("Revoked");
  await wrapper.setProps({projectId:"80"}); await flushPromises();
  expect(wrapper.text()).toContain("permission");
  expect(wrapper.text()).not.toMatch(/夜间回归|unsafe-response/);
  wrapper.unmount();
});

it("ZQ-02 shows issued and effective tools separately after refresh and expires without a server round trip",async()=>{
  vi.useFakeTimers({toFake:["Date","setTimeout","clearTimeout"]});
  const {wrapper,find,narrow,writes}=await page("en",true);
  try{
    expect(find("grant-state-grant-1").text()).toBe("Active");
    narrow();await find("refresh-grants").trigger("click");await flushPromises();
    expect(find("grant-state-grant-1").text()).toBe("Limited");
    expect(find("issued-grant-1").text()).toContain("Start run");
    expect(find("effective-grant-1").text()).not.toContain("Start run");
    expect(find("effective-grant-1").text()).toContain("List assets");
    expect(find("approve-call-1").attributes("disabled")).toBeDefined();
    await vi.advanceTimersByTimeAsync(1001);
    expect(find("grant-state-grant-1").text()).toBe("Expired");
    expect(find("effective-grant-1").text()).not.toContain("List assets");
    expect(writes).toEqual([]);
  }finally{wrapper.unmount();vi.useRealTimers();}
});

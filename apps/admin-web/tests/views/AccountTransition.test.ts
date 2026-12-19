// @vitest-environment jsdom
import {it,expect,vi,afterEach} from "vitest";
import {mount,flushPromises,enableAutoUnmount} from "@vue/test-utils";
import {createAdminI18n} from "../../src/i18n/index.js";
import type {AdminClient} from "../../src/api/client.js";
import AccountTransition from "../../src/components/AccountTransition.vue";
import GovernanceInbox from "../../src/components/GovernanceInbox.vue";

vi.mock("ant-design-vue",()=>({
  Drawer:{template:"<aside><slot /></aside>"},
  Button:{template:"<button><slot /></button>"},
  Modal:{template:"<aside><slot /></aside>"},
}));
enableAutoUnmount(afterEach);
function chinese(){const {i18n}=createAdminI18n();i18n.global.locale.value="zh-CN";return i18n;}
const globalOptions=()=>({plugins:[chinese()],stubs:{Drawer:{template:"<aside><slot /></aside>"},
  ConfirmChange:{template:'<button data-testid="confirm" @click="$emit(\'confirm\')">确认</button>'}}});
const outgoing={id:"20",username:"退役",displayName:"离职",revision:3,disabled:true,role:"USER" as const,createdAt:"2026-09-01T00:00:00Z"};
const members=[outgoing,{...outgoing,id:"21",username:"member",disabled:false},{...outgoing,id:"22",username:"outsider",disabled:false}];
const preview={revision:3,departed:true,approvalRequired:false,workspaces:[{id:"78",name:"团队",candidates:["21"]}],
 items:[{kind:"owner",workspaceId:"78",projectId:"0",objectId:"0",amount:1}],
 pending:[{kind:"credential",workspaceId:"78",projectId:"79",objectId:"0",amount:2}]};

it("shows pending rotation, restricts successors and requests a handoff without exposing credentials",async()=>{
  const request=vi.fn().mockResolvedValueOnce(preview).mockResolvedValueOnce({id:"37"});
  const view=mount(AccountTransition,{props:{client:{request,adminListUsers:async()=>members} as unknown as AdminClient,user:outgoing,actor:"1"},global:globalOptions()});
  await flushPromises();
  expect(view.text()).toContain("团队");
  expect(view.text()).toContain("轮换");
  expect(view.text()).toContain("member");
  expect(view.text()).not.toContain("outsider");
  await view.get('[data-testid="successor"]').setValue("21");
  await view.get('[data-testid="propose"]').trigger("click");
  await flushPromises();
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({method:"POST",path:"/governance/requests",
    body:{action:"owner",targetId:"20",workspaceId:"78",successorId:"21",expectedRevision:3}}));
  expect(view.text()).toContain("已发送");
});

it("asks an approver before applying a platform succession and clears the revoked session",async()=>{
  const request=vi.fn().mockResolvedValueOnce([{id:"31",action:"platform",actor:"admin",target:"admin",successor:"member",
      approver:"member",workspaceId:"0",role:"",state:"pending",expiresAt:"2026-09-01T00:00:00Z",canDecide:true}])
    .mockResolvedValueOnce(undefined);
  const view=mount(GovernanceInbox,{props:{client:{request} as unknown as AdminClient},global:globalOptions()});
  await flushPromises();
  expect(view.text()).toContain("平台管理员");
  await view.get('[data-testid="approve-31"]').trigger("click");
  expect(request).toHaveBeenCalledTimes(1);
  await view.get('[data-testid="confirm"]').trigger("click");
  await flushPromises();
  expect(request).toHaveBeenLastCalledWith({method:"POST",path:"/governance/requests/31/decision",body:{approve:true}});
  expect(view.emitted("revoked")).toHaveLength(1);
});

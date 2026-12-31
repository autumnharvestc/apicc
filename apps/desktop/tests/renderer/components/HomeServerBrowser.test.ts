// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { enableAutoUnmount,flushPromises,mount } from "@vue/test-utils";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { createOnlineStore } from "../../../src/renderer/src/stores/online.js";
import { useWorkspaceStore } from "../../../src/renderer/src/stores/workspace.js";
import { useTreeStore } from "../../../src/renderer/src/stores/tree.js";
import { useImportWizardStore } from "../../../src/renderer/src/stores/importW.js";
import { createPluginsStore } from "../../../src/renderer/src/stores/plugins.js";
import type { OnlineWorkspaceSummary } from "../../../src/shared/online/contract.js";
import HomeView from "../../../src/renderer/src/components/HomeView.vue";

const server="https://team.example";
const row='[data-testid="home-ws-ws-online-1"]';
const side='[data-testid="home-side-server-'+server+'"]';
beforeAll(()=>{
  Object.defineProperty(window,"matchMedia",{configurable:true,value:(media:string)=>({
    matches:false,media,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){},
  })});
});
enableAutoUnmount(afterEach);
afterEach(()=>{localStorage.clear();vi.restoreAllMocks();});

async function fixture(authorized=true){
  localStorage.setItem("apicc.locale","zh-CN");
  const api=createMemoryApi();
  const online=createOnlineStore({api,storage:localStorage});
  online.addProfile(server,"集成环境");
  await flushPromises();
  if(authorized)await online.login("alice","password8");
  const workspace=useWorkspaceStore(api),tree=useTreeStore(api,workspace);
  const listed=vi.spyOn(api,"onlineWorkspaceList");
  const openProject=vi.fn(),activity=vi.fn();
  const opened=vi.fn(async(ws:OnlineWorkspaceSummary)=>{
    await online.openWorkspace(ws);
    await wrapper.setProps({activeOnlineWorkspaceTarget:{baseUrl:online.activeBaseUrl!,workspaceId:ws.id,ownerId:online.user!.id}});
  });
  const {i18n}=createI18nInstance();
  const wrapper=mount(HomeView,{attachTo:document.body,props:{
    api,workspace,tree,online,importW:useImportWizardStore(api,workspace),plugins:createPluginsStore({api}),
    reportError:vi.fn(),openOnlineWorkspace:opened,openOnlineProject:openProject,openProject:vi.fn(),
  },global:{plugins:[i18n],provide:{serverActivity:activity}}});
  await flushPromises();
  return {wrapper,online,api,listed,opened,openProject,activity,i18n};
}

it.each(["side","card"] as const)("a single %s entry lists once and expands one workspace without opening a project",async entry=>{
  const {wrapper,listed,opened,openProject,activity,i18n}=await fixture();
  if(entry==="card"){
    await wrapper.get('[data-testid=home-manage-connections]').trigger("click");
    await wrapper.get('[data-testid=connection-browse]').trigger("click");
  }else await wrapper.get(side).trigger("click");
  await flushPromises();
  expect(listed).toHaveBeenCalledTimes(1);
  expect(opened).toHaveBeenCalledTimes(1);
  expect(openProject).not.toHaveBeenCalled();
  expect(activity).toHaveBeenLastCalledWith(server);
  await wrapper.get(side).trigger("click");
  await flushPromises();
  expect(listed).toHaveBeenCalledTimes(1);
  expect(wrapper.get(row).attributes("aria-expanded")).toBe("true");
  expect(wrapper.get(row).text()).toContain("所有者");
  expect(wrapper.get('[data-testid=home-ws-projects-ws-online-1]').text()).toContain("示例项目");
  await wrapper.get('[data-testid=home-online-search]').setValue("不存在");
  expect(wrapper.get('[data-testid=home-no-online-match]').text()).toContain("匹配");
  await wrapper.get('[data-testid=home-server-account]').trigger("click");
  expect(listed).toHaveBeenCalledTimes(1);
  await wrapper.get(row).trigger("click");
  expect(wrapper.get(row).attributes("aria-expanded")).toBe("false");
  expect(wrapper.find('[data-testid=home-online-search]').exists()).toBe(false);
  await wrapper.get(row).trigger("click");await flushPromises();
  expect(wrapper.get(row).attributes("aria-expanded")).toBe("true");
  expect(wrapper.get<HTMLInputElement>('[data-testid=home-online-search]').element.value).toBe("不存在");
  await wrapper.get('[data-testid=home-refresh-online]').trigger("click");await flushPromises();
  expect(listed).toHaveBeenCalledTimes(2);
  i18n.global.locale.value="en";await flushPromises();
  expect(wrapper.get(row).text()).toContain("Owner");
  await wrapper.get('[data-testid=home-manage-connections]').trigger("click");
  expect(activity).toHaveBeenLastCalledWith(null);
});

it("keeps account management separate and follows the original connection only after successful login",async()=>{
  const {wrapper,listed,opened,online}=await fixture(false);
  await wrapper.get('[data-testid=home-manage-connections]').trigger("click");await flushPromises();
  await wrapper.get('[data-testid=connection-login]').trigger("click");await flushPromises();
  expect(online.dialogOpen).toBe(true);
  expect(listed).not.toHaveBeenCalled();
  online.dialogOpen=false;await flushPromises();
  expect(wrapper.find('[data-testid=connections-panel]').exists()).toBe(true);
  await wrapper.get('[data-testid=connection-login]').trigger("click");await flushPromises();
  await online.login("alice","password8");online.dialogOpen=false;await flushPromises();
  expect(listed).toHaveBeenCalledTimes(1);
  expect(opened).toHaveBeenCalledTimes(1);
  await wrapper.get('[data-testid=home-manage-connections]').trigger("click");await flushPromises();
  await wrapper.get('[data-testid=connection-login]').trigger("click");await flushPromises();
  expect(online.dialogOpen).toBe(true);
  expect(wrapper.find('[data-testid=connections-panel]').exists()).toBe(true);
  expect(listed).toHaveBeenCalledTimes(1);
});

it("loads once for a new login after logout inside an existing account dialog",async()=>{
  const {wrapper,online,listed,opened,api}=await fixture();
  await wrapper.get(side).trigger("click");await flushPromises();
  expect(listed).toHaveBeenCalledTimes(1);
  await wrapper.get('[data-testid=home-server-account]').trigger("click");await flushPromises();
  online.dialogOpen=false;await flushPromises();
  expect(listed).toHaveBeenCalledTimes(1);
  await wrapper.get('[data-testid=home-server-account]').trigger("click");await flushPromises();
  await online.logout();await flushPromises();
  expect(online.dialogOpen).toBe(true);
  expect(wrapper.find(row).exists()).toBe(false);
  const signIn=api.onlineLogin.bind(api);
  api.onlineLogin=async input=>{
    const result=await signIn(input);
    return {...result,user:{...result.user,id:"bob"}};
  };
  await online.login("bob","password8");await flushPromises();
  expect(online.user?.id).toBe("bob");
  expect(listed).toHaveBeenCalledTimes(2);
  expect(opened).toHaveBeenCalledTimes(2);
  expect(wrapper.get(row).attributes("aria-expanded")).toBe("true");
});

it("remembers a workspace only for the same server and owner and drops a revoked choice",async()=>{
  const {wrapper,listed,opened,api,online}=await fixture();
  await api.onlineWorkspaceCreate({name:"另一个"});
  await wrapper.get(side).trigger("click");await flushPromises();
  expect(opened).not.toHaveBeenCalled();
  await wrapper.get(row).trigger("click");await flushPromises();
  expect(wrapper.get(row).attributes("aria-expanded")).toBe("true");
  await wrapper.get('[data-testid=home-manage-connections]').trigger("click");await wrapper.get(side).trigger("click");await flushPromises();
  expect(wrapper.get(row).attributes("aria-expanded")).toBe("true");
  await wrapper.get('[data-testid=home-manage-connections]').trigger("click");
  const account=online.user!;
  online.user={...account,id:"other"};
  await wrapper.get(side).trigger("click");await flushPromises();
  expect(wrapper.get(row).attributes("aria-expanded")).toBe("false");
  expect(wrapper.find('[data-testid=home-online-search]').exists()).toBe(false);
  await wrapper.get('[data-testid=home-manage-connections]').trigger("click");
  online.user=account;
  const another=online.workspaces[1]!;
  listed.mockResolvedValueOnce([another,{...another,id:"new",name:"新的"}]);
  await wrapper.get(side).trigger("click");await flushPromises();
  expect(wrapper.find(row).exists()).toBe(false);
  expect(wrapper.find('[data-testid=home-online-search]').exists()).toBe(false);
});

it("BROW-7 ISO-2 keeps pins and recent cards private across account changes with identical workspace and project ids",async()=>{
  const {wrapper,api,online,openProject}=await fixture();
  const signIn=api.onlineLogin.bind(api);
  api.onlineLogin=async input=>{
    const result=await signIn(input);
    return result.user.username==="bob"?{...result,user:{...result.user,id:"bob"}}:result;
  };
  const click=async (testId:string)=>{
    await wrapper.get(`[data-testid="${testId}"]`).trigger("click");
    await flushPromises();
  };
  const switchAccount=async (name:string)=>{
    await click("home-server-account");
    await online.logout();await flushPromises();
    expect(wrapper.find(row).exists()).toBe(false);
    await online.login(name,"password8");await flushPromises();
    expect(online.user?.username).toBe(name);
    expect(wrapper.get(row).attributes("aria-expanded")).toBe("true");
  };
  await wrapper.get(side).trigger("click");await flushPromises();
  const projectId=online.projects[0]!.id;
  await click("home-pin");
  expect(openProject).not.toHaveBeenCalled();
  await click("home-mode-pinned");
  await click("project-card-open");
  expect(openProject).toHaveBeenCalledWith(projectId);
  await click("home-mode-recent");
  await click("home-refresh-online");
  expect(wrapper.get("[data-testid=home-pin]").attributes("aria-pressed")).toBe("true");
  await switchAccount("bob");
  expect(online.projects[0]?.id).toBe(projectId);
  expect(wrapper.get("[data-testid=home-pin]").attributes("aria-pressed")).toBe("false");
  for(const mode of ["pinned","recent"]){
    await click("home-mode-"+mode);
    expect(wrapper.get("[data-testid=home-no-online-match]").text()).toContain("此范围暂无项目");
    expect(wrapper.find("[data-testid=project-card-open]").exists()).toBe(false);
  }
  await switchAccount("alice");
  for(const mode of ["pinned","recent"]){
    await click("home-mode-"+mode);
    expect(wrapper.get('[data-testid="project-card-'+projectId+'"]').text()).toContain("示例项目");
    expect(wrapper.get("[data-testid=home-pin]").attributes("aria-pressed")).toBe("true");
  }
  await click("home-forget");
  expect(wrapper.find("[data-testid=project-card-open]").exists()).toBe(false);
  await click("home-mode-pinned");
  await click("home-pin");
  expect(wrapper.find("[data-testid=project-card-open]").exists()).toBe(false);
  await click("home-mode-all");
  expect(wrapper.get("[data-testid=home-pin]").attributes("aria-pressed")).toBe("false");
  expect(openProject).toHaveBeenCalledTimes(1);
});

it("BROW-7 filters marks by workspace and access and allows leaving empty, denied and failed lists",async()=>{
  const {wrapper,online,listed,api}=await fixture();
  const other=await api.onlineWorkspaceCreate({name:"相同编号的项目"});
  const click=async (testId:string)=>{
    await wrapper.get(`[data-testid="${testId}"]`).trigger("click");
    await flushPromises();
  };
  await wrapper.get(side).trigger("click");await flushPromises();
  await click("home-ws-ws-online-1");
  const projectId=online.projects[0]!.id;
  await click("home-pin");await click("project-card-open");
  await click("home-ws-"+other.id);
  expect(online.projects[0]?.id).toBe(projectId);
  for(const mode of ["pinned","recent"]){
    await click("home-mode-"+mode);
    expect(wrapper.find("[data-testid=project-card-open]").exists()).toBe(false);
  }
  await click("home-ws-ws-online-1");
  await click("home-mode-pinned");
  expect(wrapper.get("[data-testid=home-pin]").attributes("aria-pressed")).toBe("true");
  online.projects[0]!.myRole="NONE";await flushPromises();
  expect(wrapper.get("[data-testid=home-no-online-match]").text()).toContain("暂无项目访问权限");
  expect(wrapper.find("[data-testid=project-card-open]").exists()).toBe(false);
  await click("home-mode-all");
  online.projects.splice(0);await flushPromises();
  expect(wrapper.get("[data-testid=home-no-online-match]").text()).toContain("当前工作区暂无可访问的项目");
  await click("home-refresh-online");
  expect(wrapper.get("[data-testid=home-pin]").attributes("aria-pressed")).toBe("true");
  listed.mockRejectedValueOnce(new Error("服务暂不可用"));
  await click("home-refresh-online");
  expect(wrapper.text()).toContain("服务暂不可用");
  expect(wrapper.find("[data-testid=project-card-open]").exists()).toBe(false);
  await click("home-manage-connections");
  expect(wrapper.find("[data-testid=connections-panel]").exists()).toBe(true);
});

it("exposes retry, avoids stale lists and does not authenticate after leaving the server",async()=>{
  const {wrapper,api,online,listed}=await fixture(false);
  api.onlineResume=async()=>({outcome:"retry"});
  await wrapper.get(side).trigger("click");await flushPromises();
  expect(online.dialogOpen).toBe(false);
  expect(wrapper.get('[data-testid=home-server-login]').text().replace(/\s/g,"")).toBe("重试");
  let resolve!:(value:{outcome:"signed-out"})=>void;
  api.onlineResume=()=>new Promise(done=>{resolve=done});
  await wrapper.get('[data-testid=home-server-login]').trigger("click");await flushPromises();
  await wrapper.get('[data-testid=home-manage-connections]').trigger("click");
  resolve({outcome:"signed-out"});await flushPromises();
  expect(online.dialogOpen).toBe(false);expect(listed).not.toHaveBeenCalled();
  expect(wrapper.find("[data-testid=connections-panel]").exists()).toBe(true);
});

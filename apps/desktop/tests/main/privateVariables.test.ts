import {it,expect} from "vitest";
import { localAddress, remoteAddress, privateStore } from "../../src/main/privateVariables.js";
it("isolates values by session, root, project, online user and environment and never reads them back to UI",()=>{
  const scope={workspaceId:"ws",groupId:"group",projectId:"p"};
  const addr=localAddress("root",scope), session={};
  const store=privateStore(session);
  const write={action:"set" as const,name:"value",value:"my private value",environmentId:"a"};
  expect(store.change(addr,write)).toEqual(["value"]);
  expect(privateStore({}).capture(addr)).toEqual([]);
  expect(store.capture(localAddress("other",scope))).toEqual([]);
  expect(store.capture(localAddress("root",{...scope,projectId:"another"}))).toEqual([]);
  const remote={serverId:"https://example.test",ownerId:"1",scope};
  store.change(remoteAddress(remote,"p"),write);
  expect(store.capture(remoteAddress({...remote,ownerId:"2"},"p"))).toEqual([]);
  expect(store.change(addr,{action:"list",environmentId:"b"})).toEqual([]);
  expect(()=>store.change(addr,{...write,value:"{{unsafe}}"})).toThrow();
  const snapshot=store.capture(addr);
  expect(store.change(addr,{action:"remove",name:"value",environmentId:"a"})).toEqual([]);
  expect(snapshot).toEqual([{name:"value",value:write.value,environmentId:"a"}]);
  expect(store.capture(addr)).toEqual([]);
});

it("a later clear wins over pending remote validation without affecting another variable",async()=>{
  const store=privateStore({});
  let resume!:()=>void;
  const pending=new Promise<void>(resolve=>{resume=resolve});
  const input={action:"set" as const,name:"x",value:"secret"};
  const operation=store.checkedChange("p",input,()=>pending);
  await store.checkedChange("p",{...input,name:"y"},async()=>{});
  await store.checkedChange("p",{action:"remove",name:"x"},async()=>{});
  resume();
  await expect(operation).rejects.toThrow("private-project-changed");
  expect(store.capture("p").map(v=>v.name)).toEqual(["y"]);
});

import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect,it } from "vitest";
import { memberProtocolScope,protocolMarket } from "@apitern/core";
import { createSession } from "../../../src/main/session.js";
import { createIpcDeps } from "../../../src/main/ipc.js";
import { IDS,makeTempRoot,makeWorkspace,persistWorkspace } from "../helpers/contract-assets.js";
import { parseIpcArgs } from "../../../src/shared/ipc-contract.js";

it("F05-8 installs only an approved protocol from the host cache for the selected workspace and project",async()=>{
  const temp=await makeTempRoot();
  const root=join(temp.path,"workspace");
  try {
    mkdirSync(root);
    const session=createSession();
    await persistWorkspace(root,makeWorkspace()); await session.open(root);
    const scope={workspaceId:IDS.workspace,groupId:IDS.groupOne,projectId:IDS.projectOne};
    const target={mode:"local" as const,root,scope};
    const deps=createIpcDeps({session,plugins:{homeDir:temp.path},pickDirectory:async()=>"",saveFile:async()=>""});
    const call=(change:Record<string,unknown>={})=>deps.handle("plugins:protocol-market",{}, {target,...change});
    const payload=JSON.stringify({format:"apicc-rpc-v1",id:"orders.rpc",name:"Orders",version:"1.0.0",operations:["find"],fields:[]});
    const digest=createHash("sha256").update(payload).digest("hex");
    expect(()=>parseIpcArgs("plugins:protocol-market",[{target,payload}])).toThrow();
    const issuer=memberProtocolScope("server","user","workspace","project");
    const change={change:{action:"install",digest,issuer:issuer.key}};
    await expect(call(change)).rejects.toThrow();
    const store=protocolMarket(temp.path);
    const entry={digest,payload,source:"QA",status:"approved" as const,allowOffline:true,agents:[]};
    store.refresh(issuer,{revision:1,items:[entry]});
    expect(await call()).toMatchObject([{id:"orders.rpc",installed:false}]);
    expect(await call(change)).toMatchObject([{id:"orders.rpc",installed:true,enabled:true}]);
    await expect(call({target:{...target,root:temp.path}})).rejects.toThrow();
    store.refresh(issuer,{revision:2,items:[{...entry,status:"withdrawn"}]});
    expect(await call()).toMatchObject([{status:"withdrawn",enabled:false}]);
    expect(await call({change:{action:"uninstall",digest,issuer:issuer.key}})).toMatchObject([{installed:false}]);
  }finally{await temp.dispose();}
});

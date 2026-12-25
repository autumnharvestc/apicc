import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { expect, it } from "vitest";
import { localCaseExecutionFixture, signal } from "./mcp-execution.fixture.js";
import { oid } from "./mcp-online.fixture.js";

it("D00/D02: CLI and stdio separately preview, resume, verify scoped case edits and leave business and history untouched",async()=>{
  const f=await localCaseExecutionFixture({configureProject(p){
    const api=structuredClone(p.collections[0]!.apis[0]!);
    api.contract.id=oid(92);
    api.contract.metadata.name="for-attachment";
    if(api.contract.request.protocol==="http")
      api.contract.request.body={kind:"binary",file:{path:".apicc/materials/input.bin"},contentType:"application/octet-stream"};
    p.collections[0]!.apis.push(api);
  }});
  const client=new Client({name:"change-review",version:"1"});
  try {
    const bin=fileURLToPath(new URL("../dist/bin.js",import.meta.url));
    const env={HOME:f.privateRoot,USERPROFILE:f.privateRoot};
    const projectId=oid(3);
    async function cli(name:string,input:unknown) {
      const file=join(f.privateRoot,name+".json");
      writeFileSync(file,JSON.stringify(input));
      const {stdout}=await promisify(execFile)(process.execPath,[bin,"--no-plugins","--output","json",
        "--workspace",f.workspaceRoot,"--project",projectId,"operations","call",name,"--input-file",file,"--confirm"],
        {env:{...process.env,...env},cwd:f.workspaceRoot,timeout:20000});
      const output=JSON.parse(stdout);
      expect(output.status).toBe("succeeded");
      return output.data;
    }
    const transport=new StdioClientTransport({command:process.execPath,cwd:f.workspaceRoot,stderr:"pipe",env,
      args:[bin,"--no-plugins","mcp","--workspace",f.workspaceRoot,"--allow-write"]});
    await client.connect(transport);
    const tools=(await client.listTools()).tools;
    expect(tools.map(t=>t.name)).toContain("changes-apply");
    const schema=JSON.stringify(tools.find(tool=>tool.name==="changes-preview")?.inputSchema);
    expect(schema).toContain("collectionId");
    expect(schema).toContain("requestOverride");
    expect(schema).toContain("body.content");
    const call=async (name:string,args:Record<string,unknown>)=>{
      const result=await client.callTool({name,arguments:{projectId,...args}});
      expect(result.isError,JSON.stringify(result.content)).toBeFalsy();
      return (result.structuredContent as {data:Record<string,unknown>}).data;
    };
    const read=()=>f.source.readProject(projectId,signal());
    const before=await read();
    const saved=before.snapshot.project.collections[0]!.apis[0]!;
    const target={kind:"case",action:"update",apiId:oid(5),id:oid(6),scope:"base"};
    const draft=await cli("changes-preview",{revision:before.revision,edits:[{...target,
      fields:{requestOverride:{...saved.contract.request,path:"/negative-override",method:"POST"}}}]});
    expect(draft.changes).toMatchObject([{kind:"case",id:oid(6),action:"update"}]);
    expect((await read()).revision).toBe(before.revision);
    const other=await call("changes-preview",{revision:before.revision,edits:[{...target,fields:{name:"in review"}}]});
    const id={proposalId:draft.proposalId};
    expect(await call("changes-get",id)).toMatchObject({status:"draft",confirmation:draft.confirmation});
    const receipt=await call("changes-apply",{...id,confirmation:draft.confirmation});
    expect(receipt.status).toBe("applied");
    const after=await read();
    expect(after.revision).toBe(receipt.revision);
    const pending={proposalId:other.proposalId};
    const conflict=await call("changes-get",pending);
    expect(conflict).toMatchObject({status:"conflict",currentRevision:after.revision,revision:before.revision,changes:other.changes});
    expect(conflict).not.toHaveProperty("confirmation");
    expect(await cli("changes-get",pending)).toEqual(conflict);
    const blocked=await client.callTool({name:"changes-apply",arguments:{...pending,projectId,confirmation:other.confirmation}});
    expect(blocked.isError).toBe(true);
    expect((await read()).revision).toBe(after.revision);
    const actual=after.snapshot.project.collections[0]!.apis[0]!;
    expect(actual.contract.request).toEqual(saved.contract.request);
    expect(actual.cases[0]!.requestOverride).toMatchObject({path:"/negative-override",method:"POST"});
    const next=await call("changes-preview",{revision:after.revision,edits:[{...target,fields:{requestOverride:null}}]});
    const reset={proposalId:next.proposalId,confirmation:next.confirmation};
    const restored=await cli("changes-apply",reset);
    expect(restored.status).toBe("applied");
    expect(await cli("changes-apply",reset)).toEqual(restored);
    expect((await read()).revision).toBe(before.revision);
    const location={kind:"local"};
    expect((await call("changes-materials",{location})).items).toMatchObject([{status:"missing",reason:"file-missing"}]);
    mkdirSync(join(f.workspaceRoot,".apicc/materials"),{recursive:true});
    writeFileSync(join(f.workspaceRoot,".apicc/materials/input.bin"),"SYNTHETIC_PRIVATE_BYTES");
    const info=await cli("changes-materials",{location});
    expect(info.items).toEqual((await call("changes-materials",{location})).items);
    const material=await call("changes-preview",{revision:before.revision,edits:[{kind:"material",action:"bind",
      apiId:oid(5),case:{id:oid(6),scope:"base"},location,selectionRef:info.items[0].selectionRef}]});
    expect(JSON.stringify(material)).not.toMatch(/input\.bin|SYNTHETIC_PRIVATE_BYTES/);
    const updated=await cli("changes-apply",{proposalId:material.proposalId,confirmation:material.confirmation});
    expect(updated.status).toBe("applied");
    const result=(await read()).snapshot.project.collections[0]!.apis[0]!;
    expect(result.contract.request).toEqual(saved.contract.request);
    expect(result.cases[0]!.requestOverride).toMatchObject({body:{kind:"binary",file:{path:".apicc/materials/input.bin"}}});
    expect(f.requests).toEqual([]);
    expect((await f.source.listRuns(projectId,{},signal())).items).toEqual([]);
  } finally {await client.close();await f.close();}
},90000);

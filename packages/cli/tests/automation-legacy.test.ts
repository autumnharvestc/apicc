import {it,expect} from "vitest";
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {InMemoryTransport} from "@modelcontextprotocol/sdk/inMemory.js";
import {localCaseExecutionFixture} from "./mcp-execution.fixture.js";
import {createScopedMcpServer} from "../src/mcp/server.js";
import {catalog} from "../src/automation/catalog.js";

it("compatibility run-case returns a queryable scoped execution with the original base outcome",async()=>{
 const f=await localCaseExecutionFixture();
 f.release();
 const srv=createScopedMcpServer(f.source,{privateRoot:f.privateRoot,allowRun:true});
 const client=new Client({name:"legacy",version:"1"});
 try {
   const [a,b]=InMemoryTransport.createLinkedPair();
   await Promise.all([srv.connect(a),client.connect(b)]);
   const signal=new AbortController().signal,project=await f.source.readProject(f.input.projectId,signal);
   const row=[...catalog(f.source,project,{kind:"case"})][0]!;
   for(const unsupported of [{environmentId:"not-applicable"},{projectRef:"another-project"},{location:{kind:"agent",agentId:"foreign"}}]){
     const denied=await client.callTool({name:"run-case",arguments:{apiPath:row.apiPath,caseId:row.id,...unsupported}});
     expect(denied.isError).toBe(true);
     expect(f.requests).toHaveLength(0);
   }
   const sent=await client.callTool({name:"run-case",arguments:{apiPath:row.apiPath,caseId:row.id}});
   expect(sent.isError).toBeFalsy();
   const result=JSON.parse((sent.content as any)[0].text);
   expect(result).toMatchObject({caseId:row.id,passed:true,runId:expect.any(String)});
   expect(await f.source.getRun(result.runId,signal,project.projectId)).toMatchObject({state:"ended"});
   expect(f.requests).toHaveLength(1);
 }finally{await client.close();await srv.close();await f.close();}
});

import {expect,it} from "vitest";
import {createDefaultRegistry} from "@apitern/core";
import {scopeFailure} from "../src/automation/scope.js";
import {runCli} from "../src/main.js";
import {localCaseExecutionFixture} from "./mcp-execution.fixture.js";

it("applies CLI retention to direct and ticketed local runs across separate hosts without replay",async()=>{
  const f=await localCaseExecutionFixture(),previous=process.exitCode;
  f.release();
  const command=async(...args:string[])=>{
    const lines:string[]=[];
    const code=await runCli(["--no-plugins","--output","json","--workspace",f.workspaceRoot,...args],
      createDefaultRegistry(),s=>lines.push(s),{loadPlugins:false,mcpHomeDir:f.privateRoot});
    expect(lines).toHaveLength(1);
    return {code,...JSON.parse(lines[0]!)};
  };
  try {
    const ref=(await command("projects","list")).data.items[0].projectRef;
    const call=(...args:string[])=>command("--project",ref,...args);
    const target=(await call("cases","list")).data.items[0].targetRef;
    const run=(...args:string[])=>call("cases","run",target,"--location","local",...args);
    const lookup=async(runId:string)=>(await call("runs","get",runId)).data;
    for(const options of [["--local-retention-ms","-1"],["--local-retention-ms","0.5"],["--local-retention-ms","31536000001"],
      ["--terminal-local-runs","0"],["--terminal-local-runs","101"],["--terminal-local-bytes","1048575"],
      ["--terminal-local-bytes","134217729"],["--local-retention-ms",""]])expect((await run(...options)).code).toBe(2);
    expect(f.requests).toEqual([]);
    const disabled=await run("--local-retention-ms","0");
    expect(disabled).toMatchObject({code:0,data:{state:"ended",reportState:"not-retained"}});
    expect(await lookup(disabled.data.runId)).toMatchObject({state:"ended",reportState:"not-retained"});
    expect(await call("runs","wait",disabled.data.runId)).toMatchObject({code:0,status:"succeeded",data:{reportState:"not-retained"}});
    expect(await call("reports","get",disabled.data.reportId)).toMatchObject({code:2,error:{code:"report-not-retained"}});
    const original=await run();
    expect((await lookup(original.data.runId)).reportState).toBe("archived");
    const ticket=(await call("runs","prepare","--location","local","--target",target)).data.ticketId;
    const start=(...args:string[])=>call("runs","start","--ticket",ticket,"--intent","next",...args);
    expect((await start("--terminal-local-runs","101")).code).toBe(2);
    const next=await start("--terminal-local-runs","1","--terminal-local-bytes","1048576","--local-retention-ms","31536000000");
    expect(next.code).toBe(0);
    expect(await lookup(original.data.runId)).toMatchObject({state:"ended",reportState:"expired"});
    expect(await call("runs","wait",original.data.runId)).toMatchObject({code:0,status:"succeeded",data:{reportState:"expired"}});
    expect((await lookup(next.data.runId)).reportState).toBe("archived");
    expect((await call("reports","get",next.data.reportId)).data.items[0].passed).toBe(1);
    expect((await start()).data.runId).toBe(next.data.runId);
    const brief=await run("--local-retention-ms","1");
    expect(brief.code).toBe(0);
    expect(brief.data.verdict).toBe("passed");
    await new Promise(resolve=>setTimeout(resolve,100));
    expect(await lookup(brief.data.runId)).toMatchObject({state:"ended",reportState:"expired"});
    expect(await call("reports","get",brief.data.reportId)).toMatchObject({code:2,error:{code:"report-expired"}});
    expect(f.requests).toEqual(Array(4).fill({method:"GET",url:"/saved-case"}));
    const resume=(await call("runs","prepare","--location","local","--target",target)).data.ticketId;
    const admit=(count:string)=>call("runs","start","--ticket",resume,"--intent","resume","--journal-max-records",count);
    expect(await admit("4")).toMatchObject({code:2,status:"rejected",error:{code:"local_receipt_limit"}});
    expect(f.requests).toHaveLength(4);
    expect(await admit("5")).toMatchObject({code:0,data:{state:"ended"}});
    expect((await admit("4")).data.runId).toBe((await lookup("intent:resume")).runId);
    expect((await lookup(original.data.runId)).reportState).toBe("expired");
    expect(f.requests).toEqual(Array(5).fill({method:"GET",url:"/saved-case"}));
  } finally {process.exitCode=previous;await f.close();}
},45000);

it("reports lifecycle and access failures without echoing provider or host messages",()=>{
  const cases:[string,number|undefined,string][]=[
    ["MCP report-over-budget；PRIVATE_HOST",undefined,"report-over-budget"],
    ["MCP report-unreadable：PRIVATE_HOST",undefined,"report-unreadable"],
    ["MCP report-not-archived",undefined,"report-not-archived"],
    ["MCP report-execution-binding-mismatch",undefined,"report-unowned"],
    ["context-budget",undefined,"context-budget"],
    ["execution-outcome-uncertain",undefined,"execution-outcome-uncertain"],
    ["PRIVATE_HOST",403,"forbidden"],["PRIVATE_HOST",410,"report-expired"],
  ];
  for(const [reason,status,code] of cases){
    const failure=scopeFailure(reason,status);
    expect(failure?.code).toBe(code);
    expect(failure?.message).not.toContain("PRIVATE_HOST");
  }
  expect(scopeFailure("external report-expired PRIVATE_HOST")).toBeUndefined();
});

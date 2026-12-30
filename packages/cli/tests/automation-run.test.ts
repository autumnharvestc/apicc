import {readFileSync} from "node:fs";
import {join} from "node:path";
import {expect,it} from "vitest";
import {createDefaultRegistry} from "@apitern/core";
import {conclusion} from "../src/automation/runCommands.js";
import {reservations} from "../src/automation/reservations.js";
import {scopeFailure} from "../src/automation/scope.js";
import {runCli} from "../src/main.js";
import {localCaseExecutionFixture} from "./mcp-execution.fixture.js";

it("doctor reports the actual runtime without a project when plugins are off",async()=>{
  const lines:string[]=[];
  const previous=process.exitCode;
  try {
    const code=await runCli(["--no-plugins","--output","json","doctor"],createDefaultRegistry(),s=>lines.push(s),{loadPlugins:false});
    expect(code).toBe(0);
    expect(JSON.parse(lines[0]!)).toMatchObject({status:"succeeded",data:{node:process.versions.node,v8:process.versions.v8,controlled:expect.any(Array),configurationScopes:{runtime:"process",onlineProfile:"user",pluginInstall:"user",modelConnection:"user",assetBinding:"project"}}});
  }finally{process.exitCode=previous;}
});
it("reports runtime mismatches before dispatch without disclosing host details",()=>{
  for (const error of ["runtime-mismatch","runtime-mismatch: Node 24; V8 14; PRIVATE_TEST_TEXT"]) {
    const problem=scopeFailure(error);
    expect(problem?.code).toBe("runtime-mismatch");
    expect(problem?.message).toContain("apitern doctor");
    expect(problem?.message).not.toContain("PRIVATE_TEST_TEXT");
  }
  expect(scopeFailure("other-runtime-mismatch")).toBeUndefined();
});
it("keeps confirmed cancellation distinct from affected request failures",()=>{
  const report={retained:{summary:{items:[{status:"failed",failed:1}]}}} as unknown as Parameters<typeof conclusion>[0];
  expect(conclusion(report)).toBe("failed");
  expect(conclusion(report,"cancelled")).toBe("cancelled");
  expect(conclusion(report,"aborted")).toBe("cancelled");
  expect(conclusion(report,"passed")).toBe("failed");
});

it("B03 recovers a retained debug abort from recorded outcomes without changing an ordinary assertion failure",()=>{
  const saved=(kind:string,failureKind:string)=>({retained:{
    summary:{items:[{kind,failed:1}]},failures:{items:[{failureKind}]},
  }}) as unknown as Parameters<typeof conclusion>[0];
  expect(conclusion(saved("debug","aborted"),"failed")).toBe("cancelled");
  expect(conclusion(saved("debug","assertion"),"failed")).toBe("failed");
  expect(conclusion(saved("workflow","aborted"),"failed")).toBe("failed");
});

it("CLI private project tickets allow one start only, reopen an original report and refuse another checkout",async()=>{
  const f=await localCaseExecutionFixture(),other=await localCaseExecutionFixture();
  f.release(); other.release();
  const previous=process.exitCode;
  const cli=async(root:string,args:string[])=>{
    const lines:string[]=[];
    const code=await runCli(["--output","json","--workspace",root,...args],createDefaultRegistry(),s=>lines.push(s),
      {loadPlugins:false,mcpHomeDir:f.privateRoot});
    expect(lines).toHaveLength(1);
    return {code,...JSON.parse(lines[0]!)};
  };
  try {
    const command=async(root:string)=>{
      const p=(await cli(root,["projects","list"])).data.items[0].projectRef;
      return (...args:string[])=>cli(root,["--project",p,...args]);
    };
    const a=await command(f.workspaceRoot),b=await command(other.workspaceRoot);
    const row=(await a("cases","list")).data.items[0];
    const prep=()=>a("runs","prepare","--location","local","--target",row.targetRef);
    const unused=await prep();
    expect(unused.code).toBe(0);
    expect(unused.data).toMatchObject({targetRef:row.targetRef,requestSelection:"definition",destination:f.baseUrl,environmentSource:"none"});
    const discarded=unused.data.ticketId;
    expect((await a("runs","discard","--ticket",discarded)).code).toBe(0);
    const start=(id:string,intent="once")=>["runs","start","--ticket",id,"--intent",intent];
    expect((await a(...start(discarded))).code).toBe(2);
    const prepared=await prep();
    const id=prepared.data.ticketId;
    expect((await b(...start(id))).code).toBe(2);
    expect(f.requests).toEqual([]);
    const run=await a(...start(id));
    expect(run.code,JSON.stringify(run)).toBe(0);
    expect(run.data.state).toBe("ended");
    expect((await a(...start(id))).data.runId).toBe(run.data.runId);
    expect((await a(...start(id,"changed"))).code).toBe(2);
    expect((await a("runs","cancel",run.data.runId)).data.cancellation).toBe("already-ended");
    const history=await a("runs","get","intent:once");
    expect(history.data).toMatchObject({state:"ended",runId:run.data.runId});
    const filtered=await a("runs","list","--kind","debug","--name","saved","--actor","local","--verdict","passed","--location","local");
    expect(filtered.data.items.map((e:any)=>e.runId)).toEqual([run.data.runId]);
    expect((await a("runs","list","--verdict","failed")).data.items).toEqual([]);
    expect((await a("runs","list","--from","invalid")).code).toBe(2);
    const report=await a("reports","get",history.data.reportId);
    expect(report.data.items[0]).toMatchObject({passed:1,failed:0});
    const exported=await a("reports","export",history.data.reportId,"--runs-dir",join(f.privateRoot,"published"));
    expect(exported.code).toBe(0);
    expect(JSON.parse(readFileSync(exported.data.file,"utf8"))).toMatchObject({format:"retained-v1",sections:{summary:{items:[{passed:1}]}}});
    expect((await b("reports","get",history.data.reportId)).code).toBe(2);
    expect(f.requests).toEqual([{method:"GET",url:"/saved-case"}]);
    expect(other.requests).toEqual([]);
  } finally {process.exitCode=previous;await f.close();await other.close();}
},30000);

it("a cancel request reaches an active process only, never an unowned or closed receipt",async()=>{
  const f=await localCaseExecutionFixture();
  try {
    const db=reservations(f.privateRoot,"project");
    const id=db.issue({binding:"hash",expires:Date.now()+50000,location:{kind:"local"},revision:"v",targetRef:"target"});
    db.claim(id,"intent","first");
    expect(db.cancel("first")).toBe(false);
    db.attach(id,"case-run");
    expect(reservations(f.privateRoot,"other").cancel("case-run")).toBe(false);
    expect(db.cancel("case-run")).toBe(true);
    expect(db.stopped(id)).toBe(true);
    db.detach(id);
    expect(db.cancel("case-run")).toBe(false);
    expect(db.read(id,"intent").runId).toBe("case-run");
  }finally{await f.close();}
});

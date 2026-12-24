import {readFileSync} from "node:fs";
import {join} from "node:path";
import {expect,it} from "vitest";
import {createDefaultRegistry} from "@apicc/core";
import {reservations} from "../src/automation/reservations.js";
import {runCli} from "../src/main.js";
import {localCaseExecutionFixture} from "./mcp-execution.fixture.js";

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
    const report=await a("reports","get",history.data.reportId);
    expect(report.data.items[0]).toMatchObject({passed:1,failed:0});
    const exported=await a("reports","export",history.data.reportId,"--runs-dir",join(f.privateRoot,"published"));
    expect(exported.code).toBe(0);
    expect(JSON.parse(readFileSync(exported.data.file,"utf8"))).toMatchObject({format:"retained-v1",sections:{summary:{items:[{passed:1}]}}});
    expect((await b("reports","get",history.data.reportId)).code).toBe(2);
    expect(f.requests).toEqual([{method:"GET",url:"/saved-case"}]);
    expect(other.requests).toEqual([]);
  } finally {process.exitCode=previous;await f.close();await other.close();}
});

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

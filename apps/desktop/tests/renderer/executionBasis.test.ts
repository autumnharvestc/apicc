import {describe,expect,it} from "vitest";
import {createProjectSnapshot, type ApiRequest,type TestCase,type StressPlan} from "@apitern/core";
import {makeWorkspace,projectOne} from "../main/helpers/contract-assets.js";
import {caseVersion,revisionCheck} from "../../src/renderer/src/execution/resultVersion.js";
import {planEndLabel} from "../../src/renderer/src/execution/scenarioLoad.js";
describe("B2 evidence",()=>{
  it("compares the same snapshot digest and handles unavailable evidence",async()=>{
    const project=projectOne(makeWorkspace());
    const before=createProjectSnapshot(project).definitionRevision;
    expect(await revisionCheck(project)(before)).toMatchObject({changed:false,definitionRevision:before});
    project.variables.changed="new";
    expect((await revisionCheck(project)(before)).changed).toBe(true);
    expect(await revisionCheck(project)("6")).toMatchObject({changed:false,reason:"unverified"});
    expect((await revisionCheck(undefined)(before)).changed).toBe(false);
  });
  it("compares the effective definition, independent of labels and key order",()=>{
    const c={id:"1",scope:"base",name:"old",assertions:[{id:"a",expected:"201"}]} as unknown as TestCase;
    const req={method:"GET",url:"/a"} as unknown as ApiRequest;
    const a=caseVersion(c,req,{a:1,b:2});
    c.name="new";
    expect(caseVersion(c,req,{b:2,a:1})).toBe(a);
    expect(caseVersion(c,req,{a:1,b:3})).not.toBe(a);
    c.assertions[0]!.expected="200";
    expect(caseVersion(c,req,{a:1,b:2})).not.toBe(a);
    c.requestOverride=req;
    expect(caseVersion(c,undefined,{})).toBe(caseVersion(c,{...req, protocol:"http"} as ApiRequest,{}));
  });
  it("labels count plus time lanes without promising a wall time",()=>{
    const plan={scenarios:[{schedule:{load:{kind:"constant-vus"},termination:{maxIterations:3}}},{schedule:{load:{kind:"constant-vus"},termination:{durationMs:1000}}}],load:{kind:"constant-vus"},termination:{}} as unknown as StressPlan;
    expect(planEndLabel(plan,false)).toBe("混合结束条件");
    expect(planEndLabel(plan,true)).toContain("Mixed");
  });
});

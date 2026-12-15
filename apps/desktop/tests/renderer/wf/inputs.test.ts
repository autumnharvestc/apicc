import { describe, it, expect } from "vitest";
import { WorkflowSchema } from "@apicc/core/schema";
import { encodeEntry, inputIssue, variableChoices } from "../../../src/renderer/src/wf/inputs.js";

describe("typed input sets",()=>{
  const flow=WorkflowSchema.parse({executionVersion:2,id:"main",name:"orders",inputs:{item:{required:true},qty:{required:false,default:1}},
    nodes:[{id:"get",kind:"request",label:"Order",apiId:"a",caseId:"c"},{id:"use",kind:"noop"},{id:"outside",kind:"request",apiId:"b",caseId:"d"}],
    edges:[{id:"e",from:"get",to:"use"}]});
  it("distinguishes omitted, empty, null and false without interpreting a broken object as a string",()=>{
    expect(encodeEntry("text","")).toBe('""');
    expect(encodeEntry("auto","")).toBe("");
    expect(encodeEntry("auto","hello")).toBe('"hello"');
    expect(encodeEntry("text","false")).toBe('"false"');
    expect(encodeEntry("auto","false")).toBe("false");
    expect(encodeEntry("auto","{")).toBe("{");
    expect(inputIssue(flow,{item:null})).toBeUndefined();
    expect(inputIssue(flow,{qty:false})).toBe("item");
    expect(inputIssue(flow,{stale:0})).toBe("stale");
  });
  it("only offers values from predecessors and declared inputs",()=>{
    expect(variableChoices(flow,"use",id=>[id==="a"?"orderId":"wrong"])).toEqual([
      {name:"item",source:"inputs",owner:""},{name:"qty",source:"inputs",owner:""},{name:"orderId",source:"vars",owner:"Order"}
    ]);
  });
});

import { describe, it, expect } from "vitest";
import { WorkflowSchema } from "@apitern/core/schema";
import { encodeEntry, inputIssue, variableChoices, variablesInScope, sampleMatchesContext, latestPreview } from "../../../src/renderer/src/wf/inputs.js";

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

it("tracks structural and request references only downstream, and never follows literal values or cycles forever",()=>{
  const flow=WorkflowSchema.parse({executionVersion:2,id:"w",name:"orders",nodes:[
    {id:"a",kind:"request",apiId:"A",caseId:"c",label:"Source"},
    {id:"b",kind:"request",apiId:"B",caseId:"d"},
    {id:"n",kind:"assign",assignments:{target:{kind:"ref",source:"vars",path:["key"]}}},
    {id:"other",kind:"request",apiId:"B",caseId:"d"}],
    edges:[{id:"1",from:"a",to:"b"},{id:"2",from:"b",to:"n"},{id:"3",from:"n",to:"b"}]});
  const rows=variablesInScope(flow,"a",id=>id==="A"?{names:["key"],templates:[]}:{names:[],templates:["key"]});
  expect(rows).toMatchObject([{name:"key",owner:"a",uses:["b","n"]}]);
  expect(variablesInScope(flow,"n",()=>undefined).find(row=>row.name==="target")?.uses).toEqual([]);
});
it("never falls back to earlier attempts or shows private values",()=>{
  expect(latestPreview("id",[{published:true,name:{text:"id"},sensitive:true,value:{text:"secret"}}])).toBeUndefined();
  expect(latestPreview("id",[{published:true,name:{text:"id"},sensitive:false,value:{text:"123456789"}}])).toBe("12•••89");
  expect(latestPreview("id",[{published:false,name:{text:"id"},sensitive:false,value:{text:"123456789"}}])).toBeUndefined();
});

it("links terminal exports only to the final writer of a name",()=>{
  const flow=WorkflowSchema.parse({executionVersion:2,id:"w",name:"w",
    nodes:["a","b"].map(id=>({kind:"assign",id,assignments:{key:{kind:"literal",value:id}}})),
    edges:[{id:"e",from:"a",to:"b"}],outputs:{id:{kind:"ref",source:"vars",path:["key"]}}});
  expect(variablesInScope(flow,"b",()=>undefined).map(row=>[row.owner,row.exported])).toEqual([["a",false],["b",true]]);
});
it("does not transfer samples across environments, locations or ambiguous bindings",()=>{
  const same={environment:"A",snapshot:"A",scope:"base",evidence:"base",sameLocation:true};
  expect(sampleMatchesContext(same)).toBe(true);
  for(const diff of [{snapshot:"B"},{scope:"A"},{evidence:undefined},{sameLocation:false}])
    expect(sampleMatchesContext({...same,...diff})).toBe(false);
  expect(latestPreview("id",[{published:true,name:{text:"id"},sensitive:false,value:{text:"123456789",omitted:true}}])).toBeUndefined();
});

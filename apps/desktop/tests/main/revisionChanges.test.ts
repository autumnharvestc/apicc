import { it, expect } from "vitest";
import { ContractWorkspaceSchema } from "@apitern/core/schema";
import { workspaceFixture } from "../../../../packages/core/tests/helpers/contractFixtures.js";
import { revisionChanges, revisionItems, revisionDraft } from "../../src/shared/revisionChanges.js";

function setup(){
  const before=ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  const after=structuredClone(before);
  const collection=after.collections[0]!;
  const api=collection.apis[0]!;
  return {before,after,api,collection};
}
it("tracks a renamed API through moves by stable ID and compares specific fields",()=>{
  const {before,after,api,collection}=setup();
  api.contract.metadata.name="renamed";
  api.contract.metadata.version="7";
  collection.folders.push({id:crypto.randomUUID(),name:"new folder",apis:[collection.apis.shift()!],folders:[],postOperations:[],preOperations:[]});
  const rows=revisionChanges(before,after).filter(item=>item.asset==="api"&&item.id===api.contract.id);
  expect(rows).toHaveLength(1);
  expect(rows[0]?.change).toBe("moved");
  expect(rows[0]?.fields.map(row=>row.path)).toContain("metadata.version");
});
it("recovers a deleted item into a detached draft and refuses a missing parent",()=>{
  const {before,after,api,collection}=setup();
  const source=revisionItems(before).find(row=>row.id===api.contract.id)!;
  collection.apis.shift();
  const recovered=revisionDraft(after,before,source.key,"restored");
  expect(recovered.collections[0]!.apis.some(row=>row.contract.id===api.contract.id)).toBe(true);
  expect(collection.apis.some(row=>row.contract.id===api.contract.id)).toBe(false);
  after.collections.shift();
  expect(()=>revisionDraft(after,before,source.key,"restored")).toThrow("revision-parent");
});
it("does not equate a copied interface with the old object or expose request content in change rows",()=>{
  const {before,after,api}=setup();
  const source=revisionItems(before).find(row=>row.id===api.contract.id)!;
  api.documentation="do-not-display-raw";
  const changed=revisionChanges(before,after);
  expect(JSON.stringify(changed)).not.toContain("do-not-display-raw");
  const clone=revisionDraft(after,before,source.key,"copy",true);
  const copy=clone.collections[0]!.apis.find(row=>row.contract.metadata.name==="copy");
  expect(copy).toBeDefined();
  expect(copy!.contract.id).not.toBe(api.contract.id);
  expect(revisionChanges(after,clone).some(row=>row.change==="added")).toBe(true);
});

it("isolates sibling cases and follows only the consuming scenario and plan",()=>{
  const {after,api}=setup();
  const sibling={...structuredClone(api.cases[0]!),id:"another",name:"other"};
  api.cases.push(sibling);
  const edge={apiId:api.contract.id,caseId:api.cases[0]!.id};
  const related={id:"scenario",name:"scenario",nodes:[{kind:"request",...edge}]};
  const control={id:"other",name:"other",nodes:[{kind:"request",...edge,caseId:sibling.id}]};
  Object.assign(after,{workflows:[related,control],stressPlans:[
    {id:"load",name:"load",scenarios:[{target:{kind:"workflow",workflowId:related.id}}]},
    {id:"unrelated",name:"unrelated",scenarios:[{target:{kind:"workflow",workflowId:control.id}}]}
  ]});
  const before=structuredClone(after);
  api.cases[0]!.name="changed";
  const result=revisionChanges(before,after).find(x=>x.asset==="case")!;
  expect(result.affected.map(key=>JSON.parse(key)[1]).sort()).toEqual(["load","scenario"]);
});
it("reviews a narrower query enum without exposing request or example values",()=>{
  const {after,api}=setup();
  const schema={type:"string",enum:["hidden-one","hidden-two"]};
  Object.assign(api.contract.request,{parameters:[{name:"query",schema,example:"sensitive"}]});
  const before=structuredClone(after);
  schema.enum=["hidden-one","hidden-three"];
  const fields=revisionChanges(before,after).find(x=>x.asset==="api")!.fields;
  expect(fields).toContainEqual(expect.objectContaining({risk:"breaking",path:"request.parameters.0.schema.enum"}));
  expect(JSON.stringify(fields)).not.toMatch(/hidden|sensitive/);
});
it("refuses duplicated case names and never changes a sibling while restoring a case",()=>{
  const {before,after,api}=setup();
  const source=revisionItems(before).find(x=>x.asset==="case"&&x.parent===api.contract.id)!;
  expect(()=>revisionDraft(after,before,source.key,source.name,true)).toThrow("revision-name");
});

it("isolates an API restore from all its current cases, including additions",()=>{
  const {before,after,api}=setup();
  api.cases[0]!.name="new";
  api.cases.push({...structuredClone(api.cases[0]!),id:crypto.randomUUID(),name:"added"});
  const source=revisionItems(before).find(row=>row.asset==="api"&&row.id===api.contract.id)!;
  expect(revisionDraft(after,before,source.key,"restored").collections[0]!.apis[0]!.cases).toEqual(api.cases);
});
it("restores a deleted case to the current API even after it moved",()=>{
  const {before,after,api,collection}=setup();
  const source=revisionItems(before).find(row=>row.asset==="case"&&row.parent===api.contract.id)!;
  api.cases.shift();
  collection.folders.push({id:crypto.randomUUID(),name:"new folder",apis:[collection.apis.shift()!],folders:[],postOperations:[],preOperations:[]});
  expect(revisionDraft(after,before,source.key,"restored").collections[0]!.folders.at(-1)!.apis[0]!.cases.at(-1)!.name).toBe("restored");
});
it("restores only the directory and clears unselected optional settings",()=>{
  const {before,after,collection}=setup();
  delete before.collections[0]!.settings;
  Object.assign(collection,{settings:{requestSettings:{maxRedirects: 2}}});
  const source=revisionItems(before).find(row=>row.asset==="module")!;
  expect(revisionDraft(after,before,source.key,"restored").collections[0]!.settings).toBeUndefined();
  after.collections.shift();
  expect(revisionDraft(after,before,source.key,"restored").collections.at(-1)).toMatchObject({id:source.id,apis:[],folders:[]});
});

it("tracks response identity through reordering and reports added required properties and schema kind changes",()=>{
  const {after,api}=setup();
  const schema={kind:"object",properties:{},required:[] as string[]};
  const response={id:"second",status:"202",content:{json:{schema,examples:[]}}};
  const first={id:"first",status:"200",content:{json:{examples:[],schema:{kind:"array",items:{kind:"scalar",type:"string"},properties:{}}}}};
  Object.assign(api.contract,{responses:[first,response]});
  const before=structuredClone(after);
  api.contract.responses.reverse();
  expect(revisionChanges(before,after).flatMap(x=>x.fields)).toHaveLength(0);
  first.content.json.schema.kind="object";
  schema.required.push("order");
  Object.assign(schema.properties,{order:{kind:"scalar",type:"number"}});
  const fields=revisionChanges(before,after).flatMap(x=>x.fields);
  expect(fields.filter(x=>x.risk==="breaking").map(x=>x.path)).toEqual(expect.arrayContaining([
    "responses.200.content.json.schema.kind","responses.202.content.json.schema.required"
  ]));
});
it("follows only the physical case scope selected by a suite",()=>{
  const {after,api}=setup();
  const base=api.cases[0]!;
  const override={...structuredClone(base),scope:"other"};
  api.cases.push(override);
  Object.assign(after,{suites:[base,override].map(c=>({id:c.scope,name:c.scope,
    cases:[{apiId:api.contract.id,caseId:c.id,scope:c.scope}]}))});
  const before=structuredClone(after);
  override.name="updated";
  const fields=revisionChanges(before,after).find(x=>x.asset==="case")!;
  expect(fields.affected.map(key=>JSON.parse(key)[1])).toEqual(["other"]);
});
it("allows editing API version and description on a private draft without mutating either source",()=>{
  const {before,after,api}=setup();
  const source=revisionItems(before).find(x=>x.asset==="api"&&x.id===api.contract.id)!;
  const edited=revisionDraft(after,before,source.key,"draft",false,{version:"2.0",description:"updated"});
  expect(edited.collections[0]!.apis[0]!.contract.metadata).toMatchObject({version:"2.0",description:"updated"});
  expect(after).toEqual(before);
});
it("rejects a missing model dependency in a recovered API",()=>{
  const {before,after,api}=setup();
  const source=revisionItems(before).find(x=>x.asset==="api"&&x.id===api.contract.id)!;
  before.collections[0]!.apis[0]!.contract.responses=[{kind:"inline",id:crypto.randomUUID(),
    status:"200",description:"response",headers:{},content:{"application/json":{examples:[],schema:{kind:"modelRef",modelId:crypto.randomUUID()}}}}];
  expect(()=>revisionDraft(after,before,source.key,"updated")).toThrow("revision-dependency");
});

it("ignores arbitrary workflow inputs but tracks the invoked flow and lifecycle",()=>{
  const {after,api}=setup();
  const flow={id:"wf",name:"flow",executionVersion:2,status:"enabled",edges:[],nodes:[{kind:"noop",id:"noop"}],inputs:{apiId:{required:true}}};
  const plan={formatVersion:1,load:{kind:"constant-vus",vus:1},termination:{maxIterations:4},target:{kind:"workflow",workflowId:flow.id,inputs:{apiId:api.contract.id,nested:{modelId:"business-value"}}},
    lifecycle:{setup:{workflowId:"setup",inputs:{datasetId:"business-value"}}}};
  Object.assign(after,{workflows:[flow,{...flow,id:"setup",name:"setup"}],stressPlans:[{id:"plan",name:"plan",updatedAt:0,formatVersion:1,plan}]});
  const before=structuredClone(after);
  api.contract.metadata.name="Other";
  after.workflows[1]!.name="setup renamed";
  const changes=revisionChanges(before,after);
  const target=revisionItems(before).find(x=>x.asset==="stress")!;
  expect(changes.find(x=>x.asset==="api")?.affected).not.toContain(target.key);
  expect(changes.find(x=>x.id==="setup")?.affected).toContain(target.key);
  after.stressPlans=[];
  expect(()=>revisionDraft(after,before,target.key,"plan")).not.toThrow();
});

it("only exposes bounded, masked API description differences when explicitly requested", () => {
  const { before, after, api } = setup();
  const prefix = "shared paragraph ".repeat(200);
  before.collections[0]!.apis[0]!.contract.metadata.description = prefix + "V-169-A\nAuthorization: Bearer old-private";
  api.contract.metadata.description = prefix + "V-169-B\ntoken=next-private";
  const field = (showDescriptions: boolean) => revisionChanges(before, after, { showDescriptions })
    .find(item => item.asset === "api")!.fields.find(item => item.path === "metadata.description")!;
  expect(field(false)).toMatchObject({ before:"•", after:"•" });
  const compared = field(true);
  expect(compared.before).toContain("V-169-A");
  expect(compared.after).toContain("V-169-B");
  expect(compared.description).toMatchObject({ omitted:true, masked:true });
  expect(compared.before.length).toBeLessThan(430);
  expect(JSON.stringify(compared)).not.toContain("private");
});

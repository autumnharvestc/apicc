// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import type { ApiRequest, ComponentAsset, ParameterBinding } from "@apitern/core";
import { ContractProjectSchema } from "@apitern/core/schema";
import { parseRequestAddress } from "@apitern/core/request/address";
import { contractAssetFixture } from "../helpers/contract-assets.js";
import { previewRequest } from "../../../src/renderer/src/lib/requestPreview.js";
import RequestPreview from "../../../src/renderer/src/components/RequestPreview.vue";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";

enableAutoUnmount(afterEach);

it("summarises inherited variables without exposing secrets, inactive fields or query literals", async () => {
  const f = await contractAssetFixture();
  const request = (await f.api.apiGet(f.apiLocator)).api.contract.request;
  const parsed = parseRequestAddress("/{{key}}/{{missing}}?q={{secret}}&q=%7B%7Bliteral%7D%7D&no={{off}}");
  if (!parsed.ok) throw Error("fixture");
  parsed.query[2]!.enabled = false;
  const project = ContractProjectSchema.parse({id:crypto.randomUUID(),name:"demo", globals:{}, variables:{key:"project",secret:"secret-text"},
    environments:[{id:"a",name:"A",variables:{key:"a",host:"https://orders.example.test/private"},baseUrls:{}},
    {id:"b",name:"B",extends:"A",variables:{secret:"new-secret"},baseUrls:{}}]});
  const fields = { ...request, baseUrl:"{{host}}", path:parsed.path,query:parsed.query };
  const a = previewRequest(fields,project,{id:"orders",variables:{key:"module"}},"b",{key:"input"});
  expect(a.origin).toBe("https://orders.example.test");
  expect(a.rows).toEqual(expect.arrayContaining([
    {key:"key",scope:"parameter"},{key:"secret",scope:"environment",name:"B"},
    {key:"host",scope:"environment",name:"A"},{key:"missing",scope:"missing"}
  ]));
  expect(JSON.stringify(a)).not.toMatch(/secret-text|new-secret|literal|off|private/);
  expect(previewRequest(fields,project,{id:"orders",variables:{key:"module"}}).rows).toContainEqual({key:"key",scope:"collection"});
  expect(previewRequest(fields,project).rows).toContainEqual({key:"key",scope:"project"});
});
it("reports cycles and invalid environments without emitting their values", async () => {
  const f = await contractAssetFixture();
  const request = (await f.api.apiGet(f.apiLocator)).api.contract.request;
  const project = ContractProjectSchema.parse({id:crypto.randomUUID(),name:"demo",globals:{},variables:{one:"{{two}}",two:"{{one}}"}});
  const fields = {...request,baseUrl:"{{one}}"};
  expect(previewRequest(fields,project).rows.some(item=>item.scope === "cycle")).toBe(true);
  expect(previewRequest(fields,project).origin).toBe("");
  expect(()=>previewRequest(fields,project,undefined,"deleted")).toThrow();
});

function request(): Extract<ApiRequest,{protocol:"http"}> {
  return {protocol:"http",method:"POST",baseUrl:"https://shop.test",path:"/orders",query:[],pathParams:[],
    headers:[],cookies:[],body:{kind:"none"},auth:{kind:"none"}};
}
it("previews the runtime origin of legacy HTTP bases without revealing paths or accepting invalid targets", () => {
  const project = ContractProjectSchema.parse({id:crypto.randomUUID(),name:"demo",globals:{},
    variables:{host:"\thttps:SHOP.test:443/private \n",bad:"https:shop.test/a/../b",apiKey:"https:secret.test"}});
  const preview = (baseUrl:string) => previewRequest({...request(),baseUrl},project).origin;
  expect(preview("{{host}}")).toBe("https://shop.test");
  expect(preview("{{bad}}")).toBe("");
  expect(preview("{{apiKey}}")).toBe("");
});
function parameter(name:string, value:string, enabled=true): ParameterBinding {
  return {kind:"inline", id:crypto.randomUUID(), name, value, enabled, required:false,
    description:"{{documentation}}", schema:{kind:"scalar",type:"string",description:"{{schema}}"}};
}
const field = (key:string,value:string,enabled=true) => ({key,value,enabled});
const globals = {
  query:[field("q","{{overriddenQuery}}"),field("inherited","{{q}}"),field("escaped","\\{{literal}}"),field("unused","{{inactive}}",false)],
  headers:[field("X-Token","{{overriddenHeader}}"),field("x-other","{{header}}")],
  cookies:[field("sid","{{overriddenCookie}}"),field("{{cookieKey}}","{{cookieValue}}")],
  body:[field("id","{{overriddenBody}}"),field("inherited","{{form}}")],
};
const keys = (preview:ReturnType<typeof previewRequest>) => preview.rows.map(row=>row.key).sort();

it("scans only active templates across the nested container path and the current request", () => {
  const project = ContractProjectSchema.parse({id:crypto.randomUUID(),name:"demo",globals:{ headers:[field("X-old","{{unused}}")] }});
  const input = request();
  input.query = [parameter("q", "{{last}}")];
  input.appendQueryKeys = ["q"];
  const preview = previewRequest(input, project, { id: "orders", variables: {} }, undefined, {}, [
    { headers: [field("x-old","",false)], pathPrefix: "{{prefix}}", query: [field("q","{{first}}")],
      auth: { kind: "basic", username: "{{user}}", password: { id: "private", policy: "test-auto" } } },
    { headers: [field("X-nested","{{role}}")] },
  ]);
  expect(keys(preview)).toEqual(["first", "last", "prefix", "role", "user"]);
});

it("previews only active request fields and effective project globals, including disabled overrides", () => {
  const project = ContractProjectSchema.parse({id:crypto.randomUUID(),name:"demo",globals,variables:{cookieKey:"session"}});
  const input = request();
  input.query = [parameter("q","{{off}}",false)];
  input.headers = [parameter("x-token","{{localHeader}}")];
  input.cookies = [parameter("sid","{{localCookie}}")];
  input.body = {kind:"urlencoded",fields:[{id:crypto.randomUUID(),name:"id",value:"{{ignored}}",enabled:false}]};
  expect(keys(previewRequest(input,project))).toEqual(["cookieKey","cookieValue","form","header","localCookie","localHeader","q"]);
  input.headers.push(parameter("COOKIE","{{explicitCookie}}"));
  input.body = {kind:"json",content:'{"token":"{{body}}"}',schema:{kind:"scalar",type:"string",description:"{{schema}}" }};
  expect(keys(previewRequest(input,project))).toEqual(["body","explicitCookie","header","localHeader","q"]);
  input.body = {kind:"multipart",entries:[
    {id:crypto.randomUUID(),kind:"text",name:"{{unusedName}}",value:"{{text}}",enabled:true},
    {id:crypto.randomUUID(),kind:"file",name:"document",file:{path:"/{{filePath}}"},filename:"{{filename}}",enabled:true},
  ]};
  input.auth = {kind:"basic",username:"{{user}}",password:{id:"{{credentialId}}",policy:"test-auto"}};
  expect(keys(previewRequest(input,project))).toEqual(["explicitCookie","header","localHeader","q","text","user"]);
});

it("matches protocol and environment fallback without showing credentials or a truncated host", () => {
  const project = ContractProjectSchema.parse({id:crypto.randomUUID(),name:"demo",globals:{},variables:{blank:"",secret:"private-host"},
    environments:[{id:"demo",name:"Demo",variables:{},baseUrls:{orders:"ws://socket.test/room"}}]});
  const ws: ApiRequest = {...request(),protocol:"websocket",baseUrl:"{{blank}}",message:"{{message}}"};
  const preview = previewRequest(ws,project,{id:"orders",variables:{}},"demo");
  expect(preview.origin).toBe("ws://socket.test");
  expect(keys(preview)).toEqual(["blank","message"]);
  for (const baseUrl of ["ws://invalid.test","https://name:pass@secret.test","https://{{secret}}.test","https://host.test/?key=secret"]) {
    expect(previewRequest({...request(),baseUrl},project).origin).toBe("");
  }
  project.variables.host = "https://shop.test/" + "x".repeat(10_000);
  expect(previewRequest({...request(),baseUrl:"{{host}}"},project).origin).toBe("");
});

it("limits nested template expansion without claiming a cycle for unrelated variables", () => {
  const project = ContractProjectSchema.parse({id:crypto.randomUUID(),name:"demo",globals:{}});
  for (let i=0; i<80; i++) project.variables["v"+i] = "{{v" + (i+1) + "}}{{v" + (i+1) + "}}";
  const preview = previewRequest({...request(),baseUrl:"{{v0}}",path:"/{{missing}}"},project);
  expect(preview.origin).toBe("");
  expect(preview.rows.length).toBeLessThan(50);
  expect(preview.rows.some(row=>row.scope==="cycle")).toBe(false);
  expect(preview.rows).toContainEqual({key:"missing",scope:"missing"});
});

it("keeps loaded request previews on the selected folder and discards the previous template list", async () => {
  const {i18n} = createI18nInstance();
  const moduleId = crypto.randomUUID(), folderId = crypto.randomUUID();
  const project = ContractProjectSchema.parse({id:crypto.randomUUID(),name:"demo",globals:{},collections:[{
    id: moduleId, name: "Orders", settings: { pathPrefix: "{{version}}" },
    folders: [{ id: folderId, name: "Orders", settings: { headers: [field("X-Role", "{{nestedRole}}")] } }],
  }]});
  const wrapper = mount(RequestPreview, {props:{request:request(),project,collectionId:moduleId,folderIds:[folderId]},
    global:{plugins:[i18n]}});
  await flushPromises();
  const content = () => document.body.querySelector('[data-testid="request-preview"]')!.textContent;
  expect(content()).toContain("nestedRole");
  await wrapper.setProps({ folderIds: [] });
  await flushPromises();
  expect(content()).toContain("version");
  expect(content()).not.toContain("nestedRole");
});

it("uses local project defaults and referenced parameter and auth names without fetching credentials", async () => {
  const f = await contractAssetFixture();
  const {i18n} = createI18nInstance();
  const authId = crypto.randomUUID(), paramId = crypto.randomUUID();
  const components: ComponentAsset[] = [
    {formatVersion:1,id:paramId,name:"Header",description:"",kind:"parameter",definition:{location:"header",name:"x-token",required:false,description:"",schema:{kind:"scalar",type:"string"}}},
    {formatVersion:1,id:authId,name:"Auth",description:"",kind:"auth",definition:{kind:"apikey",name:"{{authName}}",placement:"header",value:{id:"{{credentialId}}",policy:"test-auto"}}},
  ];
  vi.spyOn(f.api,"globalsGet").mockResolvedValue({...globals,variables:{q:"sensitive-value"}});
  const input = request();
  input.auth={kind:"componentRef",componentId:authId,expectedKind:"auth"};
  input.headers=[{kind:"componentRef",componentId:paramId,expectedKind:"parameter",id:crypto.randomUUID(),value:"{{localHeader}}"}];
  mount(RequestPreview, {props:{request:input,components,collectionId:f.apiLocator.collectionId,
    local:{api:f.api,node:f.project,locator:f.projectLocator}},global:{plugins:[i18n]}});
  await flushPromises();
  const table = document.body.querySelector('[data-testid="request-preview"] table')!;
  expect(table.textContent).toContain("authName");
  expect(table.textContent).toContain("localHeader");
  expect(table.textContent).toContain("header");
  expect(table.textContent).not.toMatch(/overriddenHeader|credentialId|sensitive-value|literal|inactive/);
});

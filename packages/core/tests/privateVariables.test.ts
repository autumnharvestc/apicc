import {it,expect} from "vitest";
import { applicablePrivateVariables, bindPrivateVariables, privateEnvironmentReader, privateLayer } from "../src/credentials/privateVariables.js";
import { collectCredentialMarkersForRequests } from "../src/credentials/output.js";
import { resolveExecutionEnvironment } from "../src/domain/executionSelection.js";
import { mergedEnvVars } from "../src/domain/envChain.js";
import type { ContractProject } from "../src/shared.js";
it("isolates private values per run, keeps environment precedence and protects encoded outputs",()=>{
  const project={variables:{value:"global"},environments:[
    {id:"a",name:"parent",variables:{x:"shared",y:"default"},baseUrls:{m:"url"}},
    {id:"b",name:"child",extends:"parent",variables:{x:"child"},baseUrls:{}}]} as unknown as ContractProject;
  const original=JSON.stringify(project);
  const raw={resolve(){return ""},versions:{}};
  const entries=[{name:"value",value:"my+value 100%"},{environmentId:"a",name:"x",value:"parentPrivate"},{environmentId:"a",name:"y",value:"maskedValue"}];
  expect(applicablePrivateVariables(project,entries,"b")).toEqual([entries[0],entries[2]]);
  expect(applicablePrivateVariables(project,entries)).toEqual([entries[0]]);
  const b=bindPrivateVariables(raw,[...entries,{name:"host",value:"https://MyHost.example:443"}]);
  entries[0]!.value="mutated";
  expect(privateLayer(project.variables,b).value).toBe("my+value 100%");
  const readVariables = privateEnvironmentReader(b);
  expect(resolveExecutionEnvironment(project,"m","b",readVariables).variables).toEqual({x:"child",y:"maskedValue",baseUrl:"url"});
  expect(mergedEnvVars(project.environments[1]!,project,readVariables)).toEqual({x:"child",y:"maskedValue"});
  expect(resolveExecutionEnvironment(project,"m","b").variables).toEqual({x:"child",y:"default",baseUrl:"url"});
  expect(mergedEnvVars(project.environments[1]!,project)).toEqual({x:"child",y:"default"});
  expect(collectCredentialMarkersForRequests(project,[],b)).toEqual(expect.arrayContaining(["my+value 100%","my%2Bvalue+100%25","my%2Bvalue%20100%25","https://myhost.example","myhost.example"]));
  expect(JSON.stringify(b)).not.toContain("maskedValue");
  expect(JSON.stringify(project)).toBe(original);
  expect(collectCredentialMarkersForRequests(project,[],raw)).toEqual([]);
});

it("recognises normalized private hosts, Unicode labels, and WebSocket URLs",()=>{
  const project={variables:{},environments:[]} as unknown as ContractProject;
  const binding=bindPrivateVariables({resolve(){return ""},versions:{}},[
    {name:"endpoint",value:"PrivateTenant.test/team"},{name:"tenant",value:"QAPrivate42"},{name:"region",value:"区域"},{name:"server",value:"wss://PrivateServer.test:443/socket"}
  ]);
  expect(collectCredentialMarkersForRequests(project,[],binding)).toEqual(expect.arrayContaining([
    "qaprivate42","privatetenant.test/team","privatetenant.test",new URL("https://区域.test").hostname.split(".")[0],"privateserver.test"
  ]));
});

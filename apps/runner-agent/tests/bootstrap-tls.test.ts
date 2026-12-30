import { expect, it } from "vitest";
import { createServer } from "node:https";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrapAgent } from "../src/bootstrap.js";
import { defaultAgentConfig } from "@apitern/execution/contract";

it.each(["2", undefined])("does not poll or upload when registration reports another or absent agent ID (%s)",async agentId=>{
  const root=await mkdtemp(join(tmpdir(),"apicc-runtime-id-")),tokenFile=join(root,"token");
  const controller=new AbortController(),baseUrl="https://control.test/api/v1",paths:string[]=[];
  let claimed:unknown;
  await writeFile(tokenFile,"synthetic-test-identity");
  try {
    const fetcher:typeof fetch=async(input,init)=>{
      paths.push(String(input));
      if(paths.length>1){controller.abort();throw new Error("unexpected request");}
      const body=JSON.parse(String(init?.body));
      claimed=body.agentId;
      return Response.json({registered:true,agentId,sessionId:body.sessionId,serverId:baseUrl,configuration:{configVersion:"0",config:defaultAgentConfig}});
    };
    await expect(bootstrapAgent({baseUrl,agentId:"1",tokenFile,dataDirectory:join(root,"data")},controller.signal,{fetch:fetcher})).rejects.toThrow();
    expect(claimed).toBe("1");
    expect(paths).toEqual([baseUrl+"/runner/runtime"]);
  } finally { controller.abort();await rm(root,{recursive:true,force:true}); }
});

it("reuses one session and identity through a transient failure before any poll",async()=>{
  const root=await mkdtemp(join(tmpdir(),"apicc-cold-register-")),tokenFile=join(root,"token");
  const controller=new AbortController(),baseUrl="https://control.test/api/v1";
  const sessions:string[]=[],paths:string[]=[],identities:string[]=[];
  const config={...defaultAgentConfig,reconnectMinMs:1,reconnectMaxMs:2};
  const timer=setTimeout(()=>controller.abort(),3000);
  try {
    await writeFile(tokenFile,"first-synthetic-identity");
    const fetcher:typeof fetch=async(input,init)=>{
      paths.push(String(input).split("/").at(-1)!);
      identities.push(new Headers(init?.headers).get("authorization")??"");
      if(String(input).endsWith("/runtime")){
        const body=JSON.parse(String(init?.body));
        sessions.push(body.sessionId);
        if(sessions.length===1){
          await writeFile(tokenFile,"other-synthetic-identity");
          return Response.json({}, {status:503});
        }
        return Response.json({registered:true,agentId:body.agentId,sessionId:body.sessionId,serverId:baseUrl,configuration:{configVersion:"0",config}});
      }
      if(String(input).endsWith("/poll"))controller.abort();
      return Response.json({deliveries:[],commands:[]});
    };
    await bootstrapAgent({baseUrl,agentId:"1",tokenFile,bootstrapConfig:config,dataDirectory:join(root,"data")},controller.signal,{fetch:fetcher});
    expect(paths.slice(0,2)).toEqual(["runtime","runtime"]);
    expect(paths.filter(path=>path==="poll")).toHaveLength(1);
    expect(new Set(sessions).size).toBe(1);
    expect(new Set(identities)).toEqual(new Set(["Bearer first-synthetic-identity"]));
  } finally {clearTimeout(timer);controller.abort();await rm(root,{recursive:true,force:true});}
});

// Catches mixing the installed dispatcher's protocol with a different built-in fetch version.
it("production bootstrap reaches real HTTPS using its independent CA with certificate verification", async () => {
  const file = (name: string) => readFile(new URL(`../../../packages/core/tests/http/fixtures/network/${name}`, import.meta.url), "utf8");
  const [ca, cert, key] = await Promise.all([file("synthetic-target-ca.pem"), file("synthetic-target-server.pem"), file("synthetic-target-server.key")]);
  const root = await mkdtemp(join(tmpdir(), "apicc-bootstrap-tls-"));
  const controller = new AbortController(); let registrations = 0, polls = 0;
  let baseUrl = "";
  const control = createServer({ cert, key }, (request, response) => {
    let text = ""; request.on("data", bytes => { text += bytes; }); request.on("end", () => {
      response.setHeader("content-type", "application/json");
      if (request.url === "/api/v1/runner/runtime") { registrations++; const body = JSON.parse(text); response.end(JSON.stringify({ registered: true, agentId:body.agentId, sessionId: body.sessionId, serverId: baseUrl, configuration: { configVersion: "0", config: defaultAgentConfig } })); }
      else { response.end('{"deliveries":[],"commands":[]}'); if (request.url === "/api/v1/runner/poll") { polls++; queueMicrotask(() => controller.abort()); } }
    });
  });
  await new Promise<void>(resolve => control.listen(0, "127.0.0.1", resolve)); baseUrl = `https://127.0.0.1:${(control.address() as { port: number }).port}/api/v1`;
  const tokenFile = join(root, "token"), caFile = join(root, "ca.pem"); await writeFile(tokenFile, "t11-synthetic-control-token"); await writeFile(caFile, ca);
  const timer = setTimeout(() => controller.abort(new Error("Control readiness was not observed")), 3000);
  try {
    await expect(bootstrapAgent({ baseUrl, agentId: "1", tokenFile, trustedCaFile: caFile, dataDirectory: join(root, "data") }, controller.signal)).resolves.toBeUndefined();
    expect(registrations).toBeGreaterThan(0);
    expect(polls).toBeGreaterThan(0);
  } finally { clearTimeout(timer); controller.abort(); control.closeAllConnections(); await new Promise<void>(resolve => control.close(() => resolve())); await rm(root, { recursive: true, force: true }); }
});

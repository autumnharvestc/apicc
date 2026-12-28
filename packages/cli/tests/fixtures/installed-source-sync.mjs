// Copy this probe beside an independently installed client. All application imports resolve there.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash,randomUUID} from "node:crypto";
import {once} from "node:events";
import {constants,existsSync} from "node:fs";
import {access,mkdir,mkdtemp,readFile,rm} from "node:fs/promises";
import {createServer} from "node:https";
import {tmpdir} from "node:os";
import {isAbsolute,join} from "node:path";
import {pathToFileURL} from "node:url";
import {prepareNetworkRun} from "@apicc/core";
import {createSourceHost} from "@apicc/execution/source-host";

const entry=import.meta.resolve("@apicc/execution/source-host");
const {resolveOwnedProcessHelper,sourceToolEnvironment}=await import(new URL("./tools.js",entry));
const win=process.platform==="win32";
const gitPath=process.env.APICC_TEST_GIT??(win?"C:/Program Files/Git/cmd/git.exe":"/usr/bin/git");
assert(isAbsolute(gitPath),"APICC_TEST_GIT must be the absolute path of the trusted Git executable");
await access(gitPath,constants.X_OK);
const requireWindows=win||process.argv.includes("--portable");
if(requireWindows){
  await resolveOwnedProcessHelper(entry);
  const source=await readFile(new URL("./owned-process.cs",entry));
  const manifest=JSON.parse(await readFile(new URL("./owned-process.resource.json",entry),"utf8"));
  assert.equal(createHash("sha256").update(source).digest("hex"),manifest.sourceSha256);
}

const root=await mkdtemp(join(tmpdir(),"apicc-installed-source-"));
const cert=name=>readFile(new URL("./synthetic-target-"+name,import.meta.url),"utf8");
const env=sourceToolEnvironment({gitPath},root);
const git=(args,input)=>execFileSync(gitPath,args,{env,cwd:root,input,windowsHide:true,timeout:10000});
const content="openapi: 3.0.3\ninfo: {title: Local fixture, version: '1'}\npaths: {}\n";
let server,readDirectory,retained=false,released=0,uploads=0;
try{
  // Never touch consumer package files when exercising the missing-resource diagnostic.
  await assert.rejects(resolveOwnedProcessHelper(pathToFileURL(join(root,"process.js")).href),
    {code:"SYNC_PROCESS_HELPER_UNAVAILABLE"});
  const repo=join(root,"sample.git");
  const template=join(root,"empty-template");
  await mkdir(template);
  git(["init","--bare","--initial-branch=main","--template="+template,repo]);
  const blob=git(["-C",repo,"hash-object","-w","--stdin"],content).toString().trim();
  const tree=git(["-C",repo,"mktree"],"100644 blob "+blob+"\topenapi.yaml\n").toString().trim();
  const commit=git(["-C",repo,"-c","user.name=Fixture","-c","user.email=fixture@example.invalid",
    "commit-tree",tree,"-m","Synthetic API"]).toString().trim();
  git(["-C",repo,"update-ref","refs/heads/main",commit]);
  server=createServer({cert:await cert("server.pem"),key:await cert("server.key")},async(req,res)=>{
    try{
      const discovery=req.method==="GET" && req.url==="/sample.git/info/refs?service=git-upload-pack";
      const fetch=req.method==="POST" && req.url==="/sample.git/git-upload-pack";
      if(!discovery&&!fetch){res.writeHead(404);res.end();return;}
      const input=[];
      let bytes=0;
      for await(const chunk of req){
        bytes+=chunk.length;
        if(bytes>65536)throw Error("unexpected request");
        input.push(chunk);
      }
      const output=git(["upload-pack","--stateless-rpc",...(discovery?["--advertise-refs"]:[]),repo],Buffer.concat(input));
      res.writeHead(200,{"Content-Type":"application/x-git-upload-pack-"+(discovery?"advertisement":"result")});
      if(discovery)res.write("001e# service=git-upload-pack\n0000");
      else uploads++;
      res.end(output);
    }catch{res.writeHead(500);res.end();}
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const origin="https://localhost:"+server.address().port;
  const prepared=await prepareNetworkRun({
    scope:{canonicalRoot:root,project:{workspaceId:"fixture",groupId:"fixture",projectId:"fixture"}},
    selection:{kind:"direct"},secretStore:{},
    store:{load:async()=>({revision:"1",configuration:{formatVersion:1,profiles:[],environmentSelections:[]}})}
  });
  const host=createSourceHost({
    git:{tools:{gitPath},async createPrivateRead(){
      const directory=readDirectory=await mkdtemp(join(root,"read-"));
      if(win){
        const windows=join(process.env.SystemRoot,"System32");
        const sid=execFileSync(join(windows,"whoami.exe"),["/user","/fo","csv","/nh"],
          {encoding:"utf8",windowsHide:true}).trim().split(",")[1].replaceAll('"',"");
        execFileSync(join(windows,"icacls.exe"),[directory,"/inheritance:r","/grant:r","*"+sid+":(OI)(CI)F"],{windowsHide:true});
      }
      return {directory,collect:()=>rm(directory,{recursive:true,force:true}),retainUncollected:async()=>{retained=true;}};
    }},
    captureNetwork:async()=>({prepared,policyIdentity:"local-test",materialIdentity:"local-test",
      approveDestination:(url,address)=>url.origin===origin&&address.address==="127.0.0.1"}),
    resolveAddresses:async()=>[{address:"127.0.0.1",family:4}]
  });
  const result=await host.readSource({formatVersion:1,source:{
    formatVersion:1,kind:"git-https",id:randomUUID(),moduleId:randomUUID(),revision:"1",
    repositoryUrl:origin+"/sample.git",ref:"refs/heads/main",filePath:"openapi.yaml"},
    deadlineAtMs:Date.now()+40000,budget:{connectTimeoutMs:5000,maxAttempts:1,maxSourceBytes:65536,gitDiskThresholdBytes:33554432}
  },{leaseId:"local-fixture",tls:{caPem:await cert("ca.pem")},release:async()=>{released++;}});
  assert.equal(result.status,"read");
  assert.equal(result.rawText,content);
  assert.equal(result.upstream.commitOid,commit);
  assert.equal(result.upstream.blobOid,blob);
  assert(uploads>0);
  assert.equal(released,1);
  assert(readDirectory&&!existsSync(readDirectory)&&!retained);
  console.log(JSON.stringify({platform:process.platform,windowsResource:requireWindows,status:result.status,uploads,released}));
}finally{
  if(server?.listening)await new Promise(resolve=>server.close(resolve));
  if(!retained)await rm(root,{recursive:true,force:true,maxRetries:3});
}

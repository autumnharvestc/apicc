import {createServer,type Server} from 'node:http';
import {mkdtempSync,mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,relative,resolve} from 'node:path';
import {afterAll,beforeAll,expect,it} from 'vitest';
import {createDefaultRegistry,createProjectSnapshot,fileStorage,type Workspace} from '@apitern/core';
import {findWorkspaceRoot,registerLegacyStressWorkerAdapter,runCli} from '../src/main.js';
import {createMcpSource} from '../src/mcp/source.js';
import {readLegacyRequest} from '../src/legacyScope.js';

let sandbox:string,root:string,origin:string,server:Server,workspace:Workspace;
const ids={workspace:'00000000-0000-4000-8000-000000000001',group:'00000000-0000-4000-8000-000000000002',project:'00000000-0000-4000-8000-000000000003',collection:'00000000-0000-4000-8000-000000000004',api:'00000000-0000-4000-8000-000000000005'};
const apiPath=`groups/${ids.group}/projects/${ids.project}/collections/${ids.collection}/apis/${ids.api}`;
const requests:string[]=[];
beforeAll(async()=>{
  sandbox=mkdtempSync(join(tmpdir(),'apicc-cli-relative-'));root=join(sandbox,'workspace with spaces');mkdirSync(root);
  server=createServer((request,response)=>{requests.push(request.url??'');request.resume();response.setHeader('content-type','application/json');response.end('{"ok":true}');});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));origin=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
  workspace={formatVersion:1,id:ids.workspace,name:'Relative path fixture',variables:{},groups:[{id:ids.group,name:'Group',projects:[{id:ids.project,name:'Project',variables:{},globals:{query:[],headers:[],cookies:[],body:[]},models:[],components:[],workflows:[],environments:[],stressPolicy:{trustedOrigins:[origin]},collections:[{id:ids.collection,name:'Collection',variables:{},preOperations:[],postOperations:[],folders:[],apis:[{contract:{formatVersion:1,id:ids.api,metadata:{name:'Saved request',description:'',tags:[],version:'1',status:'published'},request:{protocol:'http',method:'GET',baseUrl:origin,path:'/relative-workspace',pathParams:[],query:[],headers:[],cookies:[],auth:{kind:'none'},body:{kind:'none'}},responses:[]},documentation:'',cases:[{id:'base',name:'Saved case',scope:'base',parameters:{},preOperations:[],postOperations:[],assertions:[{id:'status',target:'status',match:'first',op:'eq',expected:'200'}]}]}]}]}]}]};
  const initial=await fileStorage.load(root);await fileStorage.save(root,workspace,{expectedRevision:initial.revision,deletions:[]});
});
afterAll(async()=>{
  await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
  expect(dirname(sandbox)).toBe(resolve(tmpdir()));rmSync(sandbox,{recursive:true,force:true});
});
it.each(['relative','absolute'] as const)('validates a real saved workspace with a %s root including spaces',async kind=>{
  const logs:string[]=[];
  const input=kind==='relative'?relative(process.cwd(),root):root;
  expect(await runCli(['validate',input],createDefaultRegistry(),line=>logs.push(line),{loadPlugins:false})).toBe(0);
  expect(logs).toContain('工作区校验通过，未发现问题文件');
});
it('accepts the current directory as a workspace validation root',async()=>{
  const previous=process.cwd();process.chdir(root);
  try{expect(await runCli(['validate','.'],createDefaultRegistry(),()=>{},{loadPlugins:false})).toBe(0);}
  finally{process.chdir(previous);}
});
it('returns an absolute discovered root when the starting directory is relative',()=>{
  const nested=join(root,'nested');mkdirSync(nested);
  expect(findWorkspaceRoot(relative(process.cwd(),nested))).toBe(root);
});
it('discovers either root, keeps the MCP identity and never falls back past an ambiguous or invalid inner root',async()=>{
  const outer=join(sandbox,'parent'),inner=join(outer,'child'),nested=join(inner,'nested');
  mkdirSync(nested,{recursive:true});
  const current=join(inner,'apitern.workspace.yaml'),legacy=join(inner,'apicc.workspace.yaml');
  const seed='formatVersion: 1\nid: '+ids.workspace+'\nname: Manual\nvariables: {}\ngroupOrder: []\n';
  writeFileSync(join(outer,'apicc.workspace.yaml'),seed);
  writeFileSync(current,seed);
  expect(findWorkspaceRoot(nested)).toBe(inner);
  const source=await createMcpSource({workspace:inner});
  const identity=source.identity;
  await source.close();
  renameSync(current,legacy);
  expect(findWorkspaceRoot(nested)).toBe(inner);
  const old=await createMcpSource({workspace:inner});
  try{
    expect(identity.rootIdentity).toBeTruthy();
    expect(old.identity).toMatchObject({kind:'local',rootIdentity:identity.rootIdentity});
    writeFileSync(current,seed);
    expect(()=>findWorkspaceRoot(nested)).toThrow(/配置冲突/);
    await expect(old.projects(new AbortController().signal)).rejects.toThrow(/配置冲突/);
    await expect(runCli(['mcp','--workspace',inner],createDefaultRegistry(),()=>{},{loadPlugins:false})).rejects.toThrow(/配置冲突/);
    const previous=process.exitCode;
    try{
      const count=requests.length;
      for(const explicit of [true,false]){
        const lines:string[]=[],previousDir=process.cwd();
        try {
          process.chdir(nested);
          const args=['--output','json','debug',apiPath,...(explicit?['--root',inner]:[]),'--case','base','--scope','base','--no-history'];
          expect(await runCli(args,createDefaultRegistry(),line=>lines.push(line),{loadPlugins:false})).toBe(2);
          expect(lines).toHaveLength(1);
          expect(JSON.parse(lines[0]!)).toMatchObject({status:'rejected',error:{code:'workspace-config-conflict'}});
          expect(lines[0]).not.toContain(inner);
          expect(requests.length).toBe(count);
        } finally { process.chdir(previousDir); }
      }
      for(const args of [['validate'],['projects','list']]){
        const lines:string[]=[];
        const code=await runCli(['--output','json','--workspace',inner,...args],createDefaultRegistry(),line=>lines.push(line),{loadPlugins:false});
        expect(code).toBe(args[0]==='validate'?1:2);
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain('apitern.workspace.yaml');
        expect(lines[0]).toContain('apicc.workspace.yaml');
        expect(lines[0]).not.toContain(ids.workspace);
        expect(lines[0]).not.toContain('Manual');
      }
    }finally{process.exitCode=previous;}
    expect(readFileSync(current,'utf8')).toBe(seed);
    expect(readFileSync(legacy,'utf8')).toBe(seed);
  }finally{await old.close();}
  const invalid=join(outer,'bad');
  mkdirSync(join(invalid,'apitern.workspace.yaml'),{recursive:true});
  expect(()=>findWorkspaceRoot(invalid)).toThrow(/普通文件/);
});
it.each(['apitern.workspace.yaml','apicc.workspace.yaml'])('rejects nested legacy execution inputs beyond %s',name=>{
  const outer=join(sandbox,'external-'+name),inner=join(outer,'child');
  mkdirSync(inner,{recursive:true});
  writeFileSync(join(inner,name),'metadata');
  writeFileSync(join(inner,'request.json'),'{}');
  expect(()=>readLegacyRequest(outer,'child/request.json',{workspaceId:ids.workspace,groupId:ids.group,projectId:ids.project}))
    .toThrow(/工作区根/);
});
it('runs an admitted saved case from a relative worker workspace without changing its fixed definition',async()=>{
  const loaded=await fileStorage.load(root),project=loaded.workspace.groups[0]!.projects[0]!;
  const out:string[]=[],before=requests.length;
  const code=await runCli(['stress-worker',apiPath,'--case','base','--concurrency','1','--iterations','1','--shard-id','relative-root','--workspace',relative(process.cwd(),root),'--definition-revision',createProjectSnapshot(project).definitionRevision,'--credential-versions','{}','--allow-target',origin],createDefaultRegistry(),()=>{},{loadPlugins:false,legacyStressWorkerAdapter:registerLegacyStressWorkerAdapter,networkPrivateRoot:join(sandbox,'network'),workerOut:line=>out.push(line),workerErr:()=>{}});
  expect(code).toBe(0);expect(JSON.parse(out.at(-1)!)).toMatchObject({ok:true,shardId:'relative-root',samples:[{status:200,ok:true}]});expect(requests.slice(before)).toEqual(['/relative-workspace']);
});
it('preserves existing relative debug-root and canonical MCP source behavior',async()=>{
  const input=relative(process.cwd(),root),logs:string[]=[],before=requests.length;
  expect(await runCli(['debug',apiPath,'--root',input,'--case','base','--scope','base','--no-history'],createDefaultRegistry(),line=>logs.push(line),{loadPlugins:false,networkPrivateRoot:join(sandbox,'debug-network')})).toBe(0);
  expect(JSON.parse(logs[0]!).outcomes[0].passed).toBe(true);expect(requests.slice(before)).toEqual(['/relative-workspace']);
  const source=await createMcpSource({workspace:input,registry:createDefaultRegistry()});
  try{expect((await source.readProject(ids.project,new AbortController().signal)).snapshot.project.id).toBe(ids.project);}
  finally{await source.close();}
});

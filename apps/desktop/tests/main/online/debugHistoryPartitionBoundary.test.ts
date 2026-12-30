import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { ContractWorkspaceSchema, createDebugHistoryStore, DebugHistoryPageSchema, DebugHistoryReadResultSchema, DebugResultSchema, encodeContractProjectFiles } from '@apitern/core';
import { projectAssetsManifestHash } from '@apitern/execution/host';
import { workspaceFixture } from '../../../../../packages/core/tests/helpers/contractFixtures.js';
import { createDesktopDebugHistoryStore } from '../../../src/main/debugHistory.js';
import { createOnlineDebugHistory } from '../../../src/main/online/debugHistory.js';
import { createOnlineClient } from '../../../src/main/online/client.js';
import { createIpcDeps } from '../../../src/main/ipc.js';
import { createSession } from '../../../src/main/session.js';
import { IpcChannel } from '../../../src/shared/channels.js';
import { OnlineReportSchema, type OnlineExecutionContext, type OnlineExecutionInput } from '../../../src/shared/online/execution.js';

const context:OnlineExecutionContext={serverId:'https://team.test/api/v1',ownerId:'7',scope:{workspaceId:'11',groupId:'22',projectId:'33'}};
async function fixture(){
  const root=await mkdtemp(join(tmpdir(),'apicc-online-history-ipc-partition-'));
  const project=ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  const locator={workspaceId:'11',groupId:'22',projectId:project.id,collectionId:project.collections[0]!.id,folderIds:[],apiId:project.collections[0]!.apis[0]!.contract.id};
  const time=new Date().toISOString();
  const result=DebugResultSchema.parse({runId:'persistent-online-run',source:{sourceKind:'asset',locator,sourceApiRevision:'api-v1'},
    sourceProjectRevision:'project-v1',executionSnapshotRevision:'snapshot-v1',mode:'request',startedAt:time,finishedAt:time,
    run:{collectionName:'Online orders',startedAt:time,finishedAt:time,total:0,passed:0,failed:0},outcomes:[],exchanges:[],exchangeTotal:0,omittedExchangeCount:0,
    replay:{mode:'request',sourceKind:'asset',locator,parameters:{},fields:[],available:false},console:[],warnings:[]});
  const localStore=()=>createDesktopDebugHistoryStore({privateRoot:root});
  const onlineStore=()=>createDesktopDebugHistoryStore({privateRoot:root,partition:'online'});
  const savedLocal=await localStore().append({...result,runId:'persistent-local-run'},{ownerKey:'a'.repeat(64)});
  if(!savedLocal)throw Error('local positive control was not recorded');
  const onlineHistory=createOnlineDebugHistory(onlineStore);
  await onlineHistory.remember(context,result);
  const [savedOnline]=(await onlineHistory.list(context,locator)).items;
  if(!savedOnline)throw Error('online positive control was not recorded');
  const files=[...encodeContractProjectFiles(project).files].map(([path,content])=>({path,content,version:'1',hash:createHash('sha256').update(content).digest('hex'),size:Buffer.byteLength(content)}));
  const assets={...context.scope,format:'contract-files-v1',contractProjectId:project.id,version:'1',manifestHash:projectAssetsManifestHash(files),files};
  let reportRunId='newly-observed-agent-run';
  const job={jobId:'90',executionId:'91',agentId:'5',state:'ended',cancelState:'none',executionReleased:true,reportState:'archived',task:{
    protocolVersion:1,jobId:'90',executionId:'91',scope:context.scope,submittedByUserId:'7',contractProjectId:project.id,snapshotId:'66',manifestHash:assets.manifestHash,
    target:{kind:'debug',invocation:{mode:'request',locator,request:project.collections[0]!.apis[0]!.contract.request,parameters:{},fields:[]}},
    policyVersion:'0',requiredCoreBuildId:'a'.repeat(64),scriptPlanDigest:'b'.repeat(64),executionProfile:'no-script',runtimeCompatibilityId:'recorded-runtime',dispatchKind:'dedicated-task',requiredCapabilities:['task:debug','protocol:http'],
  }};
  let denyAssets=false,assetGate:Promise<void>|undefined,enteredAssets:(()=>void)|undefined;
  const requests:Array<{url:string;authorization:string|null}>=[];
  const fetcher:typeof fetch=async(url,init)=>{
    const address=String(url);requests.push({url:address,authorization:new Headers(init?.headers).get('authorization')});
    if(address.endsWith('/auth/login')){
      const input=JSON.parse(String(init?.body));
      return Response.json({token:'synthetic-session-'+input.username,expiresAt:'2030-01-01T00:00:00Z',user:{id:input.username==='second'?'8':'7',username:input.username,displayName:input.username,role:'USER',disabled:false}});
    }
    if(address.endsWith('/auth/logout'))return new Response(null,{status:204});
    if(address.endsWith('/tree'))return Response.json({workspaceId:'11',rootVersion:1,projects:[{id:'33',groupId:'22',name:project.name,myRole:'EDITOR'}],files:[]});
    if(address.endsWith('/groups'))return Response.json([]);
    if(address.endsWith('/jobs/90'))return Response.json(job);
    if(address.endsWith('/jobs/90/report'))return Response.json({executionId:'91',verdict:'passed',output:{kind:'debug',result:{...result,runId:reportRunId}}});
    if(address.endsWith('/assets')){
      const gate=assetGate;enteredAssets?.();if(gate)await gate;
      if(denyAssets)return Response.json({code:'project_forbidden',message:'private denial body'},{status:403});
      return Response.json(assets);
    }
    throw Error('unexpected-owned-request');
  };
  const instances:ReturnType<typeof createIpcDeps>[]=[];
  const open=(writeFailure=false)=>{
    const deps=createIpcDeps({session:createSession(),pickDirectory:async()=>'',saveFile:async()=>'',debugHistory:localStore,
      onlineDebugHistory:writeFailure?()=>createDebugHistoryStore({root:join(root,'online'),writer:async()=>{throw Error('owned-history-write-failure');}}):onlineStore,
      online:{fetch:fetcher,createClient:(baseUrl,hooks)=>createOnlineClient({baseUrl,fetch:fetcher,onUnauthorized:hooks.onUnauthorized}),tokenStore:{save(){},load(){return null;},clear(){}}}});
    instances.push(deps);const event={sender:{}};
    return {
      deps,event,
      async login(baseUrl='https://team.test',username='first'){
        await deps.handleTransport(IpcChannel.OnlineLogin,event,{baseUrl,username,password:'password8'});
        await deps.handleTransport(IpcChannel.OnlineWorkspaceOpen,event,{workspaceId:'11',name:'Workspace',myRole:'EDITOR'});
      },
      history:(input:OnlineExecutionInput)=>deps.handleTransport(IpcChannel.OnlineExecution,event,input),
      report:()=>deps.handleTransport(IpcChannel.OnlineExecution,event,{operation:'report',context,location:{kind:'agent',agentId:'5'},runId:'90'}),
      logout:()=>deps.handleTransport(IpcChannel.OnlineLogout,event),
    };
  };
  return {root,locator,savedLocal,savedOnline,requests,open,onlineStore,
    reportRun(runId:string){reportRunId=runId;},
    deny(value:boolean){denyAssets=value;},
    holdAssets(){let release!:()=>void,entered!:()=>void;assetGate=new Promise<void>(resolve=>{release=resolve;});const started=new Promise<void>(resolve=>{entered=resolve;});enteredAssets=entered;return {started,release(){assetGate=undefined;enteredAssets=undefined;release();}};},
    async close(){await Promise.all(instances.map(instance=>instance.stopOnlineExecutions()));await rm(root,{recursive:true,force:true});},
  };
}

describe('online debug history IPC partition boundary',()=>{
  it('survives restart and cannot be listed, read or deleted through local history IPC after logout',async()=>{
    const f=await fixture();
    try{
      const first=f.open();await first.login();
      const list={operation:'debugHistoryList' as const,context,locator:f.locator,offset:0};
      const get={operation:'debugHistoryGet' as const,context,locator:f.locator,historyId:f.savedOnline.historyId};
      expect(DebugHistoryPageSchema.parse(await first.history(list)).items.map(row=>row.historyId)).toEqual([f.savedOnline.historyId]);
      await first.logout();
      await expect(first.history(list)).rejects.toThrow('online-session-changed');
      await expect(first.history(get)).rejects.toThrow('online-session-changed');
      const localPage=DebugHistoryPageSchema.parse(await first.deps.handleTransport(IpcChannel.DebugHistoryList,first.event,{}));
      expect(localPage.items.map(row=>row.historyId)).toEqual([f.savedLocal.historyId]);
      expect(DebugHistoryReadResultSchema.parse(await first.deps.handleTransport(IpcChannel.DebugHistoryGet,first.event,f.savedOnline.historyId)).record).toBeNull();
      expect(await first.deps.handleTransport(IpcChannel.DebugHistoryDelete,first.event,f.savedOnline.historyId)).toBe(false);
      expect(DebugHistoryReadResultSchema.parse(await first.deps.handleTransport(IpcChannel.DebugHistoryGet,first.event,f.savedLocal.historyId)).record?.result.runId).toBe('persistent-local-run');
      await first.deps.stopOnlineExecutions();
      const restarted=f.open();await restarted.login();
      expect(DebugHistoryReadResultSchema.parse(await restarted.history(get)).record?.result.runId).toBe('persistent-online-run');
      expect(DebugHistoryPageSchema.parse(await restarted.history(list)).items).toHaveLength(1);
    }finally{await f.close();}
  });
  it('requires the current account, server, project scope and interface owner before returning persisted history',async()=>{
    const f=await fixture();
    try{
      const caller=f.open();await caller.login();
      const get={operation:'debugHistoryGet' as const,context,locator:f.locator,historyId:f.savedOnline.historyId};
      expect(DebugHistoryReadResultSchema.parse(await caller.history(get)).record).not.toBeNull();
      for(const changed of [{...context,ownerId:'8'},{...context,serverId:'https://other.test/api/v1'},
        {...context,scope:{...context.scope,workspaceId:'12'}},{...context,scope:{...context.scope,groupId:'23'}},{...context,scope:{...context.scope,projectId:'44'}}]){
        await expect(caller.history({...get,context:changed})).rejects.toThrow();
        await expect(caller.history({operation:'debugHistoryList',context:changed,locator:f.locator,offset:0})).rejects.toThrow();
      }
      const otherLocator={...f.locator,apiId:crypto.randomUUID()};
      expect(DebugHistoryReadResultSchema.parse(await caller.history({...get,locator:otherLocator})).record).toBeNull();
      expect(DebugHistoryPageSchema.parse(await caller.history({operation:'debugHistoryList',context,locator:otherLocator,offset:0})).items).toEqual([]);
      await caller.logout();await caller.login('https://team.test','second');
      const secondContext={...context,ownerId:'8'};
      expect(DebugHistoryPageSchema.parse(await caller.history({operation:'debugHistoryList',context:secondContext,locator:f.locator,offset:0})).items).toEqual([]);
      expect(DebugHistoryReadResultSchema.parse(await caller.history({...get,context:secondContext})).record).toBeNull();
      await caller.logout();await caller.login('https://other.test','first');
      const otherContext={...context,serverId:'https://other.test/api/v1'};
      expect(DebugHistoryReadResultSchema.parse(await caller.history({...get,context:otherContext})).record).toBeNull();
      expect(f.requests.filter(row=>row.url.endsWith('/assets')).every(row=>row.authorization?.startsWith('Bearer synthetic-session-'))).toBe(true);
    }finally{await f.close();}
  });
  it('rejects live project revocation and discards an asset authorization read that finishes after logout',async()=>{
    const f=await fixture();
    try{
      const caller=f.open();await caller.login();
      const list={operation:'debugHistoryList' as const,context,locator:f.locator,offset:0};
      f.deny(true);
      await expect(caller.history(list)).rejects.toThrow();
      await expect(caller.history({operation:'debugHistoryGet',context,locator:f.locator,historyId:f.savedOnline.historyId})).rejects.toThrow();
      f.deny(false);
      const gate=f.holdAssets(),reading=caller.history(list);await gate.started;
      await caller.logout();gate.release();
      await expect(reading).rejects.toThrow('online-session-changed');
    }finally{await f.close();}
  });
  it('does not persist newly read agent reports after the user disables recording through the existing settings IPC',async()=>{
    const f=await fixture();
    try{
      const caller=f.open();await caller.login();f.reportRun('disabled-new-run');
      await caller.deps.handleTransport(IpcChannel.DebugHistoryPreferencesUpdate,caller.event,{enabled:false,retentionDays:7,maxRecords:5});
      const report=OnlineReportSchema.parse(await caller.report());
      expect(report.output?.kind).toBe('debug');
      const page=DebugHistoryPageSchema.parse(await caller.history({operation:'debugHistoryList',context,locator:f.locator,offset:0}));
      expect(page.items.map(row=>row.runId)).toEqual(['persistent-online-run']);
      expect(f.requests.some(row=>row.url.endsWith('/jobs/90/report'))).toBe(true);
    }finally{await f.close();}
  });
  it('inherits the saved retention policy and enforces its record limit on the separate online partition',async()=>{
    const f=await fixture();
    try{
      const caller=f.open();await caller.login();f.reportRun('retained-new-run');
      const policy={enabled:true,retentionDays:7,maxRecords:1};
      await caller.deps.handleTransport(IpcChannel.DebugHistoryPreferencesUpdate,caller.event,policy);
      await caller.report();
      expect((await f.onlineStore().getPreferences()).preferences).toEqual(policy);
      const page=DebugHistoryPageSchema.parse(await caller.history({operation:'debugHistoryList',context,locator:f.locator,offset:0}));
      expect(page.items.map(row=>row.runId)).toEqual(['retained-new-run']);
    }finally{await f.close();}
  });
  it('refuses corrupt shared preferences instead of recording with default settings and returns a save warning with the actual report',async()=>{
    const f=await fixture();
    try{
      const caller=f.open();await caller.login();f.reportRun('must-not-use-default-policy');
      await writeFile(join(f.root,'config.json'),'{invalid','utf8');
      const report=OnlineReportSchema.parse(await caller.report());
      expect(report.output?.kind).toBe('debug');
      if(report.output?.kind!=='debug')throw Error('debug report required');
      expect(report.output.result.warnings).toContain('debug-history-save-failed');
      expect(await readFile(join(f.root,'config.json'),'utf8')).toBe('{invalid');
      expect((await f.onlineStore().list()).items.map(row=>row.runId)).toEqual(['persistent-online-run']);
    }finally{await f.close();}
  });
  it('returns the completed agent result and a persistence warning when the online history writer fails',async()=>{
    const f=await fixture();
    try{
      const caller=f.open(true);await caller.login();f.reportRun('failed-history-write-run');
      const report=OnlineReportSchema.parse(await caller.report());
      if(report.output?.kind!=='debug')throw Error('debug report required');
      expect(report.output.result.runId).toBe('failed-history-write-run');
      expect(report.output.result.warnings).toContain('debug-history-save-failed');
      expect((await f.onlineStore().list()).items.map(row=>row.runId)).toEqual(['persistent-online-run']);
    }finally{await f.close();}
  });
});

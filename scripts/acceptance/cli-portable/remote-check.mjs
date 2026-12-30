import assert from 'node:assert/strict';
import { createServer } from 'node:https';
import { readFileSync,mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createPlatform,mcpTransport } from '@apitern/platform-sdk';
import { createRemoteMcp } from './dist/mcp/remote.js';
import { verifyCatalog,verifyCapabilities,verifyRevocation } from './read-guards.mjs';

export async function openRemote({base,root,api,gateway,projectPath,memberId,tlsPassword,scope}) {
  const privateRoot=join(root,'gateway-profile');
  mkdirSync(privateRoot,{recursive:true,mode:0o700});
  let broker;
  const server=createServer({pfx:readFileSync(join(root,'tls','control.p12')),passphrase:tlsPassword},
    (req,res)=>broker?broker.handle(req,res):res.writeHead(503).end());
  async function close(){
    const done=new Promise(resolve=>server.close(resolve));
    try {await broker?.close();} finally {server.closeAllConnections();await done;}
    if(server.listening)throw new Error('本场远程入口仍在监听。');
  }
  try {
    server.listen(0,'127.0.0.1');await once(server,'listening');
    const publicOrigin='https://127.0.0.1:'+server.address().port;
    const endpoint=publicOrigin+'/mcp';
    broker=createRemoteMcp({server:base,gateway,publicOrigin,privateRoot});
    const identity={name:'apitern-acceptance-node',version:process.versions.node};
    async function probe(token,sessionId){
      const request=sessionId?{method:'tools/list',params:{}}:{method:'initialize',
        params:{protocolVersion:LATEST_PROTOCOL_VERSION,capabilities:{},clientInfo:identity}};
      const response=await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
        headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream',
          ...(token?{Authorization:'Bearer '+token}:{}),...(sessionId?{'Mcp-Session-Id':sessionId}:{})},
        body:JSON.stringify({jsonrpc:'2.0',id:1,...request})});
      await response.arrayBuffer();return response.status;
    }
    assert.equal(await probe(),401,'未登录的远程请求应被拒绝。');
    const tools=['list-assets','capabilities'];
    const grant=await api('POST',projectPath+'/automation',{mode:'remote-member',name:'合成只读核验',
      memberId,actions:['read'],tools,concurrency:2,expiresAt:new Date(Date.now()+600000).toISOString(),confirm:true});
    const client=new Client(identity);
    try {
      const transport=new StreamableHTTPClientTransport(new URL(endpoint),{requestInit:{headers:{Authorization:'Bearer '+grant.token}}});
      try {
        await client.connect(transport);
        await verifyCatalog(client,tools);
        const sdk=createPlatform(mcpTransport(client));
        const projects=await sdk.projects({limit:10});
        assert.ok(projects.items.length===1&&!projects.nextCursor,'远程授权项目范围不符。');
        const project=projects.items[0];
        for(const key of ['workspaceId','groupId','projectId'])assert.equal(String(project[key]),String(scope[key]),'远程项目标识不匹配。');
        const selected=sdk.project(project.projectRef);
        try {
          await verifyCapabilities(selected,tools);
          const assets=await selected.list({limit:10});
          assert.ok(assets.projectRef===project.projectRef&&assets.items.length&&assets.items.every(a=>a.assetRef));
        } finally {selected.close();}
      } finally {
        const result=await api('POST',projectPath+'/automation/'+grant.id+'/revoke',{confirm:true});
        assert.equal(result.revoked,true,'本场临时授权撤销未确认。');
      }
      await verifyRevocation(transport.sessionId,id=>probe(grant.token,id));
    } finally {await client.close();}
    console.log('远程 MCP 已核对匿名拒绝、两项只读工具、单项目范围及撤权后的原连接和新连接。');
    return {endpoint,close};
  } catch(error) {await close();throw error;}
}

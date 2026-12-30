import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync,mkdtempSync,readFileSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createPlatform,mcpTransport } from '@apitern/platform-sdk';
import { prepareWorkspace,startMock } from '../manual-check.mjs';
import { isDeepStrictEqual } from 'node:util';
import { checkIsolation,checkDiscard,historySnapshot,checkRunHistory } from './read-guards.mjs';

const root=import.meta.dirname;
const state=process.env.APICC_ACCEPTANCE_RUN_ROOT||join(root,'..','_runs');
mkdirSync(state,{recursive:true});
const dir=mkdtempSync(join(state,'sdk-'));
const receipts=[];
const mock=await startMock(({method,path,status})=>receipts.push({method,path,status}));
const client=new Client({name:'apitern-acceptance-node',version:process.versions.node});
try {
  const workspace=prepareWorkspace(dir,mock.origin);
  const url=new URL(mock.origin);
  assert.ok(url.hostname==='127.0.0.1'&&url.protocol==='http:','仅允许本场回环模拟服务。');
  const id=n=>'82000000-0000-4000-8000-'+String(n).padStart(12,'0');
  const health=join(workspace,'groups',id(2),'projects',id(3),'collections',id(5),'apis',id(13),'api.yaml');
  const yaml=readFileSync(health,'utf8');
  assert.ok(yaml.includes('baseUrl: "{{fixtureOrigin}}"')&&yaml.includes('path: /health'));
  writeFileSync(health,yaml.replace('baseUrl: "{{fixtureOrigin}}"','baseUrl: "'+mock.origin+'"'));
  const env={APICC_ACCEPTANCE_CLI_STATE:join(dir,'profile')};
  const transport=new StdioClientTransport({command:process.execPath,
    args:[join(root,'cli-launch.mjs'),'mcp','--workspace',workspace,'--allow-run'],env,stderr:'inherit'});
  await client.connect(transport);
  const sdk=createPlatform(mcpTransport(client));
  const page=await sdk.projects({limit:20});
  const main=page.items.find(p=>p.groupId===id(2)&&p.projectId===id(3));
  const peer=page.items.find(p=>p.projectRef!==main?.projectRef);
  assert.ok(main&&peer&&!page.nextCursor,'请核对本场项目与对照项目。');
  const p=sdk.project(main.projectRef),other=sdk.project(peer.projectRef);
  try {
    const cases=await p.list({kind:'case',method:'GET',path:'/health',limit:40});
    const choices=cases.items.filter(a=>a.apiId===id(13)&&a.apiName==='健康检查'&&a.method==='GET'&&a.path==='/health');
    assert.equal(choices.length,1,'需唯一定位本场健康检查用例。');
    const target=choices[0];
    assert.ok(!cases.nextCursor&&target.targetRef&&target.assetRef);
    await other.list({limit:5});
    const initial=await historySnapshot(p);
    const selected=await checkIsolation(p,other,target.assetRef);
    const unchanged=async()=>assert.ok(isDeepStrictEqual(selected,await p.asset(target.assetRef)),'已保存的用例或项目版本发生变化。');
    assert.equal(receipts.length,0);
    console.log('对照项目已明确拒绝，原项目版本与内容复查一致。');
    const input={targetRef:target.targetRef,location:{kind:'local'}};
    const draft=await p.prepare(input);
    assert.equal(draft.destination,mock.origin,'仅允许本场模拟服务。');
    assert.equal(draft.definitionRevision,selected.revision);
    await checkDiscard(p,draft.ticketId,receipts,initial);
    await unchanged();
    console.log('首张票据已撤回，运行历史与模拟服务收件均无增量。');
    const ticket=await p.prepare(input);
    assert.notEqual(ticket.ticketId,draft.ticketId);
    assert.equal(ticket.destination,mock.origin);
    assert.equal(ticket.definitionRevision,draft.definitionRevision);
    const intent=randomUUID();
    const run=await p.start(ticket.ticketId,intent);
    const done=await p.wait(run.runId,{timeoutMs:60000});
    assert.equal(done.state,'ended');
    const summary=await p.report(run.runId);
    assert.equal(summary.state,'collected');
    const report=summary.items[0];
    assert.equal(report.failed,0);assert.equal(report.passed,1);
    const check=await p.reconcile(intent);
    assert.equal(check.runId,run.runId);
    const confirmation=await p.report(check.runId);
    assert.equal(confirmation.reportId,summary.reportId);
    assert.equal(confirmation.state,'collected');
    const again=confirmation.items[0];
    assert.equal(again.passed,report.passed);assert.equal(again.failed,report.failed);
    await checkRunHistory(p,initial,run.runId,summary.reportId,ticket.definitionRevision);
    await unchanged();
    assert.deepEqual(receipts,[{method:'GET',path:'/health',status:200}]);
    writeFileSync(join(dir,'收件与回查.txt'),['项目 '+main.projectRef,'用例 '+target.assetRef,
      '本机服务 '+mock.origin,'实际收件 GET /health × 1，HTTP 200','运行编号 '+run.runId,
      '报告编号 '+summary.reportId,'项目版本 '+ticket.definitionRevision,'保存内容未变，运行目录只新增本次执行。',
      '报告通过 1，失败 0。原意图回查后未重复发出。',''].join('\r\n'));
    console.log('本机执行和原意图回查通过。本次记录',join(dir,'收件与回查.txt'));
  } finally {other.close();p.close();}
} finally {try {await client.close();} finally {await mock.close();}}

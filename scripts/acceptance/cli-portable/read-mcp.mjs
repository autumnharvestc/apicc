import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { cliTransport, createPlatform, mcpTransport } from '@apitern/platform-sdk';
import { inspectSelection, checkSelectors } from './read-selection.mjs';
import { verifyCatalog, verifyCapabilities } from './read-guards.mjs';
import { operations } from './dist/automation/registry.js';
import { workspaceTransferTools } from './dist/automation/transfer.js';
import { assertRunning } from '../session-cleanup.mjs';

const sdk=process.argv[2]==='--sdk';
const [mode='local',directory,...other]=process.argv.slice(sdk?3:2);
if(other.length||!['local','online'].includes(mode)||(mode==='online'&&!directory)){
  throw new Error('用法为 check-mcp.cmd 或 check-sdk.cmd 后跟 local [工作区] 或 online 会话目录。');
}
const launcher=join(import.meta.dirname,'cli-launch.mjs');
delete process.env.NODE_OPTIONS;
delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
const env=process.env;
const selectors=checkSelectors(env);
let expectedScope;
function invoke(params,input){
  const child=spawnSync(process.execPath,[launcher,...params],{input,encoding:'utf8',windowsHide:true});
  if(child.error||child.status!==0)throw new Error('未核对。合成成员登录或退出失败，请检查本场连接。');
}
function connectOnline(session){
  assertRunning(session);
  const fields=new Map(readFileSync(join(session,'connection.txt'),'utf8').split(/\r?\n/).map(line=>line.split('  ')));
  function value(key){
    const item=fields.get(key);
    if(!item)throw new Error('未核对。本场连接信息不完整。');
    return item;
  }
  const address=new URL(value('在线地址'));
  const password=value('合成密码（三个账号共用）');
  if(address.protocol!=='https:'||address.hostname!=='127.0.0.1'||!password.startsWith('Fixture-'))throw new Error('仅接受本场合成在线会话。');
  expectedScope={workspaceId:value('工作区 ID'),groupId:value('分组 ID'),projectId:value('项目 ID')};
  env.NODE_EXTRA_CA_CERTS=join(session,'tls','control-ca.pem');
  env.APICC_ACCEPTANCE_CLI_STATE=mkdtempSync(join(session,'mcp-'));
  const profile='viewer-'+randomUUID();
  invoke(['mcp-profile','login',profile,'--server',address.origin,'--username',value('只读成员'),
    '--workspace',expectedScope.workspaceId,'--group',expectedScope.groupId,'--project',expectedScope.projectId,'--password-stdin'],password+'\n');
  return profile;
}

const client=new Client({name:'apitern-acceptance-node',version:process.versions.node});
let profile,result;
try {
  if(mode==='online')profile=connectOnline(resolve(directory));
  const workspace=resolve(directory||join(import.meta.dirname,'..','workspace-template'));
  const args=profile?['--online-profile',profile]:['--workspace',workspace];
  await client.connect(new StdioClientTransport({command:process.execPath,args:[launcher,'mcp',...args],env,stderr:'inherit'}));
  const approved=['list-assets','get-asset','list-runs','get-run','get-report','list-apis','get-api-design',
    ...operations.filter(op=>op.access==='read'&&!op.cliOnly&&!op.requiresAi&&(!op.localOnly||mode==='local')).map(op=>op.name),
    ...(mode==='local'?workspaceTransferTools.filter(op=>op.access==='read').map(op=>op.name):[]),
  ];
  await verifyCatalog(client,approved);
  const mcp=createPlatform(mcpTransport(client));
  const cli=sdk?createPlatform(cliTransport({cli:launcher,...(profile?{onlineProfile:profile}:{workspace})})):undefined;
  result=await inspectSelection({mcp,cli,expectedScope,
    projectRef:selectors.APITERN_CHECK_PROJECT_REF,assetRef:selectors.APITERN_CHECK_ASSET_REF,assetId:selectors.APITERN_CHECK_ASSET_ID,
    expectedRevision:selectors.APITERN_CHECK_REVISION,changedFrom:selectors.APITERN_CHECK_CHANGED_FROM,
    describe:(...fields)=>console.log(fields.map(item=>String(item).replace(/[\x00-\x1f\x7f]/g,' ')).join(' ')),
  });
  const selected=mcp.project(result.projectRef);
  try { await verifyCapabilities(selected); } finally { selected.close(); }
} finally {
  try { await client.close(); } finally { if(profile)invoke(['mcp-profile','logout',profile]); }
}
console.log(sdk?'CLI 与 MCP 只读对照通过。':'MCP 只读验证通过。',
  '资产总数',result.count,'已核对项目',result.projectRef,'详情',result.assetRef,'版本',result.revision);
if(!selectors.APITERN_CHECK_ASSET_ID&&!selectors.APITERN_CHECK_ASSET_REF)console.log('仅抽查首项详情，指定改动尚未核对。');

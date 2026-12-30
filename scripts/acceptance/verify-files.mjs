import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { join,resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { rowDocuments,rowIndexFiles,verifyTemplate } from './workspace-template.mjs';

// The packaged online launcher needs the bytes of app.asar itself. Leave
// Electron's virtual filesystem enabled for the application imports that follow.
const physicalFs = process.versions.electron ? createRequire(import.meta.url)('original-fs') : fs;
const {createReadStream, promises: {lstat,readFile,readdir}} = physicalFs;

const manifest='SHA256SUMS.txt';
const runtimeRoots=new Set(['_runs','_online-sessions']);
const digest=text=>createHash('sha256').update(text).digest('hex');
export async function getAnchor(){
  const current=process.env.APITERN_APPROVED_MANIFEST_SHA256;
  const legacy=process.env.APICC_APPROVED_MANIFEST_SHA256;
  if(current!==undefined && legacy!==undefined && current!==legacy)throw new Error('核准的清单摘要设置冲突。');
  const supplied=(current??legacy)?.trim();
  if(supplied)return supplied;
  if(!process.stdin.isTTY)throw new Error('需要发布方独立核准的清单摘要。');
  const reader=createInterface({input:process.stdin,output:process.stdout});
  try {return (await reader.question('请从独立发布记录粘贴 SHA256SUMS.txt 的 SHA-256 摘要并回车。')).trim();}
  finally {reader.close();}
}

function normalized(path){
  const parts=path.split(/[\\/]/);
  if(parts.some(part=>!part||part==='.'||part==='..'||/[\x00-\x1f:<>|"?*]|[ .]$/.test(part))||
    runtimeRoots.has(parts[0])||path===manifest)throw new Error('交付清单或目录含有无效路径。');
  return parts.join('/');
}

export async function trustedInventory(root,anchor){
  const path=join(root,manifest);
  if(!(await lstat(path)).isFile())throw new Error('清单必须是普通文件。');
  const content=await readFile(path);
  if(!/^[a-f0-9]{64}$/i.test(anchor??'')||digest(content)!==anchor.toLowerCase()){
    throw new Error('文件清单与独立核准摘要不匹配，未验收。');
  }
  const files=new Map(),seen=new Set();
  const rows=content.toString('utf8').replace(/^\uFEFF/,'').replace(/\r?\n$/,'').split(/\r?\n/);
  for(const row of rows){
    const parsed=/^([a-f0-9]{64})  (.+)$/i.exec(row);
    if(!parsed)throw new Error('文件清单行格式无效。');
    const name=normalized(parsed[2]),key=name.normalize('NFC').toLowerCase();
    if(seen.has(key))throw new Error('文件清单路径重复或存在别名。');
    seen.add(key);files.set(name,parsed[1].toLowerCase());
  }
  return files;
}

export async function approvedJson(root,inventory,name){
  const parts=normalized(name).split('/');
  let current=root;
  for(const [index,component] of parts.entries()){
    current=join(current,component);
    const stat=await lstat(current);
    if(index===parts.length-1?!stat.isFile():!stat.isDirectory())throw new Error('镜像核准记录路径无效。');
  }
  const data=await readFile(current);
  if(inventory.get(name)!==digest(data))throw new Error('镜像核准记录未列入清单或摘要不符。');
  return JSON.parse(data.toString('utf8').replace(/^\uFEFF/,''));
}

// This baseline lives in the trusted verifier, independent of the inventory supplied by the kit.
export const requiredKitFiles=Object.freeze([
  'README.md','version.txt','build-receipt.json','workspace-template.mjs',
  ...[...rowIndexFiles,...rowDocuments().keys()].map(name=>'workspace-template/'+name),
  'workspace-template/groups/82000000-0000-4000-8000-000000000002/projects/82000000-0000-4000-8000-000000000071/project.yaml',
  'fixtures/openapi-v1.json','fixtures/openapi-v2.json','fixtures/contract-orders.json','fixtures/sample-curl.txt',
  'fixtures/upload-sample.txt','fixtures/rows.csv','fixtures/extra-rows.csv','fixtures/missing-column.csv',
  'win-unpacked/ApiTern-Desktop.exe','win-unpacked/resources/app.asar','sdk/apitern-platform-sdk-0.1.1-alpha.tgz',
  'apitern-cli.cmd','apicc-cli.cmd','cli-portable/node.exe','cli-portable/package.json','cli-portable/dist/bin.js',
  'cli-portable/cli-launch.mjs','cli-portable/portable-dependencies.json','cli-portable/read-mcp.mjs',
  'cli-portable/read-guards.mjs','cli-portable/read-selection.mjs','cli-portable/run-sample.mjs',
  'cli-portable/remote-check.mjs','cli-portable/stdio-project.mjs',
  'start-check.cmd','check-run.cmd','check-mcp.cmd','check-sdk.cmd','manual-check.mjs',
  'start-online.cmd','start-online-session.cmd','start-online-fleet.cmd','start-online-remote.cmd',
  'online-kit.mjs','online-console.mjs','online-mock.mjs',
  'git-fixture.mjs','git-fixture-server.mjs','ai-fixture.mjs','session-cleanup.mjs',
  'approved-images.json','online-images.tar','image-identity.mjs','verify-files.mjs','verify-files.cmd',
  'load-images.mjs','load-images.cmd'
]);

export function requireKit(files){
  const empty=digest('');
  const missing=requiredKitFiles.filter(name=>!files.has(name)||files.get(name)===empty);
  if(missing.length)throw new Error('交付清单缺少必需文件或文件为空。'+missing.join('、'));
  if(files.get('apitern-cli.cmd')!==files.get('apicc-cli.cmd'))throw new Error('命令行主入口和旧入口不一致。');
  return files;
}

export const verifyKit=(root,options)=>verifyFiles(root,{...options,kit:true});

export async function verifyFiles(root,{anchor,afterUse=false,kit=false}={}){
  const expected=await trustedInventory(root,anchor);
  if(kit)requireKit(expected);
  const queue=[];
  async function inventory(directory,base=''){
    for(const item of await readdir(directory,{withFileTypes:true})){
      if(!base&&item.name===manifest)continue;
      if(!base&&runtimeRoots.has(item.name)){
        if(afterUse&&item.isDirectory()&&!item.isSymbolicLink())continue;
        throw new Error('交付目录含运行目录。首次验收请用干净副本，运行后复查请显式传入 --after-use。');
      }
      const name=normalized(base+item.name),file=join(directory,item.name);
      if(item.isSymbolicLink())throw new Error('交付目录含符号链接或联接。');
      if(item.isDirectory()){await inventory(file,name+'/');continue;}
      if(!item.isFile()||!expected.has(name))throw new Error('存在清单外文件或不支持的目录项。');
      queue.push([file,expected.get(name)]);expected.delete(name);
    }
  }
  await inventory(root);
  if(expected.size)throw new Error('交付包缺少清单所列文件，共 '+expected.size+' 项。');
  let next=0;
  async function worker(){
    while(next<queue.length){
      const [file,wanted]=queue[next++];
      const hash=createHash('sha256');
      for await(const chunk of createReadStream(file))hash.update(chunk);
      if(hash.digest('hex')!==wanted)throw new Error('交付文件摘要不符。');
    }
  }
  await Promise.all(Array.from({length:4},worker));
  if(kit)verifyTemplate(join(root,'workspace-template'));
  return queue.length;
}

if(import.meta.main){
  try {
    const args=process.argv.slice(2);
    const afterUse=args[0]==='--after-use';
    if(afterUse)args.shift();
    if(args.length>1||args[0]?.startsWith('--'))throw new Error('用法为 verify-files.mjs [--after-use] [验收包目录]。');
    const count=await verifyKit(resolve(args[0]??import.meta.dirname),{afterUse,anchor:await getAnchor()});
    console.log(afterUse?'运行后复查，已排除本场运行目录。':'首次交付检查。','已核对清单及文件共',count,'项。');
  }catch(error){console.error(error.message);process.exitCode=1;}
}

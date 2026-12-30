import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, openSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { join,resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const targets=new Map([
  ['Dockerfile',{title:'apitern-server',user:'apicc',dir:'/',entry:['java','-jar','/app/app.jar'],args:[]}],
  ['Dockerfile.agent',{title:'apitern-runner-agent',user:'node',dir:'/app',entry:['node','apps/runner-agent/dist/main.js'],args:['/run/apicc/deployment.json']}],
  ['Dockerfile.collaboration',{title:'apitern-collaboration',user:'node',dir:'/app',entry:['/bin/sh','-c',
    "heap=${APITERN_COLLABORATION_RUNTIME_HEAP_BYTES-${APICC_COLLABORATION_RUNTIME_HEAP_BYTES-402653184}}; case \"$heap\" in ''|*[!0-9]*) echo RPC_CONFIGURATION_INVALID >&2; exit 1;; esac; exec node --max-old-space-size=$((heap / 1048576)) apps/collaboration-runtime/dist/main.js --container"],args:[]}],
]);
export const imageFiles=[...targets.keys()];
const workspace='pnpm-workspace.yaml';
const hash=value=>createHash('sha256').update(value).digest('hex');

// Only ordinary, whole-line comments may differ. Do not infer YAML
// equivalence from stripped comments inside a literal scalar.
export function workspaceCommentsOnly(before,after){
  const strip=s=>s.replaceAll('\r\n','\n').split('\n').filter(line=>!/^ *#/.test(line));
  if(JSON.stringify(strip(before))!==JSON.stringify(strip(after)))return false;
  try {
    const {parse}=createRequire(new URL('../../../packages/core/package.json',import.meta.url))('yaml');
    assert.deepEqual(parse(before),parse(after));
    return true;
  }catch{return false;}
}

export function releaseReviewFiles(root,base,changes,files,content){
  const eligible=new Set();
  if(!files.has('scripts/tests/release-review.test.mjs')||!files.has('scripts/tests/release-inventory.test.mjs')||
      !files.has('scripts/lib/affected/release-images.mjs'))return eligible;
  for(const path of [...imageFiles,workspace]){
    if(!changes.includes(path)||!files.has(path))continue;
    try{
      const bytes=readFileSync(join(root,path));
      if(hash(bytes)!==content[path])continue;
      if(path===workspace){
        if(!/^[a-f0-9]{40,64}$/.test(base)||!files.has('scripts/tests/desktop-runtime.test.mjs'))continue;
        const old=execFileSync('git',['show',base+':'+workspace],{cwd:root,encoding:'utf8',windowsHide:true});
        if(!workspaceCommentsOnly(old,bytes.toString()))continue;
      }
      eligible.add(path);
    }catch{/* Unknown inputs stay blocked. */}
  }
  return eligible;
}

export function checkImageConfig(path,config,version,revision){
  const {title,user,dir,entry,args}=targets.get(path);
  assert.equal(config.Os,'linux');
  assert.equal(config.Architecture,'amd64');
  const {Labels,User,Entrypoint,Cmd,WorkingDir}=config.Config;
  assert.equal(User,user);
  assert.equal(WorkingDir||'/',dir);
  assert.deepEqual(Entrypoint,entry);
  assert.deepEqual(Cmd??[],args);
  for(const [key,expected] of Object.entries({title,version,revision,licenses:'MIT'}))
    assert.equal(Labels['org.opencontainers.image.'+key],expected);
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const inputs=process.argv.slice(2);
  assert.ok(inputs.length&&inputs.every(name=>targets.has(name)));
  const version=JSON.parse(readFileSync('packages/cli/package.json','utf8')).version;
  for(const path of inputs){
    // Export only. Do not load, tag or remove anything from the user's image store.
    const revision='review-'+hash(readFileSync(path)).slice(0,24);
    const dir=mkdtempSync(join(tmpdir(),'apicc-check-image-'));
    const output=join(dir,'check.tar');
    try{
      const fd=openSync(output,'wx');
      try{
        execFileSync('docker',['build','--output','type=docker,dest=-','--platform','linux/amd64',
          '--build-arg','APICC_REVISION='+revision,'-f',path,'.'],
          {stdio:['ignore',fd,'inherit'],windowsHide:true,timeout:1200000});
      }finally{closeSync(fd);}
      const read=name=>execFileSync('tar',['-xOf',output,name],{windowsHide:true,maxBuffer:8*1024*1024});
      const rows=JSON.parse(read('manifest.json'));
      assert.equal(rows.length,1);
      const {Config}=rows[0];
      assert.match(Config,/^(?:blobs\/sha256\/[a-f0-9]{64}|[a-f0-9]{64}\.json)$/);
      const bytes=read(Config),id=hash(bytes),config=JSON.parse(bytes);
      assert.ok(Config==='blobs/sha256/'+id||Config===id+'.json');
      checkImageConfig(path,{Os:config.os,Architecture:config.architecture,Config:config.config},version,revision);
      console.log('镜像构建与运行身份已核对',path,id);
    }finally{
      rmSync(output,{force:true});
      rmSync(dir,{recursive:true,force:true,maxRetries:3});
    }
  }
}

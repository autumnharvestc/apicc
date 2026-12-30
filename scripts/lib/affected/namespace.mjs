import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { hash } from './git.mjs';

const workspaces=['packages/cli','packages/core','packages/plugin-sdk','packages/execution',
  'apps/admin-web','apps/collaboration-runtime','apps/desktop','apps/runner-agent','apps/share-viewer'];
const normalize=s=>s.replaceAll('\r\n','\n');
const rename=s=>s.replace(/^@apicc\//,'@apitern/');
const sections=['dependencies','devDependencies','peerDependencies','optionalDependencies','peerDependenciesMeta','overrides','resolutions','pnpm'];

// Only the workspace dependency keys may change. Keep the external registry
// graph, versions, link targets and integrity data byte-for-byte identical.
export function verifyScopeChange(before,after,oldManifests,newManifests) {
  const expected=normalize(before).replace(/^      '@apicc\/(core|plugin-sdk|execution)':$/gm,
    "      '@apitern/$1':");
  if(expected===normalize(before)||expected!==normalize(after))return false;
  for(const dir of workspaces){
    const old=oldManifests[dir], next=newManifests[dir];
    if(old?.name!=='@apicc/'+dir.split('/')[1]||next?.name!==rename(old.name)||old.version!==next.version)return false;
    for(const key of sections){
      const map=old[key];
      if(map===undefined){if(next[key]!==undefined)return false;continue;}
      const entries=Object.entries(map).map(([name,spec])=>[rename(name),spec]);
      const changed=Object.fromEntries(entries);
      if(Object.keys(changed).length!==entries.length||!isDeepStrictEqual(changed,next[key]))return false;
    }
  }
  return true;
}

// A new branch can still have main's older CI122 baseline. The exact lock
// transition already shipped in the verified CI171 source (graphql 16.11.0
// and semver 7.8.5) gets a separate review. Never advance the delivery base,
// discard tests, accept an arbitrary ancestor or infer trust from a tag.
const previous='dc66ca6889f3d93729525b13e56fceff5e80b223';
const historical='7de53f9510c4b1e0c9a4be16fb36115941adea10bc42e824ce45fc431a83479c';
const accepted='89da3c5c383b769f63c78f638cb1eda0cff051ba3ada8637edcfbbe4d4e5b0f2';
export function scopeReview({root,base,changes,content,files,allAffected}) {
  const lock='pnpm-lock.yaml';
  const manifests=workspaces.map(dir=>dir+'/package.json');
  if(!/^[a-f0-9]{40,64}$/.test(base)||![lock,...manifests].every(f=>changes.includes(f)&&files.includes(f)))return;
  const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,maxBuffer:16*1024*1024,stdio:'pipe'});
  try{
    let source=base, input=git('show',base+':'+lock);
    if(allAffected&&hash(normalize(input))===historical){
      git('merge-base','--is-ancestor',base,previous);
      git('merge-base','--is-ancestor',previous,'HEAD');
      source=previous;
      input=git('show',source+':'+lock);
      if(hash(normalize(input))!==accepted)return;
    }
    const read=file=>{
      const bytes=readFileSync(join(root,file));
      if(hash(bytes)!==content[file])throw Error('Unverified package rename input');
      return bytes.toString();
    };
    const manifestsOf=load=>Object.fromEntries(workspaces.map(dir=>[dir,JSON.parse(load(dir+'/package.json'))]));
    if(verifyScopeChange(input,read(lock),manifestsOf(f=>git('show',source+':'+f)),manifestsOf(read))) {
      return { lock, manifests, source };
    }
  }catch { /* Missing repository history or a stale file must block review. */ }
}

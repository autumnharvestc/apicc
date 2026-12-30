import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hash } from './git.mjs';

// Only a new direct dependency in the plugin SDK. Package resolutions, integrity,
// transitive edges and every other importer must be identical to the merge base.
export function sdkImporterReview({root,base,changes,content}) {
  const manifest='packages/plugin-sdk/package.json', lock='pnpm-lock.yaml';
  if (!changes.includes(lock) || !changes.includes(manifest) || !/^[a-f0-9]{40,64}$/.test(base)) return;
  const readBase=file=>execFileSync('git',['show',base+':'+file],{cwd:root,encoding:'utf8',windowsHide:true,maxBuffer:16*1024*1024});
  try {
    const old=readBase(lock).replaceAll('\r\n','\n');
    const bytes=readFileSync(join(root,lock)), json=readFileSync(join(root,manifest));
    if(hash(bytes)!==content[lock]||hash(json)!==content[manifest])return;
    const before=JSON.parse(readBase(manifest)), current=JSON.parse(json);
    if(!['@apicc/plugin-sdk','@apitern/plugin-sdk'].includes(current.name)||before.name!==current.name||before.dependencies!==undefined)return;
    const keys=Object.keys(current.dependencies??{});
    if(keys.length!==1 || keys[0]!=='semver')return;
    const version=current.dependencies.semver;
    if(typeof version!=='string'||!/^\d+\.\d+\.\d+$/.test(version))return;
    const key='  semver@'+version+':';
    if(!old.includes('\n'+key+'\n    resolution: {integrity: sha512-') || !old.includes('\n'+key+' {}\n'))return;
    const header='  packages/plugin-sdk:\n';
    if(old.split(header).length!==2||!old.includes(header+'    devDependencies:\n'))return;
    const extra='    dependencies:\n      semver:\n        specifier: '+version+'\n        version: '+version+'\n';
    if(old.replace(header,header+extra)!==bytes.toString().replaceAll('\r\n','\n'))return;
    return {manifest,lock,version};
  } catch {return;}
}

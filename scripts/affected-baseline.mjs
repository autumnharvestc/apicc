import {resolve} from 'node:path';
import {readBaseline,syncBaseline} from './lib/affected/baseline.mjs';

const root=resolve(import.meta.dirname,'..');
async function github(project,path,{redirect='error'}={}) {
  const headers={'User-Agent':'apitern-affected','Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'};
  if(process.env.GH_TOKEN) headers.Authorization='Bearer '+process.env.GH_TOKEN;
  const response=await fetch('https://api.github.com/repos/'+project+(path?'/'+path:''),{
    headers,signal:AbortSignal.timeout(30000),redirect,
  });
  if(redirect==='manual') {
    await response.body?.cancel();
    return {status:response.status,location:response.headers.get('location')};
  }
  if(!response.ok) throw Error('GitHub CI 查询失败 HTTP '+response.status);
  return response.json();
}

try {
  const args=process.argv.slice(2);
  const rename=args[1]==='--rename'?'forward':args[1]==='--rollback-rename'?'rollback':undefined;
  if(args.length&&(args[0]!=='--sync'||args.length!==(rename?2:1)))
    throw Error('用法: node scripts/affected-baseline.mjs [--sync [--rename | --rollback-rename]]');
  const baseline=args.length?await syncBaseline(root,github,{rename}):readBaseline(root);
  console.log(JSON.stringify({status:baseline?'verified':'uninitialized',baseline}));
} catch(error) {
  console.error('无法核实交付基线',error.message);
  process.exitCode=2;
}

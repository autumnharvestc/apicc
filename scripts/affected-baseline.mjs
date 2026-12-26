import {resolve} from 'node:path';
import {readBaseline,syncBaseline} from './lib/affected/baseline.mjs';

const root=resolve(import.meta.dirname,'..');
async function github(project,path) {
  const headers={'User-Agent':'apicc-affected','Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'};
  if(process.env.GH_TOKEN) headers.Authorization='Bearer '+process.env.GH_TOKEN;
  const response=await fetch('https://api.github.com/repos/'+project+'/'+path,{
    headers,signal:AbortSignal.timeout(30000),redirect:'error',
  });
  if(!response.ok) throw Error('GitHub CI 查询失败 HTTP '+response.status);
  return response.json();
}

try {
  const args=process.argv.slice(2);
  if(args.length&&!(args.length===1&&args[0]==='--sync')) throw Error('用法: node scripts/affected-baseline.mjs [--sync]');
  const baseline=args.length?await syncBaseline(root,github):readBaseline(root);
  console.log(JSON.stringify({status:baseline?'verified':'uninitialized',baseline}));
} catch(error) {
  console.error('无法核实交付基线',error.message);
  process.exitCode=2;
}

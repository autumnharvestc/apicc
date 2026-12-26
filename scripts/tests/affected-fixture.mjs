import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';

const repo = resolve(import.meta.dirname, '../..');
const ts = dirname(createRequire(join(repo,'packages/core/package.json')).resolve('typescript/package.json'));
export function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'apicc check '));
  t.after(() => rmSync(dir, {recursive:true, force:true, maxRetries:4}));
  const root=join(dir,'source');
  mkdirSync(root);
  const gitEnv=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith('GIT_')));
  // The private fixture exercises all policies, including local rollback.
  delete gitEnv.APICC_AFFECTED_REUSE;
  const git=(...args)=>execFileSync('git',args,{cwd:root, env:gitEnv, encoding:'utf8',windowsHide:true}).trim();
  const put=(p,s)=>{mkdirSync(dirname(join(root,p)),{recursive:true});writeFileSync(join(root,p),s);};
  git('init','-q','-b','feature');
  writeFileSync(join(root,'.git/config'),'\n[user]\n name = Fixture\n email = test@example.test\n'+
    '[commit]\n gpgsign = false\n[core]\n autocrlf = false\n',{flag:'a'});
  put('.gitignore','local/\nnode_modules/\n');
  for(const path of ['scripts/lib/affected','scripts/test-affected.mjs','scripts/test-affected.ps1']) {
    cpSync(join(repo,path),join(root,path),{recursive:true});
  }
  // Each synthetic machine has its own registry. Nested verification must not
  // wait for the outer test's machine lease. All its clones share the same path.
  const host=join(root,'scripts/lib/affected/host.mjs');
  rmSync(host,{force:true});
  put('scripts/lib/affected/host.mjs','export const hostRoot=()=>'+JSON.stringify(join(dir,'machine'))+';');
  const install=tree=>{
    mkdirSync(join(tree,'packages/core/node_modules'),{recursive:true});
    symlinkSync(ts,join(tree,'packages/core/node_modules/typescript'),'junction');
  };
  install(root);
  const file='scripts/tests/affected-receipts.test.mjs', other='scripts/tests/affected-delivery.test.mjs';
  const count=join(dir,'count');
  const code="import test from 'node:test'; import {appendFileSync} from 'node:fs'; test('ok',()=>appendFileSync("+JSON.stringify(count)+",'1'));";
  put(other,code);
  git('add','.');git('commit','-qm','base');
  const base=git('rev-parse','HEAD');
  put(file,code);
  function execute(args, {cwd=root,ps=false,exit=0,env={},replaceBase=false}={}) {
    const childEnv={...gitEnv,...env};
    for(const key of ['NODE_TEST_CONTEXT','GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','APICC_AFFECTED_RUN'])delete childEnv[key];
    const result=spawnSync(ps?'pwsh':process.execPath,ps?['-NoProfile','-Command',"& ./scripts/test-affected.ps1 -Json -Base "+base+" "+args+"; exit $LASTEXITCODE"]:
      ['scripts/test-affected.mjs','--json',...replaceBase?[]:['--base',base],...args],{env:childEnv,cwd,encoding:'utf8',windowsHide:true,timeout:110000,maxBuffer:1e7});
    assert.equal(result.status,exit, String(result.error??'')+result.stderr.slice(-1300)+result.stdout.slice(-300));
    return exit===1&&!result.stdout ? result.stderr : JSON.parse(result.stdout);
  }
  return {dir,root,git,put,base,install,file,other,code,execute,count:()=>existsSync(count)?readFileSync(count,'utf8').length:0};
}

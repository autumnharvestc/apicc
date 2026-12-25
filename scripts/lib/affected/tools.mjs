import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {join} from 'node:path';

export function tools(root) {
  const run=(tool,args)=>spawnSync(process.platform==='win32'?'cmd.exe':tool,
    process.platform==='win32'?['/d','/s','/c',[tool,...args].join(' ')]:args,
    {cwd:root,windowsHide:true,encoding:'utf8',timeout:15000,env:{...process.env,npm_config_verify_deps_before_run:'false'}});

  const versions = { node: process.version, execPath: process.execPath };
  if(!existsSync(join(root,'pnpm-workspace.yaml')) && !existsSync(join(root,'server/pom.xml')) &&
    !existsSync(join(root,'apps')) && !existsSync(join(root,'packages/core/package.json'))) return versions;
  for (const tool of ['pnpm', 'mvn']) {
    const result = run(tool, ['--version']);
    versions[tool] = result.status === 0 ? result.stdout.trim() : '不可用';
  }
  const child = run('pnpm', ['--config.verify-deps-before-run=false', '-C', 'apps/desktop', 'exec', 'node', '--version']);
  versions.pnpmNode = child.status === 0 ? child.stdout.trim().split(/\r?\n/).at(-1) : '不可用';
  return versions;
}

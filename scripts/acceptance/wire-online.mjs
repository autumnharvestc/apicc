import { copyFileSync,constants,mkdirSync,readFileSync,realpathSync,writeFileSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { upgradeTemplate } from './workspace-template.mjs';

// Transform only known lifecycle boundaries. Do not guess when the kit's orchestration changes.
function replaceOnce(body,from,to){
  const index=body.indexOf(from);
  if(index<0||body.indexOf(from,index+from.length)>=0)throw new Error('合成包入口与受审模板不匹配。请核对启动及回收流程。');
  return body.slice(0,index)+to+body.slice(index+from.length);
}

export function wireOnline(online,git){
  let main=online.replaceAll('\r\n','\n'),fixture=git.replaceAll('\r\n','\n');
  const update=(from,to)=>{main=replaceOnce(main,from,to);};
  const block=(from,until,to)=>{
    const start=main.indexOf(from),end=main.indexOf(until,start+from.length);
    if(start<0||end<0)throw new Error('合成包入口不完整。');
    update(main.slice(start,end),to);
  };
  block('export const serverImage = ','const username = ',
    "const imageIds = pinnedIds(kit);\nexport const serverImage = imageIds.server;\n"+
    "export const agentImage = imageIds.agent;\nconst collaborationImage = imageIds.collaboration;\n");
  block('  for (const image of [serverImage, agentImage, collaborationImage, fixtureImage]) {','  mkdirSync(parent,',
    '  await verifyImages(kit,docker,{...imageIds,fixture:fixtureImage});\n');
  const gitImage=fixture.match(/^export const fixtureImage = [^\n]+;$/m)?.[0];
  if(!gitImage)throw new Error('Git 夹具入口缺少镜像声明。');
  fixture=replaceOnce(fixture,gitImage,'export const fixtureImage = pinnedIds(import.meta.dirname).fixture;');
  block("  const prefix = 'apicc-","  const control = prefix",
    "  const lifecycle = createLifecycle({root,docker});\n  const prefix = lifecycle.prefix;\n");
  block('  const containers = [];','  const tls = join(root,','');
  block('  const close = async () => {','  function volume(suffix) {',
    "  const close = () => lifecycle.finish({remote,admin,git});\n");
  update("docker(['volume', 'create', name]);\n    volumes.push(name);",
    "docker(['volume', 'create', '--label', lifecycle.label, name]);");
  update("docker(['run', '--detach', '--init',", "docker(['run', '--label', lifecycle.label, '--detach', '--init',");
  update('    containers.push(name);\n','');
  update("docker(['network', 'create', prefix]);","docker(['network', 'create', '--label', lifecycle.label, prefix]);");
  update('function createTls(tls) {','function createTls(tls,lifecycle) {');
  update('createTls(tls);','createTls(tls,lifecycle);');
  // The server and agent images declare VOLUME /data. These three helpers
  // have no persistent state. A container label does not label anonymous volumes.
  update("docker(['run', '--rm', '--network', 'none',",
    "docker(['run', '--label', lifecycle.label, '--name', lifecycle.prefix + '-tls', '--rm', '--tmpfs', '/data', '--network', 'none',");
  update("run(prefix + '-public-relay', ['--entrypoint',",
    "run(prefix + '-public-relay', ['--tmpfs', '/data', '--entrypoint',");
  update("run(mock, ['--network-alias', 'workflow-mock',",
    "run(mock, ['--tmpfs', '/data', '--network-alias', 'workflow-mock',");
  update('async function startGitFixture() {','async function startGitFixture(lifecycle) {');
  update('git = await startGitFixture();',"git = await startGitFixture(lifecycle);\n    lifecycle.track('ssh://127.0.0.1:'+git.sshPort,'https://127.0.0.1:'+git.httpsPort,git.crlUrl);");
  update('ready(fixture); await stop; });','ready(fixture); await stop; }, lifecycle);');
  update("    const endpoint = base + '/api/v1';","    lifecycle.track(base,publicOrigin);\n    const endpoint = base + '/api/v1';");
  // A later setup step can fail before the connection file is written.
  for(const [name,expression] of [['adminOrigin','admin.address().port'],['mockOrigin','publishedPort(mock, 8789)']]){
    const address="    const "+name+" = 'http://127.0.0.1:' + "+expression+";";
    update(address,address+'\n    lifecycle.track('+name+');');
  }
  update('    writeFileSync(connectionFile, [',
    '    if(remote)lifecycle.track(remote.endpoint);\n    writeFileSync(connectionFile, [');
  update('已停止本次在线验证服务。','已清点本场容器、网络、卷与监听端口，在线验证服务已停止。');
  fixture=replaceOnce(fixture,'export async function withGitSource(callback) {','export async function withGitSource(callback,lifecycle) {');
  fixture=replaceOnce(fixture,"const docker = process.env.APICC_TEST_DOCKER || 'docker';",
    "const docker = lifecycle ? 'docker' : process.env.APICC_TEST_DOCKER || 'docker';");
  fixture=replaceOnce(fixture,"container = await command(['create', '--init',",
    "container = await command(['create', ...(lifecycle ? ['--label', lifecycle.label, '--name', lifecycle.prefix+'-git'] : []), '--init',");
  fixture=replaceOnce(fixture,"if (container) await command(['rm',","if (container && !lifecycle) await command(['rm',");
  return {
    online:"import {createLifecycle} from './session-cleanup.mjs';\nimport {pinnedIds,verifyImages} from './image-identity.mjs';\n"+main,
    git:"import {pinnedIds} from './image-identity.mjs';\n"+fixture,
  };
}

// FC-06. Only the disposable source and target shipped in this rehearsal kit
// may receive these defaults. The product must still reject missing mappings.
export function wireMapping(manual,online) {
  const local=replaceOnce(manual,
    `writeFileSync(other,readFileSync(other,'utf8').replace('variables: {}','variables: { mappedOrigin: "' + origin + '" }'));`,
    `{
    const yaml = createRequire(join(kit,'cli-portable','package.json'))('yaml');
    const comparison = yaml.parse(readFileSync(other,'utf8'));
    if (comparison.id !== '82000000-0000-4000-8000-000000000071' || Object.keys(comparison.variables ?? {}).length)
      throw new Error('请使用未编辑的对照项目模板。');
    comparison.variables = { mappedOrigin:origin, item:'alpha' };
    writeFileSync(other,yaml.stringify(comparison));
  }`);
  const remote=replaceOnce(online,
    "other.variables={mappedOrigin:mockOrigin,proxyOrigin:'http://workflow-mock:8789'};",
    "other.variables={mappedOrigin:mockOrigin,proxyOrigin:'http://workflow-mock:8789',item:'alpha'};");
  // A mapping is selectable only if no environment can shadow its project value.
  return {manual:local,online:replaceOnce(remote,
    "other.environments=structuredClone(project.environments).map(e=>({...e,id:randomUUID(),variables:{mappedOrigin:e.variables.fixtureOrigin}}));",
    "other.environments=structuredClone(project.environments).map(e=>({...e,id:randomUUID(),variables:{}}));")};
}

// The mock container imports manual-check without the desktop workspace.
// Load the synchronous verifier only on the local workspace-copy path.
export function wireTemplate(manual){
  const prepare='export function prepareWorkspace(session, origin, includeAgent = false) {';
  return replaceOnce(manual,prepare,prepare+
    "\n  createRequire(import.meta.url)('./workspace-template.mjs').verifyTemplate(join(kit,'workspace-template'));");
}

// Apply only to audited launcher templates, never project data or credentials.
export function renameKitEntry(text) {
  return text.replace(/\bapicc\.exe\b/gi,'ApiTern-Desktop.exe').replaceAll('@apicc/','@apitern/')
    .replaceAll('apicc.workspace.yaml','apitern.workspace.yaml').replaceAll('apicc-cli.cmd','apitern-cli.cmd');
}
export function installCliLaunchers(out) {
  const body='@echo off\r\nsetlocal\r\nset "NODE_OPTIONS="\r\n"%~dp0cli-portable\\node.exe" "%~dp0cli-portable\\cli-launch.mjs" %*\r\nexit /b %errorlevel%\r\n';
  for(const name of ['apitern-cli.cmd','apicc-cli.cmd'])writeFileSync(join(out,name),body,{flag:'wx'});
}

export function installOnline(source,target,template=join(source,'workspace-template')){
  const base=realpathSync(source);
  mkdirSync(target,{recursive:true});
  const out=realpathSync(target);
  if(base===out)throw new Error('请选择独立的合成包装配目录。');
  const load=file=>renameKitEntry(readFileSync(join(base,file),'utf8'));
  const scripts=wireOnline(load('online-kit.mjs'),load('git-fixture.mjs'));
  const mapped=wireMapping(load('manual-check.mjs'),scripts.online);
  const manual=wireTemplate(mapped.manual);
  const terminal=replaceOnce(load('online-console.mjs'),'const kit = import.meta.dirname;',
    "import {getAnchor} from './verify-files.mjs';\nprocess.env.APICC_APPROVED_MANIFEST_SHA256=await getAnchor();\nconst kit = import.meta.dirname;");
  upgradeTemplate(template,join(out,'workspace-template'));
  installCliLaunchers(out);
  for(const [name,body] of [['manual-check.mjs',manual],['online-kit.mjs',mapped.online],['git-fixture.mjs',scripts.git],['online-console.mjs',terminal]]){
    writeFileSync(join(out,name),body,{flag:'wx'});
  }
  for(const name of ['session-cleanup.mjs','image-identity.mjs','verify-files.mjs','verify-files.cmd','workspace-template.mjs','load-images.mjs','load-images.cmd']){
    copyFileSync(join(import.meta.dirname,name),join(out,name),constants.COPYFILE_EXCL);
  }
}

if(import.meta.main){
  if(![4,5].includes(process.argv.length))throw new Error('请指定受审合成脚本源目录、新的装配目录和可选的独立模板路径。');
  installOnline(resolve(process.argv[2]),resolve(process.argv[3]),process.argv[4]&&resolve(process.argv[4]));
}

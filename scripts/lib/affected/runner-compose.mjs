import {spawnSync} from 'node:child_process';
import {lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const {parse}=createRequire(new URL('../../../packages/core/package.json',import.meta.url))('yaml');
const activation='APICC_SERVER_ADMIN_ACTIVATION_CODE';
const fixture={
  APICC_SERVER_IMAGE:'apicc-server:validation', APICC_AGENT_IMAGE:'apicc-runner-agent:validation',
  APICC_AGENT_TMPFS_SIZE:'4g', APICC_HTTPS_PORT:'8443', APICC_SERVER_ADMIN_USERNAME:'validation-admin',
  APICC_CONTROL_HOST:'control.example.test', APICC_CONTROL_BASE_URL:'https://control.example.test:8443/api/v1',
  APICC_TLS_DIRECTORY:'./fixture/tls', APICC_MASTER_KEY_FILE:'./fixture/materials-key',
  APICC_EXECUTION_MATERIALS_KEY_ID:'restored-key',
  APICC_AGENT_CONFIG_FILE:'./fixture/deployment.json', APICC_AGENT_TOKEN_FILE:'./fixture/agent-token',
  APICC_AGENT_CA_FILE:'./fixture/control-ca.pem', APICC_TLS_STORE_PASSWORD:'validation-only',
};
function requireLayout(condition) {
  if (!condition) throw Error('执行代理部署模板结构或配置不符');
}
const keys=(obj,expected)=>obj && Object.keys(obj).length===expected.split(' ').length &&
  expected.split(' ').every(key=>Object.hasOwn(obj,key));

// Compose can read additional files (include, extends, env_file, configs, secrets).
// Admit only the shipped layout before giving either document to Compose.
export function runnerInputs(root) {
  const dir=join(root,'deploy','runner-agent');
  requireLayout(lstatSync(join(root,'deploy')).isDirectory() && lstatSync(dir).isDirectory());
  const read=name=>{
    const file=join(dir,name);
    requireLayout(lstatSync(file).isFile());
    return readFileSync(file,'utf8');
  };
  const lines=read('agent.env.example').split(/\r?\n/).filter(s=>s.trim()&&!s.trimStart().startsWith('#'));
  requireLayout(lines.every(s=>/^APICC_[A-Z_]+=[A-Za-z0-9_./:-]+$/.test(s)));
  const example=Object.fromEntries(lines.map(s=>s.split('=')));
  requireLayout(lines.length===Object.keys(fixture).length && keys(example,Object.keys(fixture).join(' ')) &&
    example.APICC_TLS_STORE_PASSWORD==='REPLACE_WITH_PKCS12_PASSWORD'&&example.APICC_EXECUTION_MATERIALS_KEY_ID==='primary');
  const source=read('compose.yml'),overlay=read('bootstrap.yml');
  const yaml=text=>parse(text,{prettyErrors:false,maxAliasCount:0});
  const normal=yaml(source),bootstrap=yaml(overlay);
  requireLayout(keys(normal,'services volumes') && keys(normal.services,'control agent') &&
    keys(normal.volumes,'control-data agent-data') && Object.values(normal.volumes).every(v=>v===null) &&
    keys(normal.services.control,'image init ports environment networks volumes') &&
    keys(normal.services.agent,'image init read_only stop_grace_period depends_on tmpfs volumes') &&
    keys(bootstrap,'services') && keys(bootstrap.services,'control') && keys(bootstrap.services.control,'environment') &&
    keys(bootstrap.services.control.environment,activation) && !Object.hasOwn(normal.services.control.environment,activation));
  return {example,source,overlay,normal,bootstrap};
}

function verifyModel(model,initial) {
  requireLayout(keys(model.services,'agent control'));
  const {agent,control}=model.services,env=control.environment;
  requireLayout(control.image===fixture.APICC_SERVER_IMAGE && agent.image===fixture.APICC_AGENT_IMAGE &&
    agent.read_only===true && agent.init===true && control.init===true && agent.depends_on.control.condition==='service_healthy');
  const [port]=control.ports;
  requireLayout(control.ports.length===1 && port.host_ip==='127.0.0.1' && String(port.published)===fixture.APICC_HTTPS_PORT &&
    port.target===8443 && env.SERVER_PORT==='8443' && env.SERVER_SSL_ENABLED==='true' &&
    env.SERVER_SSL_KEY_STORE_PASSWORD===fixture.APICC_TLS_STORE_PASSWORD && env.APICC_SCHEDULER_MODE==='embedded' &&
    env.APICC_EXECUTION_CONTROL_BASE_URL===fixture.APICC_CONTROL_BASE_URL &&
    env.APICC_EXECUTION_MATERIALS_MASTER_KEY_FILE==='/run/apicc/materials-key' &&
    env.APICC_EXECUTION_MATERIALS_KEY_ID===fixture.APICC_EXECUTION_MATERIALS_KEY_ID &&
    control.networks.default.aliases.includes(fixture.APICC_CONTROL_HOST));
  requireLayout(!Object.hasOwn(env,'APICC_SERVER_ADMIN_PASSWORD') &&
    (initial ? env[activation]==='one-time-validation-only' : !Object.hasOwn(env,activation)));
  for(const [service,volume,targets] of [
    [control,'control-data',['tls','materials-key']],
    [agent,'agent-data',['deployment.json','agent-token','control-ca.pem']],
  ]) {
    requireLayout(service.volumes.length===targets.length+1 && service.volumes.some(v=>
      v.type==='volume' && v.source===volume && v.target==='/data' && !v.read_only));
    for(const name of targets)requireLayout(service.volumes.some(v=>v.type==='bind' && v.read_only===true &&
      v.target==='/run/apicc/'+name && v.source.replaceAll('\\','/').endsWith('/fixture/'+name)));
  }
}

export function checkRunnerCompose(mode,root=process.cwd(),run=spawnSync) {
  requireLayout(mode==='normal'||mode==='bootstrap');
  const {source,overlay}=runnerInputs(root),initial=mode==='bootstrap';
  const cwd=mkdtempSync(join(tmpdir(),'apicc-compose-'));
  try {
    const inputs=initial?{...fixture,[activation]:'one-time-validation-only'}:fixture;
    writeFileSync(join(cwd,'fixture.env'),Object.entries(inputs).map(([k,v])=>k+'='+v+'\n').join(''));
    writeFileSync(join(cwd,'compose.yml'),source);
    if(initial)writeFileSync(join(cwd,'bootstrap.yml'),overlay);
    const env={HOME:cwd,USERPROFILE:cwd,DOCKER_CONFIG:cwd,COMPOSE_DISABLE_ENV_FILE:'1'};
    for(const key of ['PATH','PATHEXT','SystemRoot','WINDIR','SystemDrive','ProgramFiles','ProgramFiles(x86)','TEMP','TMP'])
      if(process.env[key])env[key]=process.env[key];
    const args=['compose','--project-name','apicc-validation','--env-file','fixture.env','-f','compose.yml',
      ...(initial?['-f','bootstrap.yml']:[]),'config','--format','json'];
    const result=run('docker',args,{cwd,env,encoding:'utf8',windowsHide:true,timeout:30000,stdio:'pipe'});
    if(result.status!==0 || result.signal || result.error)throw Error('执行代理 Docker Compose 配置解析失败');
    verifyModel(JSON.parse(result.stdout),initial);
  } finally {
    rmSync(cwd,{recursive:true,force:true,maxRetries:3});
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  try { checkRunnerCompose(process.argv[2]); }
  catch {
    // Neither Compose diagnostics nor parser excerpts are safe to print.
    console.error('执行代理部署模板核验失败，请检查样例、挂载、入口和 Docker Compose 可用性');
    process.exitCode=1;
  }
}

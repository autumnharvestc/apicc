import {spawnSync} from 'node:child_process';
import {lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const {parse}=createRequire(new URL('../../../packages/core/package.json',import.meta.url))('yaml');
const activation='APITERN_SERVER_ADMIN_ACTIVATION_CODE';
const controlSettings=['APITERN_SCHEDULER_MODE','SERVER_PORT','SERVER_SSL_ENABLED','SERVER_SSL_KEY_STORE',
  'SERVER_SSL_KEY_STORE_TYPE','SERVER_SSL_KEY_STORE_PASSWORD','APITERN_SERVER_ADMIN_USERNAME',
  'APITERN_EXECUTION_CONTROL_BASE_URL','APITERN_EXECUTION_MATERIALS_MASTER_KEY_FILE','APITERN_EXECUTION_MATERIALS_KEY_ID',
  'APITERN_HEALTHCHECK_URL','APITERN_HEALTHCHECK_CA_FILE'];
const fixture={
  APITERN_SERVER_IMAGE:'apitern-server:validation', APITERN_AGENT_IMAGE:'apitern-runner-agent:validation',
  APITERN_AGENT_TMPFS_SIZE:'4g', APITERN_HTTPS_PORT:'8443', APITERN_SERVER_ADMIN_USERNAME:'validation-admin',
  APITERN_CONTROL_HOST:'control.example.test', APITERN_CONTROL_BASE_URL:'https://control.example.test:8443/api/v1',
  APITERN_TLS_DIRECTORY:'./fixture/tls', APITERN_MASTER_KEY_FILE:'./fixture/materials-key',
  APITERN_EXECUTION_MATERIALS_KEY_ID:'restored-key',
  APITERN_AGENT_CONFIG_FILE:'./fixture/deployment.json', APITERN_AGENT_TOKEN_FILE:'./fixture/agent-token',
  APITERN_AGENT_CA_FILE:'./fixture/control-ca.pem', APITERN_TLS_STORE_PASSWORD:'validation-only',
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
  requireLayout(lines.every(s=>/^APITERN_[A-Z_]+=[A-Za-z0-9_./:-]+$/.test(s)));
  const example=Object.fromEntries(lines.map(s=>s.split('=')));
  requireLayout(lines.length===Object.keys(fixture).length && keys(example,Object.keys(fixture).join(' ')) &&
    example.APITERN_TLS_STORE_PASSWORD==='REPLACE_WITH_PKCS12_PASSWORD'&&example.APITERN_EXECUTION_MATERIALS_KEY_ID==='primary');
  const source=read('compose.yml'),overlay=read('bootstrap.yml');
  const yaml=text=>parse(text,{prettyErrors:false,maxAliasCount:0});
  const normal=yaml(source),bootstrap=yaml(overlay);
  requireLayout(keys(normal,'services volumes') && keys(normal.services,'control agent') &&
    keys(normal.volumes,'control-data agent-data') && Object.values(normal.volumes).every(v=>v===null) &&
    keys(normal.services.control,'image init ports environment networks volumes') &&
    keys(normal.services.agent,'image init read_only stop_grace_period depends_on tmpfs volumes') &&
    keys(bootstrap,'services') && keys(bootstrap.services,'control') && keys(bootstrap.services.control,'environment') &&
    keys(bootstrap.services.control.environment,activation) && keys(normal.services.control.environment,controlSettings.join(' ')));
  return {example,source,overlay,normal,bootstrap};
}

function verifyModel(model,initial) {
  requireLayout(keys(model.services,'agent control'));
  const {agent,control}=model.services,env=control.environment;
  requireLayout(control.image===fixture.APITERN_SERVER_IMAGE && agent.image===fixture.APITERN_AGENT_IMAGE &&
    agent.read_only===true && agent.init===true && control.init===true && agent.depends_on.control.condition==='service_healthy' &&
    agent.tmpfs?.length===1 && agent.tmpfs[0]==='/tmp:size='+fixture.APITERN_AGENT_TMPFS_SIZE+',mode=1777' &&
    !Object.keys(agent.environment??{}).length && keys(env,(initial?[...controlSettings,activation]:controlSettings).join(' ')));
  const [port]=control.ports;
  requireLayout(control.ports.length===1 && port.host_ip==='127.0.0.1' && String(port.published)===fixture.APITERN_HTTPS_PORT &&
    port.target===8443 && env.SERVER_PORT==='8443' && env.SERVER_SSL_ENABLED==='true' &&
    env.SERVER_SSL_KEY_STORE_PASSWORD===fixture.APITERN_TLS_STORE_PASSWORD && env.APITERN_SCHEDULER_MODE==='embedded' &&
    env.SERVER_SSL_KEY_STORE==='file:/run/apicc/tls/control.p12' && env.SERVER_SSL_KEY_STORE_TYPE==='PKCS12' &&
    env.APITERN_SERVER_ADMIN_USERNAME===fixture.APITERN_SERVER_ADMIN_USERNAME &&
    env.APITERN_HEALTHCHECK_CA_FILE==='/run/apicc/tls/control-ca.pem' && env.APITERN_HEALTHCHECK_URL==='https://localhost:8443/api/v1/ping' &&
    env.APITERN_EXECUTION_CONTROL_BASE_URL===fixture.APITERN_CONTROL_BASE_URL &&
    env.APITERN_EXECUTION_MATERIALS_MASTER_KEY_FILE==='/run/apicc/materials-key' &&
    env.APITERN_EXECUTION_MATERIALS_KEY_ID===fixture.APITERN_EXECUTION_MATERIALS_KEY_ID &&
    control.networks.default.aliases.includes(fixture.APITERN_CONTROL_HOST));
  requireLayout(!Object.hasOwn(env,'APITERN_SERVER_ADMIN_PASSWORD') &&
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
  const cwd=mkdtempSync(join(tmpdir(),'apitern-compose-'));
  try {
    const inputs=initial?{...fixture,[activation]:'one-time-validation-only'}:fixture;
    writeFileSync(join(cwd,'compose.yml'),source);
    if(initial)writeFileSync(join(cwd,'bootstrap.yml'),overlay);
    const env={HOME:cwd,USERPROFILE:cwd,DOCKER_CONFIG:cwd,COMPOSE_DISABLE_ENV_FILE:'1'};
    for(const key of ['PATH','PATHEXT','SystemRoot','WINDIR','SystemDrive','ProgramFiles','ProgramFiles(x86)','TEMP','TMP'])
      if(process.env[key])env[key]=process.env[key];
    const args=['compose','--project-name','apitern-validation','--env-file','fixture.env','-f','compose.yml',
      ...(initial?['-f','bootstrap.yml']:[]),'config','--format','json'];
    // Host-side interpolation accepts either spelling. Both must render the same single set of control settings.
    for (const prefix of ['APITERN_', 'APICC_']) {
      writeFileSync(join(cwd,'fixture.env'),Object.entries(inputs).map(([k,v])=>k.replace(/^APITERN_/,prefix)+'='+v+'\n').join(''));
      const result=run('docker',args,{cwd,env,encoding:'utf8',windowsHide:true,timeout:30000,stdio:'pipe'});
      let model;
      try {
        if(result.status!==0 || result.signal || result.error)throw Error();
        model=JSON.parse(result.stdout);
      } catch {
        throw Error('执行代理 Docker Compose 配置解析失败');
      }
      verifyModel(model,initial);
    }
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

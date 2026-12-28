import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function checkRendered(input,keyId,source) {
  const {volumes,environment}=input.services.server;
  const mounts=volumes.filter(v=>v.target==='/run/apicc/materials-key');
  assert.equal(mounts.length,1);
  assert.ok(volumes.some(v=>v.type==='volume'&&v.target==='/data'&&v.source==='apicc-data'&&!v.read_only));
  const [mount]=mounts;
  assert.ok(mount.type==='bind'&&mount.read_only&&mount.bind?.create_host_path!==true);
  assert.ok(mount.source.replaceAll('\\','/')===source.replaceAll('\\','/'));
  assert.ok(environment.APICC_EXECUTION_MATERIALS_MASTER_KEY_FILE===mount.target);
  assert.ok(environment.APICC_EXECUTION_MATERIALS_KEY_ID===keyId);
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const source=resolve('local','affected','unused-materials-file');
  for(const value of ['primary','restore-test']){
    const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>/^(path|systemroot|temp|tmp|windir|userprofile|home|programfiles|programdata)$/i.test(name)));
    env.APICC_SERVER_ENV_FILE='.env.example';
    env.APICC_MASTER_KEY_FILE=source;
    if(value!=='primary')env.APICC_EXECUTION_MATERIALS_KEY_ID=value;
    const run=spawnSync('docker',['compose','--env-file','deploy/.env.example','-f','deploy/docker-compose.yml',
      '-f','deploy/docker-compose.materials.yml','config','--format','json'],{env,encoding:'utf8',windowsHide:true,timeout:60000});
    if(run.status!==0)throw Error('无法解析材料模板和控制端部署配置');
    checkRendered(JSON.parse(run.stdout),value,source);
  }
}

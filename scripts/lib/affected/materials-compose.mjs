import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function checkRendered(input,keyId,source) {
  const {volumes,environment}=input.services.server;
  const mounts=volumes.filter(v=>v.target==='/run/apicc/materials-key');
  assert.equal(mounts.length,1);
  const data=volumes.filter(v=>v.target==='/data');
  assert.equal(data.length,1);
  assert.ok(data[0].type==='volume'&&data[0].source==='apicc-data'&&!data[0].read_only);
  const [mount]=mounts;
  assert.ok(mount.type==='bind'&&mount.read_only&&mount.bind?.create_host_path!==true);
  assert.ok(mount.source.replaceAll('\\','/')===source.replaceAll('\\','/'));
  for (const [suffix,expected] of [['MASTER_KEY_FILE',mount.target],['KEY_ID',keyId]]) {
    // Old env_file entries must not disagree with the resolved overlay. Never echo either value.
    const legacy='APICC_EXECUTION_MATERIALS_'+suffix;
    assert.ok(environment['APITERN_EXECUTION_MATERIALS_'+suffix]===expected);
    assert.ok(!Object.hasOwn(environment,legacy)||environment[legacy]===expected);
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const source=resolve('local','affected','unused-materials-file');
  for(const prefix of ['APITERN_','APICC_'])for(const value of ['primary','restore-test']){
    const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>/^(path|systemroot|temp|tmp|windir|userprofile|home|programfiles|programdata)$/i.test(name)));
    env.APITERN_SERVER_ENV_FILE='.env.example';
    env[prefix+'MASTER_KEY_FILE']=source;
    if(value!=='primary')env[prefix+'EXECUTION_MATERIALS_KEY_ID']=value;
    const run=spawnSync('docker',['compose','--env-file','deploy/.env.example','-f','deploy/docker-compose.yml',
      '-f','deploy/docker-compose.materials.yml','config','--format','json'],{env,encoding:'utf8',windowsHide:true,timeout:60000});
    try {
      if(run.status!==0 || run.signal || run.error)throw Error();
      checkRendered(JSON.parse(run.stdout),value,source);
    } catch { throw Error('无法核实材料模板和控制端部署配置'); }
  }
}

import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

const {parse}=createRequire(new URL('../../packages/core/package.json',import.meta.url))('yaml');
const read=path=>readFileSync(new URL('../../'+path,import.meta.url),'utf8');
const manifest=path=>parse(read('deploy/'+path));

test('restore instructions coordinate the persistent scheduler mode before restart',()=>{
  for(const file of ['docs/deploy.md','deploy/k8s/README.md']) {
    const steps=read(file);
    assert.match(steps,/GET \/api\/v1\/scheduler\/control[\s\S]*expectedVersion[\s\S]*disabled[\s\S]*APITERN_SCHEDULER_MODE[\s\S]*交接回原模式/);
  }
  assert.equal(manifest('k8s/configmap.yaml').data.APITERN_SCHEDULER_MODE,'embedded');
  assert.equal(manifest('runner-agent/compose.yml').services.control.environment.APITERN_SCHEDULER_MODE,
    '${APITERN_SCHEDULER_MODE:-${APICC_SCHEDULER_MODE:-embedded}}');
  assert.match(read('docs/deploy.md'),/-e APITERN_SCHEDULER_MODE=disabled -e APICC_SCHEDULER_MODE=disabled/);
});

test('single-writer volume and HTTPS entry point match the deployment and recovery steps',()=>{
  const deployment=manifest('k8s/deployment.yaml').spec, config=manifest('k8s/configmap.yaml').data;
  const service=manifest('k8s/service.yaml'), ingress=manifest('k8s/ingress.yaml').spec;
  assert.equal(deployment.replicas,1);
  assert.equal(deployment.strategy.type,'Recreate');
  assert.equal(manifest('k8s/pvc.yaml').metadata.name,'apicc-server-data');
  assert.deepEqual(deployment.template.spec.securityContext,{runAsNonRoot:true,runAsUser:10001,runAsGroup:10001,fsGroup:10001});
  const mount=deployment.template.spec.containers[0].volumeMounts.find(row=>row.mountPath==='/data');
  assert.equal(deployment.template.spec.volumes.find(row=>row.name===mount.name).persistentVolumeClaim.claimName,
    manifest('k8s/pvc.yaml').metadata.name);
  assert.match(config.SPRING_DATASOURCE_URL,/file:\/data\/metadata;/);
  assert.equal(service.spec.type,'ClusterIP');
  assert.ok(service.spec.ports.every(port=>!port.nodePort));
  assert.deepEqual(manifest('k8s/network-policy.yaml').spec.podSelector.matchLabels,service.spec.selector);
  const route=ingress.rules[0], backend=route.http.paths[0].backend.service;
  assert.equal(backend.name,service.metadata.name);
  assert.equal(backend.port.number,service.spec.ports[0].port);
  assert.deepEqual(ingress.tls[0].hosts,[route.host]);
  assert.equal(config.APITERN_IDENTITY_PUBLIC_ORIGIN,'https://'+route.host);
  assert.equal(config.APITERN_EXECUTION_CONTROL_BASE_URL,config.APITERN_IDENTITY_PUBLIC_ORIGIN+'/api/v1');
});

test('backup resolves the attached source, validates it and restores to a separate volume',()=>{
  const instructions=read('docs/deploy.md');
  assert.doesNotMatch(instructions,/-v apicc-data:\/data/);
  assert.match(instructions,/docker inspect .*\.Mounts/);
  assert.match(instructions,/test -s "\$backup\/metadata.mv.db"/);
  assert.match(instructions,/docker volume create "\$restore"/);
  assert.match(instructions,/cmp .*metadata.mv.db/);
  assert.doesNotMatch(read('server/README.md'),/必须删除 .*server-data/);
});

test('agent deployment can reuse a control volume without retaining an administrator bootstrap secret',()=>{
  const normal=manifest('runner-agent/compose.yml').services;
  const initial=manifest('runner-agent/bootstrap.yml').services;
  assert.equal(normal.agent.depends_on.control.condition,'service_healthy');
  assert.equal(Object.keys(normal.control.environment).some(name=>/ADMIN_(PASSWORD|ACTIVATION_CODE)/.test(name)),false);
  assert.deepEqual(Object.keys(initial),['control']);
  assert.deepEqual(Object.keys(initial.control.environment),['APITERN_SERVER_ADMIN_ACTIVATION_CODE']);
  assert.match(initial.control.environment.APITERN_SERVER_ADMIN_ACTIVATION_CODE,/APITERN_SERVER_ADMIN_ACTIVATION_CODE:-\$\{APICC_SERVER_ADMIN_ACTIVATION_CODE:-\}\}/);
  assert.ok(normal.control.volumes.includes('control-data:/data'));
  assert.ok(normal.agent.volumes.includes('agent-data:/data'));
  const guide=read('deploy/runner-agent/README.md');
  const compose='"${run[@]}"';
  const wait='--no-build --pull never --wait --wait-timeout 180';
  const steps=[
    'APITERN_SERVER_ADMIN_ACTIVATION_CODE="$activation" node ../check-compose.mjs "${run[@]:2}" -f bootstrap.yml',
    'APITERN_SERVER_ADMIN_ACTIVATION_CODE="$activation" '+compose+' -f bootstrap.yml up -d '+wait+' control',
    'unset activation',
    'node ../check-compose.mjs "${run[@]:2}"',
    compose+' up -d --force-recreate '+wait+' control',
    '[[ ! -e "$identity" && ! -L "$identity" ]]',
    '/api/v1/runner/enroll',
    '.agentId==$id',
    'test -s "$pending"',
    'ln -T -- "$pending" "$identity"',
    'node ../check-compose.mjs "${run[@]:2}"',
    compose+' up -d '+wait+' agent',
  ];
  // Check all starts, including an accidental earlier one outside the ordered steps.
  assert.deepEqual(guide.split(/\r?\n/).filter(line=>(line.includes(compose) || /^\s*docker\s+compose\b/.test(line)) && /\s+up\s+/.test(line)),
    [steps[1],steps[4],steps.at(-1)]);
  let previous=-1;
  for(const step of steps){
    const index=guide.indexOf(step,previous+1);
    assert.ok(index>previous,'missing or out of order: '+step);
    previous=index;
  }
});

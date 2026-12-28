import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {runnerInputs,checkRunnerCompose} from '../lib/affected/runner-compose.mjs';

const root=resolve(import.meta.dirname,'../..');
const {parse}=createRequire(new URL('../../packages/core/package.json',import.meta.url))('yaml');
const cluster=name=>parse(readFileSync(join(root,'deploy/k8s',name+'.yaml'),'utf8'),{prettyErrors:false});

test('Kubernetes routes one canonical TLS host to the named internal HTTP port',()=>{
  const config=cluster('configmap'),service=cluster('service'),ingress=cluster('ingress');
  const pod=cluster('deployment').spec.template,server=pod.spec.containers.find(c=>c.name==='server');
  assert.equal(config.kind,'ConfigMap');
  assert.equal(config.metadata.name,server.envFrom.find(x=>x.configMapRef).configMapRef.name);
  assert.equal(config.data.APICC_SERVER_ALLOW_REGISTRATION,'false');
  const host='control.example.test',port=8080;
  assert.equal(config.data.APICC_IDENTITY_PUBLIC_ORIGIN,'https://'+host);
  assert.equal(config.data.APICC_EXECUTION_CONTROL_BASE_URL,'https://'+host+'/api/v1');
  assert.equal(config.data.SERVER_PORT,String(port));
  assert.deepEqual(server.ports,[{name:'http',containerPort:port}]);
  assert.equal(service.kind,'Service');
  assert.deepEqual(service.spec,{type:'ClusterIP',selector:pod.metadata.labels,ports:[{name:'http',port,targetPort:'http'}]});
  assert.equal(ingress.apiVersion,'networking.k8s.io/v1');assert.equal(ingress.kind,'Ingress');
  assert.deepEqual(ingress.spec,{
    ingressClassName:'apicc-ingress',tls:[{hosts:[host],secretName:'apicc-ingress-tls'}],
    rules:[{host,http:{paths:[{path:'/',pathType:'Prefix',backend:{service:{name:service.metadata.name,port:{number:port}}}}]}}],
  });
});

test('network policy restricts one peer by namespace AND pod on the control port',()=>{
  const policy=cluster('network-policy');
  assert.equal(policy.apiVersion,'networking.k8s.io/v1');assert.equal(policy.kind,'NetworkPolicy');
  assert.deepEqual(policy.spec,{
    podSelector:{matchLabels:{app:'apicc-server'}},policyTypes:['Ingress'],
    ingress:[{from:[{namespaceSelector:{matchLabels:{'kubernetes.io/metadata.name':'ingress-system'}},
      podSelector:{matchLabels:{'app.kubernetes.io/component':'controller'}}}],ports:[{port:8080,protocol:'TCP'}]}],
  });
});

test('runner example matches the private mounts, control TLS settings and single-use overlay',()=>{
  const {normal,bootstrap,example}=runnerInputs(root),{control,agent}=normal.services;
  assert.equal(example.APICC_CONTROL_BASE_URL,'https://'+example.APICC_CONTROL_HOST+':'+example.APICC_HTTPS_PORT+'/api/v1');
  assert.equal(example.APICC_CONTROL_HOST,'control.example.test');
  assert.equal(example.APICC_HTTPS_PORT,'8443');
  assert.equal(example.APICC_AGENT_TMPFS_SIZE,'4g');
  assert.equal(example.APICC_EXECUTION_MATERIALS_KEY_ID,'primary');
  assert.equal(example.APICC_SERVER_IMAGE,'apicc-server:local');
  assert.equal(example.APICC_AGENT_IMAGE,'apicc-runner-agent:local');
  assert.equal(example.APICC_SERVER_ADMIN_USERNAME,'admin');
  assert.deepEqual(agent.tmpfs,['/tmp:size=${APICC_AGENT_TMPFS_SIZE:-4g},mode=1777']);
  assert.equal(agent.stop_grace_period,'30s');
  assert.deepEqual(control.ports,['127.0.0.1:${APICC_HTTPS_PORT:-8443}:8443']);
  assert.equal(control.environment.SERVER_SSL_KEY_STORE,'file:/run/apicc/tls/control.p12');
  assert.equal(control.environment.SERVER_SSL_KEY_STORE_TYPE,'PKCS12');
  assert.equal(control.environment.APICC_HEALTHCHECK_CA_FILE,'/run/apicc/tls/control-ca.pem');
  assert.equal(control.environment.APICC_HEALTHCHECK_URL,'https://localhost:8443/api/v1/ping');
  assert.equal(control.environment.APICC_EXECUTION_MATERIALS_MASTER_KEY_FILE,'/run/apicc/materials-key');
  assert.equal(control.environment.APICC_EXECUTION_MATERIALS_KEY_ID,'${APICC_EXECUTION_MATERIALS_KEY_ID:-primary}');
  assert.match(control.environment.SERVER_SSL_KEY_STORE_PASSWORD,/^\$\{APICC_TLS_STORE_PASSWORD:\?[^}]+\}$/);
  assert.match(control.environment.APICC_EXECUTION_CONTROL_BASE_URL,/^\$\{APICC_CONTROL_BASE_URL:\?[^}]+\}$/);
  for(const [variable,file,service] of [
    ['TLS_DIRECTORY','tls',control],['MASTER_KEY_FILE','materials-key',control],
    ['AGENT_CONFIG_FILE','deployment.json',agent],['AGENT_TOKEN_FILE','agent-token',agent],['AGENT_CA_FILE','control-ca.pem',agent],
  ]) {
    const key='APICC_'+variable;
    assert.equal(example[key],'./secrets/'+file);
    assert.ok(service.volumes.some(v=>v.startsWith('${'+key+':?')&&v.endsWith('}:/run/apicc/'+file+':ro')));
  }
  assert.match(bootstrap.services.control.environment.APICC_SERVER_ADMIN_ACTIVATION_CODE,/^\$\{APICC_SERVER_ADMIN_ACTIVATION_CODE:\?[^}]+\}$/);
});

test('Compose uses isolated synthetic inputs for both modes and fails closed on invalid or unavailable output',()=>{
  for(const mode of ['normal','bootstrap']){
    const initial=mode==='bootstrap';let folder;
    assert.throws(()=>checkRunnerCompose(mode,root,(tool,args,{cwd,env})=>{
      folder=cwd;
      assert.equal(tool,'docker');
      assert.deepEqual(args,['compose','--project-name','apicc-validation','--env-file','fixture.env','-f','compose.yml',
        ...(initial?['-f','bootstrap.yml']:[]),'config','--format','json']);
      assert.deepEqual(readdirSync(cwd).sort(),[...(initial?['bootstrap.yml']:[]),'compose.yml','fixture.env']);
      assert.equal(env.HOME,cwd);assert.equal(env.USERPROFILE,cwd);assert.equal(env.DOCKER_CONFIG,cwd);
      assert.equal(env.COMPOSE_DISABLE_ENV_FILE,'1');assert.ok(!Object.keys(env).some(k=>/^APICC_|^COMPOSE_ENV_FILES$/.test(k)));
      const text=readFileSync(join(cwd,'fixture.env'),'utf8');
      assert.match(text,/^APICC_TLS_STORE_PASSWORD=validation-only$/m);
      assert.match(text,/^APICC_EXECUTION_MATERIALS_KEY_ID=restored-key$/m);
      assert.equal(text.includes('APICC_SERVER_ADMIN_ACTIVATION_CODE='),initial);
      return {status:1,stderr:'untrusted diagnostic'};
    }),/^Error: 执行代理 Docker Compose 配置解析失败$/);
    assert.ok(folder&&!existsSync(folder));
    assert.throws(()=>checkRunnerCompose(mode,root,()=>({status:0,stdout:'{"services":{}}'})),/模板结构/);
  }
});

test('successful Compose output must preserve the activation boundary, entry address and read-only mounts',()=>{
  const volumes=(name,files)=>[{type:'volume',source:name+'-data',target:'/data'},
    ...files.map(f=>({type:'bind',read_only:true,source:'/tmp/fixture/'+f,target:'/run/apicc/'+f}))];
  for(const mode of ['normal','bootstrap']) {
    const model={services:{
      agent:{image:'apicc-runner-agent:validation',init:true,read_only:true,depends_on:{control:{condition:'service_healthy'}},
        volumes:volumes('agent',['deployment.json','agent-token','control-ca.pem'])},
      control:{image:'apicc-server:validation',init:true,ports:[{host_ip:'127.0.0.1',published:'8443',target:8443}],
        networks:{default:{aliases:['control.example.test']}},volumes:volumes('control',['tls','materials-key']),
        environment:{SERVER_PORT:'8443',SERVER_SSL_ENABLED:'true',SERVER_SSL_KEY_STORE_PASSWORD:'validation-only',
          APICC_SCHEDULER_MODE:'embedded',APICC_EXECUTION_CONTROL_BASE_URL:'https://control.example.test:8443/api/v1',
          APICC_EXECUTION_MATERIALS_KEY_ID:'restored-key',APICC_EXECUTION_MATERIALS_MASTER_KEY_FILE:'/run/apicc/materials-key'}},
    }};
    const {agent,control}=model.services;
    if(mode==='bootstrap')control.environment.APICC_SERVER_ADMIN_ACTIVATION_CODE='one-time-validation-only';
    const check=()=>checkRunnerCompose(mode,root,()=>({status:0,stdout:JSON.stringify(model)}));
    check();
    control.environment.APICC_EXECUTION_MATERIALS_KEY_ID='primary';assert.throws(check,/模板结构/);
    control.environment.APICC_EXECUTION_MATERIALS_KEY_ID='restored-key';
    agent.volumes[2].read_only=false;assert.throws(check,/模板结构/);agent.volumes[2].read_only=true;
    control.ports[0].host_ip='0.0.0.0';assert.throws(check,/模板结构/);control.ports[0].host_ip='127.0.0.1';
    if(mode==='bootstrap')delete control.environment.APICC_SERVER_ADMIN_ACTIVATION_CODE;
    else control.environment.APICC_SERVER_ADMIN_ACTIVATION_CODE='one-time-validation-only';
    assert.throws(check,/模板结构/);
  }
});

test('unreviewed Compose file references and secrets are rejected before invoking Compose',t=>{
  const folder=mkdtempSync(join(tmpdir(),'apicc-deploy-test-'));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const dir=join(folder,'deploy','runner-agent');mkdirSync(dir,{recursive:true});
  const read=name=>readFileSync(join(root,'deploy','runner-agent',name),'utf8');
  let calls=0;
  for(const [name,mutate] of [
    ['compose.yml',s=>'include: [private.yml]\n'+s],
    ['compose.yml',s=>s.replace('  control:\n','  control:\n    env_file: .env\n')],
    ['bootstrap.yml',s=>s.replace('  control:\n','  control:\n    extends: {file: other.yml, service: other}\n')],
    ['agent.env.example',s=>s+'\nCOMPOSE_ENV_FILES=.env\n'],
    ['agent.env.example',s=>s.replace('REPLACE_WITH_PKCS12_PASSWORD','unexpected-value')],
  ]){
    for(const file of ['compose.yml','bootstrap.yml','agent.env.example']){
      const source=read(file).replaceAll('\r\n','\n');
      writeFileSync(join(dir,file),file===name?mutate(source):source);
    }
    assert.throws(()=>checkRunnerCompose('bootstrap',folder,()=>{calls++}),/模板结构/);
  }
  assert.equal(calls,0);
});

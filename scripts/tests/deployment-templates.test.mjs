import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {runnerInputs,checkRunnerCompose} from '../lib/affected/runner-compose.mjs';

const root=resolve(import.meta.dirname,'../..');
const {parse}=createRequire(new URL('../../packages/core/package.json',import.meta.url))('yaml');
const cluster=name=>parse(readFileSync(join(root,'deploy/k8s',name+'.yaml'),'utf8'),{prettyErrors:false});

test('administrator bootstrap validation rejects both spellings of stored credentials without exposing values',t=>{
  const cwd=mkdtempSync(join(tmpdir(),'apitern-bootstrap-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true,maxRetries:3}));
  const example='deploy/.env.example',secret='deploy/k8s/secret.yaml',config='server/src/main/resources/application.yml';
  for(const dir of ['deploy/k8s','server/src/main/resources'])mkdirSync(join(cwd,dir),{recursive:true});
  const files=Object.fromEntries([example,secret,config].map(file=>[file,readFileSync(join(root,file),'utf8')]));
  const run=(file,mutate)=>{
    for(const [name,text] of Object.entries(files))writeFileSync(join(cwd,name),name===file?mutate(text):text);
    const result=spawnSync(process.execPath,[join(root,'scripts/lib/affected/deployment.mjs')],{cwd,encoding:'utf8',windowsHide:true});
    assert.ifError(result.error);
    assert.doesNotMatch(result.stdout+result.stderr,/private-bootstrap-value/);
    return result.status;
  };
  assert.equal(run(),0);
  for(const [file,mutate] of [
    [example,s=>s+'\nAPICC_SERVER_ADMIN_ACTIVATION_CODE=private-bootstrap-value\n'],
    [example,s=>s+'\nexport APITERN_SERVER_ADMIN_PASSWORD=private-bootstrap-value\n'],
    [example,s=>s+'\nAPICC_SERVER_ADMIN_PASSWORD=private-bootstrap-value\n'],
    [example,s=>s+'\nAPITERN_SERVER_ADMIN_PASSWORD: private-bootstrap-value\n'],
    [example,s=>s+'\n APITERN_SERVER_ADMIN_ACTIVATION_CODE = private-bootstrap-value\n'],
    [secret,s=>s+'\n  APICC_SERVER_ADMIN_PASSWORD: private-bootstrap-value\n'],
    [secret,s=>s+'\n  APITERN_SERVER_ADMIN_PASSWORD: private-bootstrap-value\n'],
    [secret,s=>s+'\ndata:\n  APICC_SERVER_ADMIN_ACTIVATION_CODE: private-bootstrap-value\n'],
    [secret,s=>s+'\n  APITERN_SERVER_ADMIN_ACTIVATION_CODE: private-bootstrap-value\n'],
    [config,s=>s+'\napicc:\n  server:\n    admin-password: private-bootstrap-value\n'],
    [config,s=>s+'\napicc.server.admin-password: private-bootstrap-value\n'],
    [config,s=>s.replace('admin-password: ""','admin-password: ""\n    adminPassword: private-bootstrap-value')],
    [config,s=>s.replace('idle-timeout-minutes: 60','idle-timeout-minutes: 0')],
    [config,s=>s.replace('admin-password: ""','admin-password: private-bootstrap-value')],
  ]) {
    assert.notEqual(mutate(files[file]),files[file]);
    assert.equal(run(file,mutate),1,file);
  }
});

test('Compose preflight compares aliases after shell and file resolution without disclosing values',t=>{
  const cwd=mkdtempSync(join(tmpdir(),'apitern-preflight-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true,maxRetries:3}));
  const env={HOME:cwd,USERPROFILE:cwd,DOCKER_CONFIG:cwd,COMPOSE_DISABLE_ENV_FILE:'1'};
  for(const key of ['PATH','PATHEXT','SystemRoot','WINDIR','SystemDrive','ProgramFiles','ProgramFiles(x86)','TEMP','TMP'])
    if(process.env[key])env[key]=process.env[key];
  // Never pass unreviewed deployment files, includes, host paths or credentials to Compose.
  writeFileSync(join(cwd,'compose.yml'),[
    'services:', '  control:', '    image: apitern-server:validation', '    env_file: container.env',
    '    environment:', '      SERVER_SSL_KEY_STORE_PASSWORD: ${APITERN_TLS_STORE_PASSWORD:-${APICC_TLS_STORE_PASSWORD:-}}',
  ].join('\n'));
  writeFileSync(join(cwd,'bootstrap.yml'),[
    'services:', '  control:', '    environment:',
    '      APITERN_SERVER_ADMIN_ACTIVATION_CODE: ${APITERN_SERVER_ADMIN_ACTIVATION_CODE:-${APICC_SERVER_ADMIN_ACTIVATION_CODE:-}}',
  ].join('\n'));
  const run=(file,overrides={},container='')=>{
    writeFileSync(join(cwd,'fixture.env'),file);
    writeFileSync(join(cwd,'container.env'),container);
    const result=spawnSync(process.execPath,[join(root,'deploy','check-compose.mjs'),'--project-name','apitern-validation',
      '--env-file','fixture.env','-f','compose.yml','-f','bootstrap.yml'],
      {cwd,env:{...env,...overrides},encoding:'utf8',windowsHide:true,timeout:75000});
    assert.doesNotMatch(result.stdout+result.stderr,/private-(password|activation|other)/);
    assert.ifError(result.error);
    return result;
  };
  const legacy='APICC_TLS_STORE_PASSWORD=private-password\nAPICC_SERVER_ADMIN_ACTIVATION_CODE=private-activation\n';
  assert.equal(run(legacy).status,0);
  assert.equal(run(legacy.replaceAll('APICC_', 'APITERN_')).status,0);
  assert.equal(run(legacy,{APITERN_TLS_STORE_PASSWORD:'private-password'}).status,0);
  for(const result of [
    run(legacy,{APITERN_TLS_STORE_PASSWORD:'private-other',APITERN_CONFIGURATION_CONFLICT:'1'}),
    run(legacy,{APITERN_SERVER_ADMIN_ACTIVATION_CODE:'private-other'}),
    run(legacy,{},'APITERN_SERVER_ADMIN_PASSWORD=private-password\nAPICC_SERVER_ADMIN_PASSWORD=private-other\n'),
  ]){
    assert.equal(result.status,1);
    assert.match(result.stderr,/APITERN_CONFIGURATION_CONFLICT/);
  }
  assert.equal(run('APITERN_TLS_STORE_PASSWORD=private-password\n').status,1);
  const required = {
    'runner-agent/compose.yml': ['TLS_STORE_PASSWORD', 'CONTROL_BASE_URL', 'TLS_DIRECTORY', 'MASTER_KEY_FILE', 'AGENT_CONFIG_FILE', 'AGENT_TOKEN_FILE', 'AGENT_CA_FILE'],
    'runner-agent/bootstrap.yml': ['SERVER_ADMIN_ACTIVATION_CODE'],
    'docker-compose.materials.yml': ['MASTER_KEY_FILE'],
    'docker-compose.collaboration.yml': ['COLLABORATION_IN_FLIGHT_BYTES', 'COLLABORATION_HEADROOM_BYTES'],
    'docker-compose.synchronization.yml': ['SYNC_RUNTIME_MEMORY_BYTES', 'SYNC_PRIVATE_TMPFS_BYTES'],
  };
  // Extract only reviewed names. Never load a candidate service, volume, env_file or include.
  const pairs = new Map();
  for(const [path,names] of Object.entries(required)){
    const source = readFileSync(join(root,'deploy',path),'utf8');
    const expressions = new Set(source.match(/\$\{APITERN_[A-Z0-9_]+:-\$\{APICC_[A-Z0-9_]+:-\}\}/g));
    assert.equal(expressions.size, names.length, path);
    for(const name of names) {
      const expression = '${APITERN_'+name+':-${APICC_'+name+':-}}';
      assert.ok(expressions.has(expression), path+' requires '+name);
      pairs.set(name, expression);
    }
  }
  const names = [...pairs.keys()];
  writeFileSync(join(cwd,'compose.yml'),[
    'services:', '  control:', '    image: apitern-server:validation', '    environment:',
    ...names.map(name=>'      FIELD_'+name+': "' + pairs.get(name)+'"'),
  ].join('\n'));
  writeFileSync(join(cwd,'bootstrap.yml'),'services: {}\n');
  for (const prefix of ['APITERN_', 'APICC_']) {
    const inputs = names.map(name=>prefix+name+'=private-password');
    assert.equal(run(inputs.join('\n')).status,0);
    for(const [index,name] of names.entries()){
      const result=run(inputs.filter((_,i)=>i!==index).join('\n'));
      assert.equal(result.status,1, prefix+name);
      assert.match(result.stderr,/APITERN_REQUIRED_CONFIGURATION_MISSING/);
    }
    assert.equal(run(inputs.map(line=>line.replace('private-password','')).join('\n')).status,1);
    assert.equal(run(inputs.join('\n'),{[prefix+names[0]]:' '}).status,1);
  }
});

test('Kubernetes routes one canonical TLS host to the named internal HTTP port',()=>{
  const config=cluster('configmap'),service=cluster('service'),ingress=cluster('ingress');
  const pod=cluster('deployment').spec.template,server=pod.spec.containers.find(c=>c.name==='server');
  assert.equal(config.kind,'ConfigMap');
  assert.equal(config.metadata.name,server.envFrom.find(x=>x.configMapRef).configMapRef.name);
  assert.equal(config.data.APITERN_SERVER_ALLOW_REGISTRATION,'false');
  assert.equal(server.image,'apitern-server:local');
  const secret=cluster('secret');
  assert.equal(secret.metadata.name,'apicc-server-admin');
  assert.equal(server.envFrom.find(x=>x.secretRef).secretRef.name,secret.metadata.name);
  assert.deepEqual(secret.stringData,{APITERN_SERVER_ADMIN_USERNAME:'admin',APITERN_SERVER_ADMIN_ACTIVATION_CODE:''});
  const host='control.example.test',port=8080;
  assert.equal(config.data.APITERN_IDENTITY_PUBLIC_ORIGIN,'https://'+host);
  assert.equal(config.data.APITERN_EXECUTION_CONTROL_BASE_URL,'https://'+host+'/api/v1');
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
  assert.equal(example.APITERN_CONTROL_BASE_URL,'https://'+example.APITERN_CONTROL_HOST+':'+example.APITERN_HTTPS_PORT+'/api/v1');
  assert.equal(example.APITERN_CONTROL_HOST,'control.example.test');
  assert.equal(example.APITERN_HTTPS_PORT,'8443');
  assert.equal(example.APITERN_AGENT_TMPFS_SIZE,'4g');
  assert.equal(example.APITERN_EXECUTION_MATERIALS_KEY_ID,'primary');
  assert.equal(example.APITERN_SERVER_IMAGE,'apitern-server:local');
  assert.equal(example.APITERN_AGENT_IMAGE,'apitern-runner-agent:local');
  assert.equal(example.APITERN_SERVER_ADMIN_USERNAME,'admin');
  assert.equal(control.image,'${APITERN_SERVER_IMAGE:-${APICC_SERVER_IMAGE:-apitern-server:local}}');
  assert.equal(agent.image,'${APITERN_AGENT_IMAGE:-${APICC_AGENT_IMAGE:-apitern-runner-agent:local}}');
  assert.deepEqual(agent.tmpfs,['/tmp:size=${APITERN_AGENT_TMPFS_SIZE:-${APICC_AGENT_TMPFS_SIZE:-4g}},mode=1777']);
  assert.equal(agent.stop_grace_period,'30s');
  assert.deepEqual(control.ports,['127.0.0.1:${APITERN_HTTPS_PORT:-${APICC_HTTPS_PORT:-8443}}:8443']);
  assert.equal(control.environment.SERVER_SSL_KEY_STORE,'file:/run/apicc/tls/control.p12');
  assert.equal(control.environment.SERVER_SSL_KEY_STORE_TYPE,'PKCS12');
  assert.equal(control.environment.APITERN_HEALTHCHECK_CA_FILE,'/run/apicc/tls/control-ca.pem');
  assert.equal(control.environment.APITERN_HEALTHCHECK_URL,'https://localhost:8443/api/v1/ping');
  assert.equal(control.environment.APITERN_EXECUTION_MATERIALS_MASTER_KEY_FILE,'/run/apicc/materials-key');
  assert.equal(control.environment.APITERN_EXECUTION_MATERIALS_KEY_ID,'${APITERN_EXECUTION_MATERIALS_KEY_ID:-${APICC_EXECUTION_MATERIALS_KEY_ID:-primary}}');
  assert.match(control.environment.SERVER_SSL_KEY_STORE_PASSWORD,/^\$\{APITERN_TLS_STORE_PASSWORD:-\$\{APICC_TLS_STORE_PASSWORD:-\}\}$/);
  assert.match(control.environment.APITERN_EXECUTION_CONTROL_BASE_URL,/^\$\{APITERN_CONTROL_BASE_URL:-\$\{APICC_CONTROL_BASE_URL:-\}\}$/);
  for(const [variable,file,service] of [
    ['TLS_DIRECTORY','tls',control],['MASTER_KEY_FILE','materials-key',control],
    ['AGENT_CONFIG_FILE','deployment.json',agent],['AGENT_TOKEN_FILE','agent-token',agent],['AGENT_CA_FILE','control-ca.pem',agent],
  ]) {
    const key='APITERN_'+variable;
    assert.equal(example[key],'./secrets/'+file);
    assert.ok(service.volumes.some(v=>v==='${'+key+':-${APICC_'+variable+':-}}:/run/apicc/'+file+':ro'));
  }
  assert.match(bootstrap.services.control.environment.APITERN_SERVER_ADMIN_ACTIVATION_CODE,/^\$\{APITERN_SERVER_ADMIN_ACTIVATION_CODE:-\$\{APICC_SERVER_ADMIN_ACTIVATION_CODE:-\}\}$/);
});

test('Compose uses isolated synthetic inputs for both modes and fails closed on invalid or unavailable output',()=>{
  for(const mode of ['normal','bootstrap']){
    const initial=mode==='bootstrap';let folder;
    assert.throws(()=>checkRunnerCompose(mode,root,(tool,args,{cwd,env})=>{
      folder=cwd;
      assert.equal(tool,'docker');
      assert.deepEqual(args,['compose','--project-name','apitern-validation','--env-file','fixture.env','-f','compose.yml',
        ...(initial?['-f','bootstrap.yml']:[]),'config','--format','json']);
      assert.deepEqual(readdirSync(cwd).sort(),[...(initial?['bootstrap.yml']:[]),'compose.yml','fixture.env']);
      assert.equal(env.HOME,cwd);assert.equal(env.USERPROFILE,cwd);assert.equal(env.DOCKER_CONFIG,cwd);
      assert.equal(env.COMPOSE_DISABLE_ENV_FILE,'1');assert.ok(!Object.keys(env).some(k=>/^API(?:TERN|CC)_|^COMPOSE_ENV_FILES$/.test(k)));
      const text=readFileSync(join(cwd,'fixture.env'),'utf8');
      assert.match(text,/^APITERN_TLS_STORE_PASSWORD=validation-only$/m);
      assert.match(text,/^APITERN_EXECUTION_MATERIALS_KEY_ID=restored-key$/m);
      assert.equal(text.includes('APITERN_SERVER_ADMIN_ACTIVATION_CODE='),initial);
      return {status:1,stderr:'untrusted diagnostic'};
    }),/^Error: 执行代理 Docker Compose 配置解析失败$/);
    assert.ok(folder&&!existsSync(folder));
    assert.throws(()=>checkRunnerCompose(mode,root,()=>({status:0,stdout:'{"services":{}}'})),/模板结构/);
    assert.throws(()=>checkRunnerCompose(mode,root,()=>({status:0,stdout:'private-invalid-json'})),/^Error: 执行代理 Docker Compose 配置解析失败$/);
  }
});

test('successful Compose output must preserve the activation boundary, entry address and read-only mounts',()=>{
  const volumes=(name,files)=>[{type:'volume',source:name+'-data',target:'/data'},
    ...files.map(f=>({type:'bind',read_only:true,source:'/tmp/fixture/'+f,target:'/run/apicc/'+f}))];
  for(const mode of ['normal','bootstrap']) {
    const model={services:{
      agent:{image:'apitern-runner-agent:validation',init:true,read_only:true,depends_on:{control:{condition:'service_healthy'}},
        tmpfs:['/tmp:size=4g,mode=1777'],
        volumes:volumes('agent',['deployment.json','agent-token','control-ca.pem'])},
      control:{image:'apitern-server:validation',init:true,ports:[{host_ip:'127.0.0.1',published:'8443',target:8443}],
        networks:{default:{aliases:['control.example.test']}},volumes:volumes('control',['tls','materials-key']),
        environment:{SERVER_PORT:'8443',SERVER_SSL_ENABLED:'true',SERVER_SSL_KEY_STORE_PASSWORD:'validation-only',
          SERVER_SSL_KEY_STORE:'file:/run/apicc/tls/control.p12',SERVER_SSL_KEY_STORE_TYPE:'PKCS12',
          APITERN_HEALTHCHECK_URL:'https://localhost:8443/api/v1/ping',APITERN_HEALTHCHECK_CA_FILE:'/run/apicc/tls/control-ca.pem',
          APITERN_SERVER_ADMIN_USERNAME:'validation-admin',
          APITERN_SCHEDULER_MODE:'embedded',APITERN_EXECUTION_CONTROL_BASE_URL:'https://control.example.test:8443/api/v1',
          APITERN_EXECUTION_MATERIALS_KEY_ID:'restored-key',APITERN_EXECUTION_MATERIALS_MASTER_KEY_FILE:'/run/apicc/materials-key'}},
    }};
    const {agent,control}=model.services;
    if(mode==='bootstrap')control.environment.APITERN_SERVER_ADMIN_ACTIVATION_CODE='one-time-validation-only';
    const inputs=[];
    const check=()=>checkRunnerCompose(mode,root,(_tool,_args,{cwd})=>{
      inputs.push(readFileSync(join(cwd,'fixture.env'),'utf8'));
      return {status:0,stdout:JSON.stringify(model)};
    });
    check();
    assert.equal(inputs.length,2);
    assert.doesNotMatch(inputs[0],/^APICC_/m);
    assert.equal(inputs[1],inputs[0].replaceAll('APITERN_', 'APICC_'));
    assert.equal(inputs[1].includes('APICC_SERVER_ADMIN_ACTIVATION_CODE='),mode==='bootstrap');
    control.environment.APITERN_EXECUTION_MATERIALS_KEY_ID='primary';assert.throws(check,/模板结构/);
    control.environment.APITERN_EXECUTION_MATERIALS_KEY_ID='restored-key';
    for(const key of ['APICC_SERVER_ADMIN_PASSWORD','APITERN_SERVER_ADMIN_PASSWORD','APICC_SERVER_ADMIN_ACTIVATION_CODE',
      'APICC_EXECUTION_MATERIALS_KEY_ID']){
      control.environment[key]='unexpected-private-value';assert.throws(check,/模板结构/);delete control.environment[key];
    }
    agent.environment={APITERN_SERVER_ADMIN_ACTIVATION_CODE:'unexpected-private-value'};
    assert.throws(check,/模板结构/);delete agent.environment;
    agent.volumes[2].read_only=false;assert.throws(check,/模板结构/);agent.volumes[2].read_only=true;
    control.ports[0].host_ip='0.0.0.0';assert.throws(check,/模板结构/);control.ports[0].host_ip='127.0.0.1';
    if(mode==='bootstrap')delete control.environment.APITERN_SERVER_ADMIN_ACTIVATION_CODE;
    else control.environment.APITERN_SERVER_ADMIN_ACTIVATION_CODE='one-time-validation-only';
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
    ['compose.yml',s=>s.replace('    environment:\n','    environment:\n      APICC_SERVER_ADMIN_ACTIVATION_CODE: injected\n')],
    ['compose.yml',s=>s.replace('    environment:\n','    environment:\n      APITERN_SERVER_ADMIN_PASSWORD: injected\n')],
    ['bootstrap.yml',s=>s.replace('  control:\n','  control:\n    extends: {file: other.yml, service: other}\n')],
    ['bootstrap.yml',s=>s.replace('    environment:\n','    environment:\n      APICC_SERVER_ADMIN_ACTIVATION_CODE: injected\n')],
    ['agent.env.example',s=>s+'\nCOMPOSE_ENV_FILES=.env\n'],
    ['agent.env.example',s=>s+'\nAPICC_SERVER_ADMIN_PASSWORD=injected\n'],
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

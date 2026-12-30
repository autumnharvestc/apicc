import { mkdtempSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {createServer} from 'node:http';
import {networkInterfaces} from 'node:os';
import {lookup} from 'node:dns/promises';
import {once} from 'node:events';
import {execFileSync} from 'node:child_process';

// Publish only on loopback. Both directions must return the one-time
// challenge. The container exits on completion or on its own deadline.
export async function containerProbe(launch,image,url,ready) {
  const name='apicc-probe-'+randomUUID();
  const script=`
    const timeout=setTimeout(()=>process.exit(1),20000);
    const url=new URL(process.argv[1]);
    const server=require('node:http').createServer((req,res)=>{
      if(req.url!==url.pathname){res.writeHead(404).end();return;}
      res.end(url.pathname);server.close(()=>clearTimeout(timeout));
    });
    server.listen(8301,'0.0.0.0',async()=>{
      const result=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(5000)});
      if(result.status!==204)process.exit(1);
    });
  `;
  const task=launch(['run','--rm','--init','--name',name,'-p','127.0.0.1::8301',
    '--entrypoint','node',image,'-e',script,url]);
  try {
    await Promise.race([ready,task.then(()=>{throw Error('容器未完成回调');})]);
    const port=execFileSync('docker',['port',name,'8301/tcp'],{encoding:'utf8',timeout:8000,windowsHide:true}).trim();
    if(!/^127\.0\.0\.1:\d+$/.test(port))throw Error('验收临时端口映射异常');
    const path=new URL(url).pathname;
    const response=await fetch('http://'+port+path,{redirect:'error',signal:AbortSignal.timeout(5000)});
    if(!response.ok||await response.text()!==path)throw Error('宿主访问验收容器失败');
  } finally {
    await task;
  }
  return task;
}

// Only address this host. A stale virtual adapter must not send an
// acceptance test to an unrelated listener or silently skip a real suite.
export async function preflight(image,probe,host) {
  if(!/^sha256:[0-9a-f]{64}$/.test(image))throw Error('验收镜像身份不明');
  const {address}=await lookup(host,{family:4});
  if(!Object.values(networkInterfaces()).flat().some(n=>n.address===address))
    throw Error('验收地址不属于本机，请核对 APICC_RUNNER_E2E_HOST');
  const paths=[randomUUID(),randomUUID()].map(id=>'/'+id);
  let received=0;
  let signal;
  const ready=new Promise(resolve=>{signal=resolve;});
  const server=createServer((req,res)=>{
    const next=received<paths.length&&req.method==='GET'&&req.url===paths[received];
    if(next)received++;
    res.writeHead(next?204:404,{Connection:'close'}).end();
    if(received===2)signal();
  });
  try {
    server.listen(0,'0.0.0.0');
    await once(server,'listening');
    const base='http://'+address+':'+server.address().port;
    const local=await fetch(base+paths[0],{redirect:'error',signal:AbortSignal.timeout(5000)});
    if(local.status!==204||received!==1)throw Error('验收宿主未就绪');
    const result=await probe(image,'http://'+host+':'+server.address().port+paths[1],ready);
    if(result.status!==0||result.signal||result.error)throw Error('验收容器与宿主互通失败');
    if(received!==2)throw Error('未收到本次验收容器回执');
    return {image,received};
  } finally {
    if(server.listening)await new Promise(done=>{server.close(done);server.closeAllConnections();});
  }
}

export const privateSuites = new Map([
  ['apps/runner-agent/tests/f7d-acceptance.test.ts', 'F7D'],
  ['packages/cli/tests/f7e-acceptance.test.ts', 'F7E'],
]);

// Both suites start a private database, HTTPS server, Linux agent and synthetic users.
// Pin the artifacts built for this worktree and never resume a manual acceptance session.
export function acceptanceEnv(root, file, image, run) {
  if (typeof run !== 'string' || !/^[a-f0-9-]{36}$/.test(run)) throw Error('缺少本轮验收标识');
  const suite = privateSuites.get(file);
  if (!suite || !image) throw Error('需要独立的验收套件与代理镜像');
  const parent = join(root, 'local/affected/acceptance', run);
  const target = join(parent, 'maven');
  const jars = readdirSync(target).filter(f => /^apitern-server-.+\.jar$/.test(f));
  if (jars.length !== 1) throw Error('无法确认当前构建的服务端 JAR');
  const path = mkdtempSync(join(parent, suite + '-'));
  const jar = join(target, jars[0]);
  return {
    [`APICC_${suite}_ROOT`]:path,
    [`APICC_${suite}_JAR`]:jar,
    [`APICC_${suite}_IMAGE`]:image,
    [`APICC_${suite}_HOLD_FOR_UI`]:'0',
    APICC_F7D_RESUME_ROOT:'', APICC_F7D_READY_FAULT:'0', APICC_F7D_FINAL_FIX:'1',
  };
}

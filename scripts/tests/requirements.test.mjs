import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const script=fileURLToPath(new URL('../check-requirements.mjs', import.meta.url));
const header='基线 abc1234\n';
const scope='| C-1 | 用例 | 本地、代理 | 只有所选行发出请求 |';
const done='| C-1 | 本地 | 已验 | 版本 abc1234 | 单行用例通过 | 收到 beta 一次 | 无 |';
const agent=done.replace('本地','代理');
const pending='| C-1 | 代理 | 待验 | abc1234 | 已过 | — | 等待代理连接 |';
function check(t, items, evidence, ...flags){
  const dir=mkdtempSync(join(tmpdir(),'apicc-scope-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  writeFileSync(join(dir,'requirements.md'),header+items);
  writeFileSync(join(dir,'evidence.md'),header+evidence.join('\n'));
  const run=(...args)=>spawnSync(process.execPath,[script,dir,...args],{encoding:'utf8'});
  if(!flags.includes('no-lock')){
    writeFileSync(join(dir,'requirements.md'),header+(items.includes('四证')||flags.includes('freeze-input')?items:scope));
    writeFileSync(join(dir,'evidence.md'),header+[done,pending].map(line=>line.replace('已验','待验').replace('无 |','待验 |')).join('\n'));
    const locked=run('--init');assert.equal(locked.status,0,locked.stderr);
    writeFileSync(join(dir,'requirements.md'),header+items);
    writeFileSync(join(dir,'evidence.md'),header+evidence.join('\n'));
  }
  if(flags.includes('drift'))writeFileSync(join(dir,'requirements.md'),header+items.replace('、代理',''));
  if(flags.includes('baseline'))writeFileSync(join(dir,'evidence.md'),'基线 abc5678\n'+evidence.join('\n'));
  flags=flags.filter(x=>!['no-lock','drift','baseline','freeze-input'].includes(x));
  const p=spawnSync(process.execPath,[script,dir,...flags],{encoding:'utf8'});
  return [p.status,p.stdout+p.stderr];
}
test('open evidence is visible and blocks closing only',t=>{
  const result=check(t,scope,[done,pending]);
  assert.equal(result[0],0);assert.match(result[1],/C-1.*代理.*待验/);
  assert.equal(check(t,scope,[done,pending],'--close')[0],2);
  assert.equal(check(t,scope,[done,agent],'--close')[0],0);
});
test('reject missing, repeated, unknown, weak evidence, invalid mode, malformed and duplicate scope',t=>{
  for(const [items,rows] of [[scope,[done]],[scope,[done,done,agent]],[scope,[done,agent,agent.replace('C-1','X-4')]],
    [scope,[agent,done.replace('收到 beta 一次','待验')]],[scope,[done,agent.replace('代理','未知')]],
    [scope,[done,agent.slice(0,-3)]],[scope+'\n'+scope,[done,agent]],['',[done,agent]],
    [scope,[done,pending.replace('等待代理连接','—')]],[scope,[done,agent.replace('已验','OK')]]]){
    const [status,details]=check(t,items,rows);assert.equal(status,1,details);assert.match(details,/范围|证据|编号|模式/);
  }
});
test('frozen requirements cannot be weakened by removing both scope and corresponding evidence',t=>{
  const [status,msg]=check(t,scope.replace('、代理',''),[done],'--expect','0'.repeat(64));
  assert.equal(status,1);assert.match(msg,/范围/);
});

test('close requires the original lock, baseline and real observations',t=>{
  for(const flag of ['no-lock','drift','baseline'])assert.equal(check(t,scope,[done,...(flag==='drift'?[]:[agent])],flag,'--close')[0],1,flag);
  for(const text of ['未运行','尚未核对','未实测','CI152 通过','检查失败','失败','阻塞','跳过','FAIL','skipped','blocked'])assert.equal(check(t,scope,[done,agent.replace('收到 beta 一次',text)],'--close')[0],1,text);
  for(const actual of ['没有核对','选择=选择订单；收件=阻塞；定义=项目未改写；历史=条数相同','选择= ；收件= ；定义= ；历史= 待验']){
    const [rc,msg]=check(t,scope.replace('只有','四证：只有'),[done.replace('收到 beta 一次',actual),agent],'--close');
    assert.equal(rc,1);assert.match(msg,/本地 证据不足/);
  }
});

test('a topic may be named cancel but a cancelled check cannot close it',t=>{
  const topic=scope.replace("用例","取消");
  assert.equal(check(t,topic,[done,agent],"freeze-input","--close")[0],0);
  assert.equal(check(t,topic,[done.replace("单行用例通过","取消"),agent],"freeze-input","--close")[0],1);
});

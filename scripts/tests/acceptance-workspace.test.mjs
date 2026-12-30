import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync,existsSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,renameSync,rmSync,symlinkSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname,join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as core from '../../packages/core/dist/index.js';
import { rowTemplate } from './fixtures/row-template.mjs';
import { upgradeTemplate,verifyTemplate } from '../acceptance/workspace-template.mjs';
import { wireTemplate } from '../acceptance/wire-online.mjs';

const read=path=>readFileSync(path,'utf8');
const find=(root,end)=>join(root,readdirSync(root,{recursive:true}).find(path=>path.endsWith(end)));
const yaml=key=>Buffer.from(key).toString('hex')+'.62617365.yaml';
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'apicc 行断言-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const source=join(root,'previous'),target=join(root,'workspace-template');
  for(const [name,text] of rowTemplate(true)){
    const path=join(source,name);
    mkdirSync(dirname(path),{recursive:true});
    writeFileSync(path,text.replaceAll('\n','\r\n'));
  }
  return {root,source,target};
}

test('RC2-15 preserves the unbound control, both negative cases, suite identities and unrelated files',t=>{
  const {root,source,target}=fixture(t);
  assert.throws(()=>verifyTemplate(source));
  const result=upgradeTemplate(source,target);
  assert.equal(result.caseId,'row-current');
  assert.equal(result.datasetId,'82000000-0000-4000-8000-000000000041');
  assert.deepEqual(result.rows,['alpha','beta']);
  assert.ok(!existsSync(join(source,'apitern.workspace.yaml')));
  assert.ok(!existsSync(join(target,'apicc.workspace.yaml')));
  const previous=rowTemplate(true);
  for(const [name,text] of previous){
    const original=read(join(source,name));
    assert.equal(original,text.replaceAll('\n','\r\n'));
    if(name==='apicc.workspace.yaml')assert.equal(read(join(target,'apitern.workspace.yaml')),original);
    else if(!name.endsWith('index.yaml')&&!name.endsWith(yaml('row-ok')))assert.equal(read(join(target,name)),original);
  }
  const control=read(find(target,yaml('row-ok')));
  assert.match(control,/单行对照/);assert.doesNotMatch(control,/dataDriver|按当前数据行断言/);
  assert.match(read(find(target,yaml('row-current'))),/name: 按当前数据行断言\n[\s\S]*kind: dataset\n  datasetId: 82000000-0000-4000-8000-000000000041\n/);
  assert.match(read(find(target,'index.yaml')),/- id: row-current\n    scope: base/);
  const copy=join(root,'again');
  assert.deepEqual(upgradeTemplate(target,copy),result);
  for(const name of rowTemplate().keys())assert.equal(read(join(copy,name)),read(join(target,name)));
  assert.throws(()=>upgradeTemplate(source,target),/EEXIST/);
  assert.throws(()=>upgradeTemplate(source,join(source,'nested')),/之外/);
  assert.ok(!existsSync(join(source,'nested')));
});

test('RC2-15 only accepts the new root in the kit and upgrades old roots independently of the case revision',t=>{
  const {root,source,target}=fixture(t);
  renameSync(join(source,'apicc.workspace.yaml'),join(source,'apitern.workspace.yaml'));
  const expected=upgradeTemplate(source,target);
  const old=join(target,'apicc.workspace.yaml'), current=join(target,'apitern.workspace.yaml');
  renameSync(current,old);
  assert.throws(()=>verifyTemplate(target),/RC2-15/);
  const migrated=join(root,'migrated');
  assert.deepEqual(upgradeTemplate(target,migrated),expected);
  assert.equal(read(join(migrated,'apitern.workspace.yaml')),read(old));
  assert.ok(!existsSync(join(migrated,'apicc.workspace.yaml')));
  assert.ok(!existsSync(current));
  copyFileSync(old,current);
  const blocked=join(root,'blocked');
  assert.throws(()=>verifyTemplate(target),/RC2-15/);
  assert.throws(()=>upgradeTemplate(target,blocked),/RC2-15/);
  assert.ok(!existsSync(blocked));
  assert.equal(read(current),read(old));
});

test('RC2-15 rejects a partial upgrade and a linked source before creating a destination',t=>{
  const {root,source,target}=fixture(t);
  const path=find(source,yaml('row-ok')), original=read(path);
  writeFileSync(path,original+'dataDriver:\n  kind: dataset\n  datasetId: other\n');
  assert.throws(()=>upgradeTemplate(source,target),/RC2-15/);
  assert.ok(!existsSync(target));
  writeFileSync(path,original);
  const outside=join(root,'unrelated');
  mkdirSync(outside);symlinkSync(outside,join(source,'linked'),process.platform==='win32'?'junction':'dir');
  assert.throws(()=>upgradeTemplate(source,target),/链接/);
  assert.ok(!existsSync(target));
});

test('RC2-15 verifies the actual delivered template read-only and refuses drift before a local session copy',async t=>{
  const {root,source,target}=fixture(t);
  upgradeTemplate(source,target);
  const manual="import {createRequire} from 'node:module';import {join} from 'node:path';const kit=import.meta.dirname;"+
    "export function prepareWorkspace(session, origin, includeAgent = false) { session.copies++; }";
  assert.throws(()=>wireTemplate('other'),/受审模板/);
  const generated=join(root,'manual-check.mjs');
  writeFileSync(generated,wireTemplate(manual));
  copyFileSync(new URL('../acceptance/workspace-template.mjs',import.meta.url),join(root,'workspace-template.mjs'));
  const {prepareWorkspace}=await import(pathToFileURL(generated));
  const session={copies:0};
  prepareWorkspace(session);assert.equal(session.copies,1);
  for(const [end,from,to] of [
    [yaml('row-current'),'0041\n','0042\n'],[yaml('row-current'),'{{item}}','alpha'],
    [yaml('first-fail'),'expected: beta','expected: alpha'],[yaml('last-fail'),'expected: alpha','expected: beta'],
    ['000000000041.yaml','item: alpha\n  - item: beta','item: beta\n  - item: alpha'],
    ['000000000042.yaml','caseId: row-ok','caseId: row-current'],['000000000043.yaml','caseId: row-bad','caseId: row-ok'],
    ['index.yaml','row-current','row-ok'],['project.yaml','item: alpha','item: beta'],
    ['project.yaml','datasetOrder:','deleted:'],['collection.yaml','apiOrder:','deleted:'],
  ]){
    const path=find(target,end), original=read(path), changed=original.replaceAll('\r\n','\n').replace(from,to);
    assert.notEqual(changed,original.replaceAll('\r\n','\n'));
    writeFileSync(path,changed);
    assert.throws(()=>verifyTemplate(target),/RC2-15/);
    assert.throws(()=>prepareWorkspace(session),/RC2-15/);
    assert.equal(session.copies,1);
    assert.equal(read(path),changed);
    writeFileSync(path,original);
  }
});

test('RC2-15 Core loads the new template and resolves two ordered rows without a second driver in either suite',async t=>{
  const {source,target}=fixture(t);
  upgradeTemplate(source,target);
  const loaded=await core.fileStorage.load(target);
  assert.deepEqual(loaded.problems,[]);
  assert.equal(loaded.readOnly,false);
  const project=loaded.workspace.groups[0].projects[0];
  const registry=core.createDefaultRegistry(), received=[];
  registry.registerProtocol({name:'http',canHandle:()=>true,async execute(request){
    const path=new URL(request.url).pathname;
    received.push(request.method+' '+path);
    return {status:200,headers:{'content-type':'application/json'},bodyText:JSON.stringify({item:path.split('/').at(-1)}),timeMs:1};
  }});
  const credentialBindings=await core.prepareCredentialBindings({},[],{});
  const snapshot=core.createProjectSnapshot(project), collection=snapshot.project.collections[0],asset=collection.apis[0];
  const runner=new core.CollectionRunner({registry,bus:core.createEventBus(),failFast:false,timeouts:{connectTimeoutMs:100,totalTimeoutMs:1000}});
  for(const [key,passes] of [['row-current',[true,true]],['first-fail',[false,true]],['last-fail',[true,false]],['row-ok',[true]]]){
    const testCase=asset.cases.find(c=>c.id===key);
    const selections=core.testDataSelectionsForRequests(snapshot,[{asset,testCase}]);
    const preparedTestData=await core.prepareTestData(snapshot,selections,{workspaceRoot:target});
    const report=await runner.run({snapshot,credentialBindings,preparedTestData},collection.id,
      {caseSelection:{apiId:asset.contract.id,folderIds:[],caseId:key,scope:'base'}});
    assert.deepEqual(received.splice(0),['GET /items/alpha','GET /items/beta'].slice(0,passes.length));
    assert.deepEqual(report.cases.map(c=>c.passed),passes);
    assert.deepEqual(report.cases.map(c=>c.assertions.map(a=>a.pass)),passes.map(ok=>[true,ok]));
    assert.equal(report.failed,passes.includes(false)?1:0);
  }
  for(const [index,suite] of snapshot.project.suites.entries()){
    const plan=core.resolveSuitePlan(snapshot,suite.id);
    const preparedTestData=await core.prepareTestData(snapshot,plan.selections,{workspaceRoot:target});
    const report=await new core.SuiteRunner({registry}).run({snapshot,credentialBindings,preparedTestData},plan);
    assert.equal(report.verdict,index?'failed':'passed');
    assert.deepEqual(report.cases.map(row=>row.suiteRow),[0,1]);
    assert.deepEqual(received.splice(0),['GET /items/alpha','GET /items/beta']);
  }
  // The CSV rehearsal replaces the outer dataset on a disposable copy. It
  // still selects the original row-ok case and must not inherit an inner dataset.
  const csv=structuredClone(project);
  delete csv.suites[0].datasetId;
  const control=csv.collections[0].apis[0].cases.find(c=>c.id==='row-ok');
  assert.equal(control.dataDriver,undefined);
  control.dataDriver={sourcePath:'rows.csv',format:'csv'};
  writeFileSync(join(dirname(target),'rows.csv'),'item\nalpha\nbeta\n');
  const replacement=core.createProjectSnapshot(csv);
  const plan=core.resolveSuitePlan(replacement,csv.suites[0].id);
  const data=await core.prepareTestData(replacement,plan.selections,{workspaceRoot:dirname(target)});
  const report=await new core.SuiteRunner({registry}).run({snapshot:replacement,credentialBindings,preparedTestData:data},plan);
  assert.equal(report.verdict,'passed');
  assert.deepEqual(received,['GET /items/alpha','GET /items/beta']);
  verifyTemplate(target);
});

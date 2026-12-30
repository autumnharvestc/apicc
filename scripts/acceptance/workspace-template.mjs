import { constants,copyFileSync,lstatSync,mkdirSync,readdirSync,readFileSync,realpathSync,writeFileSync } from 'node:fs';
import { basename,dirname,isAbsolute,join,relative,resolve,sep } from 'node:path';

// The verifier also runs outside the kit. Compare the reviewed fixture texts before
// loading any code or YAML implementation from an as-yet unverified distribution.
const id=n=>'82000000-0000-4000-8000-'+String(n).padStart(12,'0');
const project='groups/'+id(2)+'/projects/'+id(3);
const collection=project+'/collections/'+id(5);
const api=collection+'/apis/'+id(34);
const cases=api+'/cases';
const file=key=>cases+'/'+Buffer.from(key).toString('hex')+'.62617365.yaml';
const current='row-current', control='row-ok';
const datasetId=id(41);
const positive='按当前数据行断言';
const driver='dataDriver:\n  kind: dataset\n  datasetId: '+datasetId+'\n';
const workspaceFile='apitern.workspace.yaml', oldWorkspaceFile='apicc.workspace.yaml';
export const rowIndexFiles=Object.freeze([
  workspaceFile,'groups/'+id(2)+'/group.yaml',project+'/project.yaml',collection+'/collection.yaml',
]);

function caseText(key,name,expected,bound) {
  return 'id: '+key+'\nname: '+name+'\nscope: base\nparameters: {}\n'+(bound?driver:'')+
    'preOperations: []\npostOperations: []\nassertions:\n'+
    '  - target: status\n    match: first\n    id: status\n    op: eq\n    expected: "200"\n'+
    '  - target: bodyJson\n    match: first\n    path: $.item\n    id: item\n    op: eq\n    expected: '+expected+
    '\ntags: []\nextractors: []\n';
}
function suiteText(n,name,key) {
  return 'formatVersion: 1\nid: '+id(n)+'\nname: '+name+'\ntags: []\nselection:\n  kind: explicit\n  entries:\n'+
    '    - id: '+id(n+2)+'\n      kind: case\n      collectionId: '+id(5)+'\n      folderIds: []\n'+
    '      apiId: '+id(34)+'\n      caseId: '+key+'\ndatasetId: '+datasetId+'\n'+
    'failFast: false\nreporters:\n  - html\n  - json\n  - junit\n';
}
export function rowDocuments(legacy=false){
  const entries=[control,'row-bad','first-fail','last-fail'];
  if(!legacy)entries.unshift(current);
  const docs=new Map([
    [api+'/api.yaml','formatVersion: 1\nid: '+id(34)+'\nmetadata:\n  name: 数据驱动查询\n  description: 数据驱动查询用于发布验收\n'+
      '  tags:\n    - 发布验收\n  version: 1.0.0\n  status: draft\nrequest:\n  protocol: http\n  method: GET\n'+
      '  baseUrl: "{{fixtureOrigin}}"\n  path: /items/{{item}}\n  pathParams: []\n  query: []\n  headers: []\n'+
      '  cookies: []\n  auth:\n    kind: none\n  body:\n    kind: none\nresponses: []\n'],
    [project+'/datasets/'+datasetId+'.yaml','formatVersion: 1\nid: '+datasetId+'\nname: 两个数据行\ncolumns:\n  - item\nrows:\n  - item: alpha\n  - item: beta\n'],
    [project+'/suites/'+id(42)+'.yaml',suiteText(42,'回归通过 · 两个数据行',control)],
    [project+'/suites/'+id(43)+'.yaml',suiteText(43,'证据与重跑 · 预期失败','row-bad')],
    [cases+'/index.yaml','formatVersion: 1\ncases:\n'+entries.map(key=>'  - id: '+key+'\n    scope: base\n').join('')],
    [file(control),caseText(control,legacy?positive:'单行对照 · 未绑定数据集','"{{item}}"',false)],
    [file('row-bad'),caseText('row-bad','故意失败的字段断言','not-present',false)],
    [file('first-fail'),caseText('first-fail','首行失败，次行通过','beta',true)],
    [file('last-fail'),caseText('last-fail','首行通过，次行失败','alpha',true)],
  ]);
  if(!legacy)docs.set(file(current),caseText(current,positive,'"{{item}}"',true));
  return docs;
}

function regular(root,name) {
  let path=root;
  for(const part of name.split('/')){
    const parent=lstatSync(path);
    if(!parent.isDirectory()||parent.isSymbolicLink())throw new Error('模板目录不得包含链接或联接。');
    path=join(path,part);
  }
  if(!lstatSync(path).isFile())throw new Error('模板必须使用普通文件。');
  return readFileSync(path,'utf8').replaceAll('\r\n','\n');
}

// Check the ordered references in the reviewed, block-style index files. Merely
// finding the named YAML files on disk does not mean they are reachable.
function order(text,field,required){
  const lines=text.split('\n'), start=lines.indexOf(field+':');
  if(start<0||lines.lastIndexOf(field+':')!==start)throw new Error('RC2-15 模板索引异常。'+field);
  const values=[];
  for(let i=start+1;i<lines.length&&lines[i].startsWith('  - ');i++)values.push(lines[i].slice(4));
  if(required.some(n=>values.filter(value=>value===id(n)).length!==1))
    throw new Error('RC2-15 模板索引缺少唯一的目标引用。'+field);
}
function inspect(root,legacy,{allowOldRoot=false}={}) {
  const source=rowDocuments(legacy);
  for(const [name,text] of source){
    if(regular(root,name)!==text)throw new Error('RC2-15 验收样本与受审定义不一致。'+name);
  }
  for(const name of readdirSync(join(root,cases))){
    if(!source.has(cases+'/'+name))throw new Error('RC2-15 用例目录包含未核准条目。');
  }
  // Only the upgrade input may use the old root, independently of the case revision.
  const markers=readdirSync(root).filter(name=>[workspaceFile,oldWorkspaceFile].includes(name.toLowerCase()));
  if(markers.length!==1||(markers[0]!==workspaceFile&&!(allowOldRoot&&markers[0]===oldWorkspaceFile)))
    throw new Error('RC2-15 模板必须有唯一的工作区根配置，交付模板须使用 '+workspaceFile+'。');
  const [workspace,group,settings,module]=rowIndexFiles.map(name=>regular(root,name===workspaceFile?markers[0]:name));
  order(workspace,'groupOrder',[2]);
  order(group,'projectOrder',[3]);
  order(settings,'collectionOrder',[5]);
  order(settings,'datasetOrder',[41]);
  order(settings,'suiteOrder',[42,43]);
  order(module,'apiOrder',[34]);
  if(!workspace.startsWith('formatVersion: 1\nid: '+id(1)+'\n')||!group.startsWith('id: '+id(2)+'\n')
    ||!module.startsWith('id: '+id(5)+'\nname: 订单接口\nvariables: {}\n'))throw new Error('RC2-15 项目归属或模块变量不匹配。');
  if(!settings.startsWith('id: '+id(3)+'\nname: 发布验收项目\nvariables:\n  fixtureOrigin: http://127.0.0.1:18467\n  item: alpha\n  fixtureWsOrigin: ws://127.0.0.1:18467\nglobals:\n')
    || (settings.match(/^variables:/gm)??[]).length!==1)throw new Error('RC2-15 单行对照必须使用受审项目的 item 默认值 alpha。');
  return source;
}

export function verifyTemplate(root){
  inspect(resolve(root),false);
  return {apiId:id(34),caseId:current,datasetId,rows:['alpha','beta'],control};
}

// Work on a separate new tree. No edits to the source, and no merging into
// pre-existing destinations, including aliases through an ancestor junction.
export function upgradeTemplate(source,target){
  if(!lstatSync(source).isDirectory())throw new Error('请选择独立的原始工作区模板目录。');
  const root=realpathSync(source), out=join(realpathSync(dirname(resolve(target))),basename(resolve(target)));
  const rel=relative(root,out);
  if(!rel||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep)))throw new Error('新模板必须位于原模板目录之外。');
  const files=[];
  function visit(dir,base=''){
    for(const item of readdirSync(dir,{withFileTypes:true})){
      const name=base+item.name;
      if(item.isSymbolicLink()||item.name.startsWith('.')||item.name.startsWith('_'))
        throw new Error('仅可复制干净的合成工作区模板，不得带链接、缓存或会话。');
      if(item.isDirectory())visit(join(dir,item.name),name+'/');
      else if(item.isFile()&&/\.(yaml|md)$/.test(name))files.push(name);
      else throw new Error('合成模板中含未审核的文件类型。');
    }
  }
  visit(root);
  const legacy=!files.includes(file(current));
  const before=inspect(root,legacy,{allowOldRoot:true}), after=rowDocuments();
  mkdirSync(out);
  for(const name of files){
    const path=join(out,name===oldWorkspaceFile?workspaceFile:name);
    mkdirSync(dirname(path),{recursive:true});
    if(legacy && before.get(name)!==after.get(name))writeFileSync(path,after.get(name),{flag:'wx'});
    else copyFileSync(join(root,name),path,constants.COPYFILE_EXCL);
  }
  if(legacy)writeFileSync(join(out,file(current)),after.get(file(current)),{flag:'wx'});
  return verifyTemplate(out);
}

if(import.meta.main){
  try{
    const [mode,source,target,...extra]=process.argv.slice(2);
    if(mode==='--upgrade'&&source&&target&&!extra.length)upgradeTemplate(source,target);
    else if(mode==='--verify'&&source&&!target)verifyTemplate(source);
    else throw new Error('用法为 workspace-template.mjs --upgrade <源模板> <新模板> 或 --verify <模板>。新模板的父目录须已存在。');
    console.log('RC2-15 模板核对完成，按当前数据行断言已绑定两个数据行，顺序为 alpha、beta。运行与历史另验。');
  }catch(error){console.error(error.message);process.exitCode=1;}
}

import {readFileSync,existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join,posix} from 'node:path';
import {owner,graph} from './graph.mjs';

const require=createRequire(new URL('../../../packages/core/package.json',import.meta.url));
const javaPackage=source=>source.match(/\bpackage\s+([\w.]+)\s*;/)?.[1];
const bareJava=source=>source.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,' ');

function javaEdge(from,source,text) {
  const name=posix.basename(from,'.java');
  const pkg=javaPackage(bareJava(source));
  if(!pkg||!/^[A-Za-z_]\w*$/.test(name))return 'uncertain';
  if(/@(Spring|Bean|Autowired|Configuration|Component|Entity|MockBean|Import)|\bApplicationContext\b/.test(text))
    return 'framework';
  if(/forName\s*\(|getDeclared|loadClass\s*\(|\breflect\b|ServiceLoader|ClassLoader/.test(text))return 'reflective';
  const body=bareJava(text);
  if(!new RegExp('\\b'+name+'\\b').test(body))return text.includes('"'+name+'"')?'reflective':'comment';
  if(body.includes(pkg+'.'+name)||pkg===javaPackage(body))return 'runtime';
  if(/\bimport\s+[\w.]+\.\*\s*;/.test(body))return 'wildcard';
  if(new RegExp('\\bimport\\s+[\\w.]+\\.'+name+'\\s*;').test(body))return 'homonym';
  return 'uncertain';
}

function tsRefs(file,source) {
  const ts=require('typescript');
  const refs=new Map();
  if(!/\.[cm]?tsx?$/.test(file)||/import\.meta\.(glob|env)|\brequire\s*\(/.test(source))return refs;
  const tree=ts.createSourceFile(file,source,ts.ScriptTarget.Latest);
  const decorated=node=>ts.isDecorator(node)||ts.forEachChild(node,decorated);
  if(tree.parseDiagnostics.length||source.includes('@')&&decorated(tree))return refs;
  const dynamic=/\bimport\s*\(/.test(source);
  const facts=[];
  for(const node of tree.statements) {
    if(!(ts.isImportDeclaration(node)||ts.isExportDeclaration(node)))continue;
    const spec=node.moduleSpecifier;
    if(!spec||!ts.isStringLiteral(spec))continue;
    const importing=ts.isImportDeclaration(node);
    const clause=importing?node.importClause:node.exportClause;
    const fields=importing?clause?.namedBindings:clause;
    const names=fields?.elements?.map(x=>(x.propertyName??x.name).text)??[];
    let kind;
    if(dynamic)kind='dynamic';
    else if(!spec.text.startsWith('.'))kind='package';
    else if(!clause)kind=importing?'side-effect':'star';
    else if((importing?clause.isTypeOnly:node.isTypeOnly))kind='type-only';
    else if(!importing)kind='named-export';
    else kind='runtime';
    facts.push({specifier:spec.text,kind,names});
  }
  for(const fact of facts){
    if(fact.kind==='package')continue;
    const target=posix.join(posix.dirname(file),fact.specifier).replace(/\.[cm]?[jt]sx?$/,'');
    const prior=refs.get(target);
    if(!prior||prior.kind==='type-only'||fact.kind==='star')refs.set(target,fact);
  }
  if(dynamic)refs.fallback='dynamic';
  else if(facts.some(f=>f.kind==='package'))refs.fallback='package';
  return refs;
}

// Diagnostic only. Every reason is preserved in report.tests. The path index
// points into that exact array and never participates in proof or dispatch.
export function compareImpact(root,files,tests,checks) {
  const retained=Object.keys(tests).sort(), known=new Set(files), review=[],byTest={};
  const text=new Map(),refs=new Map(),checked=new Set(),configs=new Map(),edges=new Map();
  for(const step of checks)if(step.tool==='pnpm'&&step.args[0]==='-C'&&step.args[2]==='typecheck')
    checked.add(step.args[1]);
  const read=file=>{
    if(!text.has(file))text.set(file,readFileSync(join(root,file),'utf8'));
    return text.get(file);
  };
  function edge(from,to) {
    const key=from+'\0'+to;
    if(edges.has(key))return edges.get(key);
    let fact={kind:'uncertain'};
    if(known.has(from)&&known.has(to)){
      if(from.endsWith('.java')&&to.endsWith('.java'))fact={kind:javaEdge(from,read(from),read(to))};
      else if(owner(from)!==owner(to))fact={kind:'cross-package'};
      else {
        if(!refs.has(to))refs.set(to,tsRefs(to,read(to)));
        const index=refs.get(to);
        const spec=from.replace(/\.[cm]?[jt]sx?$/,'');
        fact=index.get(spec)??{kind:index.fallback??'uncertain'};
      }
    }
    edges.set(key,fact);
    return fact;
  }
  function safeConfig(pkg) {
    if(configs.has(pkg))return configs.get(pkg);
    const file=pkg+'/tsconfig.json';
    const ok=known.has(file)&&existsSync(join(root,file))&&
      !/emitDecoratorMetadata|experimentalDecorators|"plugins"|"extends"|"exclude"|verbatimModuleSyntax/.test(read(file))&&
      /"include"\s*:\s*\[[^\]]*"tests"/.test(read(file));
    configs.set(pkg,ok);
    return ok;
  }
  let trace;
  for(const file of retained) {
    const row=byTest[file]={paths:[],protected:[]};
    tests[file].forEach((reason,index)=>{
      if(!reason.startsWith('依赖 ')){row.protected.push(index);return;}
      const chain=reason.slice(3).split(' → ');
      const path=chain.slice(1).map((f,i)=>edge(chain[i],f));
      const typeAt=path.findIndex(e=>e.kind==='type-only');
      const detail={index,kind:path[0]?.kind??'uncertain'};
      if(typeAt>=0)detail.typeAt=typeAt;
      if(path.length===1&&path[0].names?.length)detail.symbols=path[0].names;
      row.paths.push(detail);
    });
    // No inferred reduction for transitive, mixed or alternative reasons.
    // A review candidate is still executed, even if the compiler is present.
    if(!row.protected.length&&row.paths.length&&checked.has(owner(file))&&safeConfig(owner(file))&&
       row.paths.every(p=>p.kind==='type-only'&&tests[file][p.index].split(' → ').length===2)){
      trace??=graph(root,files,retained.flatMap(f=>tests[f].filter(r=>r.startsWith('依赖 ')).map(r=>r.slice(3).split(' → ')[0])));
      for(const p of row.paths){
        const from=tests[file][p.index].slice(3).split(' → ')[0];
        // The original breadth-first trace only reports the shortest path.
        const other=trace(from,file).get(file);
        if(other){row.alternate=other;break;}
      }
      if(!row.alternate)review.push(file);
    }
  }
  return {mode:'shadow',retained,review,byTest,excluded:[]};
}

export function safeCompare(root,files,tests,checks) {
  const fallback={mode:'off',retained:Object.keys(tests).sort(),review:[],excluded:[]};
  if(process.env.APICC_AFFECTED_SHADOW==='off')return fallback;
  try {return compareImpact(root,files,tests,checks);}
  catch{return {...fallback,reason:'无法完整分析依赖，保留全部检查'};}
}

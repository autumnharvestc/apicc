import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, posix } from 'node:path';

const require = createRequire(new URL('../../../packages/core/package.json', import.meta.url));
const code = /\.(?:[cm]?[jt]sx?|vue)$/;
export const owner = path => /^(?:apps|packages)\//.test(path) ? path.split('/').slice(0, 2).join('/') : path.split('/')[0];

function imports(file, text) {
  const ts = require('typescript');
  if (file.endsWith('.vue')) text = [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]).join('\n');
  return ts.preProcessFile(text, true, true).importedFiles.map(item => item.fileName);
}

function packageEntries(root, files) {
  const entries = new Map();
  const targets=value=>typeof value==='string'?[value]:value&&typeof value==='object'?
    Object.values(value).flatMap(targets):[];
  for (const file of files.filter(f => /^(?:apps|packages)\/[^/]+\/package\.json$/.test(f))) {
    const manifest = JSON.parse(readFileSync(join(root, file), 'utf8'));
    const published=manifest.exports??{};
    const byName=Object.keys(published).some(name=>name.startsWith('.'))?published:{'.':published};
    for (const [key, value] of Object.entries(byName)) {
      // Union of all applicable targets. A type declaration, browser build
      // and Node entry can originate in different source modules.
      const paths=targets(value).filter(n=>n.startsWith('./dist/')||n.startsWith('./src/')).flatMap(n=>{
        const path=posix.join(owner(file),n.replace('./dist/','src/'));
        return [path,path.replace(/(?:\.d)?\.(m|c)?(?:js|ts)$/,'.$1ts'),path.replace(/\.js$/,'.tsx')];
      });
      const name=manifest.name+key.slice(1);
      if(paths.length)entries.set(name,new Set([...(entries.get(name)??[]),...paths]));
    }
  }
  return entries;
}

function resolve(file, specifier, known) {
  const raw = specifier.split('?')[0];
  if (!raw.startsWith('.')) return;
  const path = posix.join(posix.dirname(file), raw);
  const base = path.replace(/\.[cm]?js$/, '');
  return [path, ...['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.vue', '/index.ts', '/index.js']
    .map(suffix => base + suffix)].find(f => known.has(f));
}

// Inspect the test and its fixture modules. Freeze the classification for replay.
export function processMembers(root,files,selected) {
  const known=new Set(files),cache=new Map();
  const inspect=f=>{
    if(cache.has(f))return cache.get(f);
    let result;
    try {
      const source=readFileSync(join(root,f),'utf8');
      const refs=imports(f,source);
      const sensitive=refs.some(x=>/^(?:node:)?(?:https?|http2|tls|net|dgram|cluster|sqlite|child_process|worker_threads)$/.test(x))||
        /\b(?:spawn|spawnSync|execFile|createServer|listen|fork|connectToBrowser)\s*\(|\bimport\s*\(\s*[^'"\s]/.test(source);
      result={sensitive,helpers:refs.map(x=>resolve(f,x,known)).filter(x=>x?.includes('/tests/')&&code.test(x))};
    } catch {result={sensitive:true,helpers:[]};}
    cache.set(f,result);
    return result;
  };
  return selected.filter(file=>{
    if(!file.endsWith('.test.ts'))return false;
    const seen=new Set([file]);
    for(const f of seen){
      const {sensitive,helpers}=inspect(f);
      if(sensitive)return true;
      for(const helper of helpers)seen.add(helper);
    }
    return false;
  });
}

// Only traverse importers, not siblings. Retain deleted names for unresolved imports.
export function graph(root, files, changes) {
  const known = new Set([...files, ...changes]);
  const scopes = new Set(changes.map(owner));
  // Relative imports also cross workspace boundaries (shared test fixtures in particular).
  const crossPackage = changes.some(f => /^(packages|apps)\//.test(f) && !f.endsWith('.test.ts'));
  const entries = crossPackage ? packageEntries(root, files) : new Map();
  const reverse = new Map();
  const edge = (dependency, file) => {
    if (!reverse.has(dependency)) reverse.set(dependency, new Set());
    reverse.get(dependency).add(file);
  };
  const java = new Map();
  for (const file of known) {
    if (file.endsWith('.java') && file.startsWith('server/src/')) {
      const name = posix.basename(file, '.java');
      if (!java.has(name)) java.set(name, []);
      java.get(name).push(file);
    }
  }
  for (const file of files) {
    if (!scopes.has(owner(file)) && !(crossPackage && /^(packages|apps)\//.test(file))) continue;
    if (file.endsWith('.java') && file.startsWith('server/src/')) {
      const words = new Set(readFileSync(join(root, file), 'utf8').match(/\b[A-Z]\w+\b/g));
      for (const word of words) for (const dependency of java.get(word) ?? []) edge(dependency, file);
    } else if (code.test(file) && /^(apps|packages|scripts)\//.test(file)) {
      for (const specifier of imports(file, readFileSync(join(root, file), 'utf8'))) {
        for (const entry of entries.get(specifier) ?? []) if (known.has(entry)) edge(entry, file);
        const dependency = resolve(file, specifier, known);
        if (dependency) edge(dependency, file);
      }
    }
  }
  return (source,omitDirect) => {
    const paths = new Map([[source, [source]]]);
    for (const [path, chain] of paths) {
      for (const next of reverse.get(path) ?? []) {
        if(path===source&&next===omitDirect)continue;
        if (!paths.has(next)) paths.set(next, [...chain, next]);
      }
    }
    return paths;
  };
}

// Build and packaging checks for the reviewed, consolidated NOTICE. No network.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

function digest(text) {
  return createHash('sha256').update(text).digest('hex').slice(0,16);
}

function normalize(text) {
  return text.replaceAll('\r','').trim().split('\n').map(line=>line.trimEnd()).join('\n');
}

export function parseNotices(source) {
  const [preamble,...parts] = source.replaceAll('\r\n','\n').split(/^====== ([a-f0-9]{16}) ======\n/m);
  const texts = new Map();
  for (let i=0;i<parts.length;i+=2) {
    const key=parts[i], text=parts[i+1].trimEnd();
    if (texts.has(key) || digest(text)!==key) throw Error('Corrupt license text '+key);
    texts.set(key,text);
  }
  const packages = new Map();
  for (const line of preamble.split('\n')) {
    if (!/^(npm|maven) \| /.test(line)) continue;
    const [kind,name,license,roles,ref,...extra]=line.split(' | ');
    if (!name || !license || !roles || !ref || extra.length || packages.has(name)) {
      throw Error('Invalid or duplicate notice: '+line);
    }
    const pathPrefix=kind==='npm'?'package/':'jar/';
    if (!texts.has(ref) && !ref.startsWith(pathPrefix)) throw Error('Missing license text for '+name);
    packages.set(name,{name,license,roles:roles.split(','),ref});
  }
  if (!packages.size) throw Error('No third-party inventory');
  return {packages,texts};
}

// A conditional browser import may survive tree shaking in one build only.
// The "+" entry carries its full attribution for that target in either build.
function appliesTo(row,role) {
  return row.roles.includes(role) ||
    (['UI','PRE','ADMIN','SHARE'].includes(role) && row.roles.includes(role+'+'));
}

export function verifyPackage(catalog,role,pkg,readLicense) {
  const id=pkg.name+'@'+pkg.version;
  const row=catalog.packages.get(id);
  if (!row || !appliesTo(row,role)) throw Error('Missing '+role+' notice for '+id);
  if (pkg.license!==row.license) throw Error('License mismatch for '+id);
  if (catalog.texts.has(row.ref)) return catalog.texts.get(row.ref);
  for (const location of row.ref.slice('package/'.length).split(',')) {
    const match=/^([\w-][\w.-]*)#([0-9a-f]{16})$/.exec(location);
    if (!match) throw Error('Invalid license path for '+id);
    const content=readLicense(match[1]);
    if (!content) throw Error('Missing '+id+' license file '+match[1]);
    if (digest(normalize(content))!==match[2]) throw Error('License file mismatch for '+id);
  }
}

// A browser receiving only the web assets has no node_modules directory.
// Also keep precautionary attributions for modules folded into vendor builds.
export function bundleNotice(source,role,rendered) {
  const catalog=parseNotices(source);
  for (const {name,version,identifier,text} of rendered) {
    const attribution=verifyPackage(catalog,role,{name,version,license:identifier},()=>false);
    // The SPDX identifier alone does not preserve the author's copyright.
    const original=text && normalize(text);
    if (original && !attribution.includes(original)) throw Error('Attribution mismatch for '+name);
  }
  const ids=new Set();
  const lines=['Third-party software notices'];
  for (const row of catalog.packages.values()) {
    if (!appliesTo(row,role)) continue;
    if (!catalog.texts.has(row.ref)) throw Error('Missing embedded license for '+row.name);
    lines.push(row.name+' | '+row.license+' | '+row.ref);
    ids.add(row.ref);
  }
  if (!ids.size) throw Error('No web notices for '+role);
  for (const id of ids) lines.push('\n'+id+'\n'+catalog.texts.get(id));
  return lines.join('\n');
}

export function bundleLicenses(role) {
  const report='.vite/third-party.json';
  let source;
  return {
    name:'apitern:browser-notices',
    apply:'build',
    config:()=>({build:{license:{fileName:report}}}),
    buildStart(){
      // Docker's web build copies apps/ and packages/, not the repository root.
      source=readFileSync(new URL('../../packages/core/NOTICE',import.meta.url),'utf8').replaceAll('\r\n','\n');
    },
    augmentChunkHash(chunk){ if (chunk.isEntry) return digest(source); },
    generateBundle:{
      order:'post',
      handler(_,bundle) {
        const asset=bundle[report];
        if (!asset || asset.type!=='asset') throw Error('Missing Vite license inventory');
        const rendered=JSON.parse(Buffer.from(asset.source).toString());
        if (!rendered.length) throw Error('Empty Vite license inventory');
        const appendix=bundleNotice(source,role,rendered);
        // The desktop already ships NOTICE beside app.asar. Web clients
        // must also receive the texts without requiring another endpoint.
        delete bundle[report];
        if (role==='UI' || role==='PRE') return;
        if (appendix.includes('*/')) throw Error('License contains a JS comment delimiter');
        const entries=Object.values(bundle).filter(c=>c.type==='chunk' && c.isEntry);
        if (!entries.length) throw Error('Missing browser entry');
        for (const entry of entries) entry.code+='\n/*!\n'+appendix+'\n*/\n';
      }
    }
  };
}

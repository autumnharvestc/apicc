import {test} from 'node:test';
import assert from 'node:assert/strict';
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {checkPortable} from '../release-inventory.mjs';

const notice = readFileSync(new URL('../../NOTICE',import.meta.url),'utf8');

test('distributions carry the missing Ant icon copyright and Java third-party source locations', () => {
  assert(notice.includes('2018-present Ant UED'), 'upstream icon attribution is missing');
  assert(notice.includes('ch.qos.logback:logback-core:'));
  assert(notice.includes('logback-core-1.5.18-sources.jar'));
  assert(notice.includes('com.h2database:h2:'));
  assert(notice.includes('META-INF/FastDoubleParser-NOTICE'));
  assert(notice.includes('com.google.code.gson:gson:2.14.0'));
  assert.doesNotMatch(notice.split('Ecosystem | Component')[0],/\{\w+\}/);
});

test('browser notices include only relevant licenses and fail closed on missing or stale evidence', async () => {
  const {bundleNotice,parseNotices}=await import('../../apps/brand/notices.mjs');
  const icon={name:'@ant-design/icons-vue',version:'7.0.1',identifier:'MIT'};
  const text=bundleNotice(notice,'ADMIN',[icon]);
  assert(text.includes('Ant UED'));
  assert(text.includes('Permission is hereby granted'));
  assert(!text.includes('logback'));
  assert(!bundleNotice(notice,'SHARE',[]).includes('Ant UED'));
  assert.throws(()=>bundleNotice(notice,'SHARE',[icon]),/Missing/);
  assert.throws(()=>bundleNotice(notice,'ADMIN',[{...icon,version:'0.0.0'}]),/Missing/);
  assert.throws(()=>bundleNotice(notice,'ADMIN',[{...icon,identifier:'ISC'}]),/License/);
  assert.throws(()=>bundleNotice(notice.replace('Ant UED','someone'),'ADMIN',[icon]),/Corrupt/);
  const pkg={...icon,name:'ant-design-vue',version:'4.2.6',text:'Copyright (c) 2017-present ant-design-vue'};
  bundleNotice(notice,'ADMIN',[pkg]);
  const rows=parseNotices(notice).packages;
  const misplaced=notice.replace(rows.get('ant-design-vue@4.2.6').ref,rows.get('@ant-design/icons-vue@7.0.1').ref);
  assert.throws(()=>bundleNotice(misplaced,'ADMIN',[pkg]),/Attribution/);
});

test('optional browser modules require the same checked version, target and text when emitted',async()=>{
  const {bundleNotice,parseNotices,verifyPackage}=await import('../../apps/brand/notices.mjs');
  const devtools={name:'@vue/devtools-api',version:'6.5.0',identifier:'MIT',text:'Copyright (c) 2014-present Evan You'};
  const text=bundleNotice(notice,'UI',[devtools]);
  assert(text.includes(devtools.text));
  assert(text.includes('@vue/devtools-api@6.5.0 | MIT'));
  assert.throws(()=>bundleNotice(notice,'SHARE',[devtools]),/Missing/);
  assert.throws(()=>bundleNotice(notice,'UI',[{...devtools,version:'6.6.4'}]),/Missing/);
  assert.throws(()=>bundleNotice(notice,'UI',[{...devtools,identifier:'ISC'}]),/License/);
  assert.throws(()=>bundleNotice(notice,'UI',[{...devtools,text:'Other author'}]),/Attribution/);
  const catalog=parseNotices(notice);
  catalog.packages.get('@vue/devtools-api@6.5.0').roles=['CLI+'];
  assert.throws(()=>verifyPackage(catalog,'CLI',{...devtools,license:'MIT'},()=>false),/Missing/);
});

test('notice-only and plugin-only changes exercise actual renderer bundling',async()=>{
  const {rules}=await import('../lib/affected/rules.mjs');
  for (const path of ['NOTICE','packages/core/NOTICE','apps/brand/notices.mjs']) {
    assert(rules.some(rule=>rule.pattern.test(path) && rule.tests.includes('apps/desktop/tests/renderer/api/bundle-isolation.test.ts')),path);
  }
});

test('portable CLI rejects missing, incorrect or mislabeled third-party terms',t=>{
  const root=mkdtempSync(join(tmpdir(),'apitern-licenses-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const relative='node_modules/commander', folder=join(root,relative);
  mkdirSync(folder,{recursive:true});
  const pkg={name:'@apitern/cli',version:'0.1.1-alpha',license:'MIT',main:'index.js'};
  const lib=new URL('../../packages/cli/node_modules/commander/',import.meta.url);
  const manifest=JSON.parse(readFileSync(new URL('package.json',lib),'utf8'));
  for (const file of ['NOTICE','LICENSE']) copyFileSync(new URL('../../'+file,import.meta.url),join(root,file));
  writeFileSync(join(root,'index.js'),'export {};');
  writeFileSync(join(root,'package.json'),JSON.stringify(pkg));
  writeFileSync(join(folder,'package.json'),JSON.stringify(manifest));
  const entry={path:relative,name:manifest.name,version:manifest.version,license:manifest.license};
  const verify=()=>checkPortable(root,{node:'22.19.0',platform:'win32-x64',version:pkg.version,packages:[{...pkg,path:'.'},entry]},[pkg]);
  assert.throws(verify,/Missing/);
  copyFileSync(new URL('LICENSE',lib),join(folder,'LICENSE'));
  verify();
  entry.license='unrelated';
  assert.throws(verify,/license/i);
  entry.license=manifest.license;
  writeFileSync(join(folder,'LICENSE'),'Unrelated license');
  assert.throws(verify,/license/i);
});

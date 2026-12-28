import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { prepareElectron } from '../../apps/desktop/scripts/prepare-electron.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'desktop 中文 space-'));
  t.after(() => rmSync(root, { recursive:true, force:true }));
  const version = '44.0.1', platform = 'win32', arch = 'x64';
  const calls = [];
  writeFileSync(join(root, 'package.json'),JSON.stringify({ version }));
  function installed() {
    mkdirSync(join(root, 'dist'), { recursive:true });
    writeFileSync(join(root, 'dist', 'version'), 'v'+version);
    writeFileSync(join(root, 'dist', 'electron.exe'), '');
    writeFileSync(join(root, 'path.txt'), 'electron.exe');
  }
  const options = {
    root, platform, arch, env:{},
    run(file,args,settings) {
      calls.push(file);
      if (file === process.execPath) {
        assert.deepEqual(args,[join(root,'install.js')]);
        installed();
        return {status:0};
      }
      assert.equal(file,join(root,'dist','electron.exe'));
      assert.equal(settings.env.ELECTRON_RUN_AS_NODE,'1');
      return {status:0,stdout:JSON.stringify({ version,platform,arch })};
    },
  };
  return { options,calls,installed };
}

test('RA-29 installs the missing Electron runtime once, then verifies the local binary offline without reinstalling', t => {
  const { options, calls } = fixture(t);
  prepareElectron(options);
  assert.equal(calls.length,2);
  prepareElectron({...options,env:{npm_config_offline:'true'}});
  assert.equal(calls.length,3);
  assert.equal(calls.filter(file=>file===process.execPath).length,1);
});

test('RA-29 rejects missing offline cache, skipped installation and success without a runtime', t => {
  const { options,calls }=fixture(t);
  for (const env of [{npm_config_offline:'true'},{ELECTRON_SKIP_BINARY_DOWNLOAD:'1'},{ELECTRON_INSTALL_ARCH:'arm64'}]) {
    assert.throws(()=>prepareElectron({...options,env}),/Electron/);
  }
  assert.deepEqual(calls,[]);
  assert.throws(()=>prepareElectron({...options,run:()=>({status:1})}),/安装/);
  assert.throws(()=>prepareElectron({...options,run:()=>({status:0})}),/缺失/);
});

test('RA-29 rejects a stale or wrong-architecture runtime even when its marker files look current', t => {
  const {options,installed}=fixture(t);
  installed();
  for (const fact of [{arch:'arm64'},{platform:'linux'},{version:'1.0.0'}]) {
    const stdout=JSON.stringify({version:'44.0.1',arch:'x64',platform:'win32',...fact});
    assert.throws(()=>prepareElectron({...options,run:()=>({status:0,stdout})}),/不匹配/);
  }
  assert.throws(()=>prepareElectron({...options,run:()=>({status:1})}),/无法启动/);
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

test('published desktop name is distinct from the CLI and includes only runtime outputs', () => {
  const { parse }=createRequire(new URL('../../apps/desktop/package.json',import.meta.url))('yaml');
  const cfg=parse(read('electron-builder.yml').toString());
  assert.equal(cfg.productName,'ApiTern');
  assert.equal(cfg.appId,'com.autumnharvestc.apicc');
  assert.equal(cfg.win.executableName,'ApiTern-Desktop');
  assert.equal(JSON.parse(read('package.json')).productName,'ApiTern');
  assert.deepEqual(cfg.files.filter(x=>typeof x==='string'&&x.startsWith('dist-electron/')).sort(),
    ['dist-electron/main/**/*.js','dist-electron/preload.cjs','dist-electron/shared/**/*.js']);
});

const desktop = new URL('../../apps/desktop/', import.meta.url);
const {PNG} = createRequire(new URL('package.json',desktop))('pngjs');
const read = path => readFileSync(new URL(path,desktop));

test('Windows executable source supplies transparent, legible icons at each DPI', () => {
  const ico=read('build/icon.ico');
  assert.equal(ico.readUInt32LE(0),65536);
  const sizes=[];
  for(let i=0;i<ico.readUInt16LE(4);i++) {
    const p=6+i*16, n=ico[p]||256;
    const start=ico.readUInt32LE(p+12);
    const {data,width,height}=PNG.sync.read(ico.subarray(start,start+ico.readUInt32LE(p+8)));
    assert.equal(width,n);assert.equal(height,n);sizes.push(n);
    assert(data[3]<16,'opaque corner at '+n);
    let white=0,teal=0;
    for(let k=0;k<data.length;k+=4) {
      if(data[k+3]<220) continue;
      if(Math.min(data[k],data[k+1],data[k+2])>188) white++;
      if(data[k+1]>data[k]+36 && data[k+2]>data[k]+28) teal++;
    }
    assert(teal>n*n*0.55 && white>n*n*0.045,'lost tern or background at '+n);
  }
  assert.deepEqual(sizes,[16,20,24,32,40,48,64,128,256]);
});

test('desktop and small web mark have the selected source and consistent alpha', () => {
  const source=read('../brand/ApiTern.png');
  assert.equal(createHash('sha256').update(source).digest('hex'),'7c081641d32ca95e8dc5491af1f01ce517248f5bcb96584905f1fdc0a366dd49');
  const png=PNG.sync.read(read('build/icon.png'));
  assert.equal(png.width,512);
  assert.equal(png.height,512);
  // Known approved image pixels, independent of the platform's zlib encoder.
  assert.equal(createHash('sha256').update(png.data).digest('hex'),'7dd9ba489977b414d153a575f10693364b51633665e884a1f8e3e866f0c098b8');
  const small=read('../brand/icon-64.png');
  assert.equal(PNG.sync.read(small).width,64);
  assert(read('build/icon.ico').includes(small),'web mark differs from the matching Windows frame');
});

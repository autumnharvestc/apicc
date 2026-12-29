// pnpm -C apps/desktop gen:icon. The PNG artwork is excluded from MIT (see NOTICE).
// Each output is sampled from the approved original, never another thumbnail.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

const here = dirname(fileURLToPath(import.meta.url));
const build = join(here, '../build');
const brand = join(here, '../../brand');
const source = PNG.sync.read(readFileSync(join(brand, 'ApiTern.png')));
if (source.width !== source.height || source.width < 512) {
  throw new Error('Expected a square PNG of at least 512 pixels');
}

// Area filter using exact integer overlap in units of 1/size. Weight RGB by
// alpha so invisible matte colors never bleed into the rounded corners.
function scale(size) {
  const n = source.width, pixels = source.data;
  const result = new PNG({width: size, height: size});
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const l = x*n, t = y*n;
      let r = 0, g = 0, b = 0, a = 0;
      for (let i = Math.floor(t/size); i*size < t+n; i++) {
        const h = Math.min((i+1)*size, t+n) - Math.max(i*size, t);
        for (let j = Math.floor(l/size); j*size < l+n; j++) {
          const w = Math.min((j+1)*size, l+n) - Math.max(j*size, l);
          const k = 4*(i*n+j), weight = h*w*pixels[k+3];
          r += weight*pixels[k];
          g += weight*pixels[k+1];
          b += weight*pixels[k+2];
          a += weight;
        }
      }
      const p = 4*(y*size+x);
      if (a) {
        result.data[p] = Math.round(r/a);
        result.data[p+1] = Math.round(g/a);
        result.data[p+2] = Math.round(b/a);
      }
      result.data[p+3] = Math.round(a/(n*n));
    }
  }
  return PNG.sync.write(result);
}

const sizes = [16,20,24,32,40,48,64,128,256];
const entries = sizes.map(scale);
const header = Buffer.alloc(6 + sizes.length*16);
header.writeUInt16LE(1,2);
header.writeUInt16LE(sizes.length,4);
let offset = header.length;
for (const [i, entry] of entries.entries()) {
  const p = 6 + i*16;
  header[p] = header[p+1] = sizes[i] % 256;
  header.writeUInt16LE(1,p+4);
  header.writeUInt16LE(32,p+6);
  header.writeUInt32LE(entry.length,p+8);
  header.writeUInt32LE(offset,p+12);
  offset += entry.length;
}

mkdirSync(build,{recursive:true});
const outputs = [
  [join(build,'icon.png'), scale(512)],
  [join(build,'icon.ico'), Buffer.concat([header,...entries])],
  [join(brand,'icon-64.png'), entries[sizes.indexOf(64)]],
];
for (const [file, bytes] of outputs) {
  if (process.argv.includes('--check')) {
    if (!readFileSync(file).equals(bytes)) throw new Error('Stale icon: ' + file);
  } else {
    writeFileSync(file,bytes);
  }
}

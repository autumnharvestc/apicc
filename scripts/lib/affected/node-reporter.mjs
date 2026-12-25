import {relative} from 'node:path';

// Node reports the module itself as a pass when no test was registered.
// Only real, per-entry test summaries can prove a selected file ran.
export default async function* summary(source) {
  for await (const {type,data} of source) {
    if (type==='test:summary' && data.file) {
      yield JSON.stringify({file:relative(process.cwd(),data.file).replaceAll('\\','/'),...data.counts})+'\n';
    }
  }
}

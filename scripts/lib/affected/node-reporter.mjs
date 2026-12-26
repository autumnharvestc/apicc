import {relative} from 'node:path';
import {caseId} from './cases.mjs';

// Node reports the module itself as a pass when no test was registered.
// Only real, per-entry test summaries can prove a selected file ran.
export default async function* summary(source) {
  const runs=new Map();
  for await (const {type,data} of source) {
    if(!data.file)continue;
    if(type==='test:start'||type==='test:pass'||type==='test:fail'){
      if(!runs.has(data.file))runs.set(data.file,{names:[],passedCases:[],failedCases:[]});
      const row=runs.get(data.file);
      row.names.length=data.nesting??0;
      row.names.push(data.name);
      if(type!=='test:start'&&!data.skip&&!data.todo&&data.details?.type!=='suite'){
        const key=type==='test:fail'?'failedCases':'passedCases';
        row[key].push(caseId(JSON.stringify(row.names)));
      }
    }
    if (type==='test:summary' && data.file) {
      const {passedCases=[],failedCases=[]}=runs.get(data.file)??{};
      yield JSON.stringify({file:relative(process.cwd(),data.file).replaceAll('\\','/'),...data.counts,passedCases,failedCases})+'\n';
      runs.delete(data.file);
    }
  }
}

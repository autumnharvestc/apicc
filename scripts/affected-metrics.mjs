import {parseArgs} from 'node:util';
import {join} from 'node:path';
import {detail,enabled} from './lib/affected/metrics-store.mjs';

// Explicit, offline, read-only review. Never walk local/ or look up a session.
if(enabled()) {
  try {
    const {values:{detail:requested,input,run}}=parseArgs({options:{
      detail:{type:'boolean'},input:{type:'string'},run:{type:'string',multiple:true},
    }});
    if(!requested)throw Error();
    const data=detail(join(import.meta.dirname,'../local/affected'),{input,runs:run});
    console.log(JSON.stringify(data,null,2));
  } catch {
    console.error('复盘未生成。请用 --detail 配合 --input 或 --run 指定有效的本地脱敏记录。');
    process.exitCode=2;
  }
}

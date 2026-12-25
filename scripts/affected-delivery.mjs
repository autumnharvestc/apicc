import {parseArgs} from 'node:util';
import {resolve} from 'node:path';
import {delivery} from './lib/affected/receipts.mjs';

// Explicit read-only remote verification. There is no push or CI operation.
try {
  const {values:{id,remote,branch,expected,after,round,'reuse-policy':policy}}=parseArgs({options:{
    id:{type:'string'},remote:{type:'string'},branch:{type:'string'},expected:{type:'string'},
    'reuse-policy':{type:'string'},after:{type:'boolean'},round:{type:'string'},
  }});
  const result=delivery(resolve(import.meta.dirname,'..'),id,{
    remote,branch,expected:expected==='new'?null:expected,after,round,policy,
  });
  console.log(JSON.stringify(result));
} catch {
  console.error('交付核实失败。请核对本轮完整增量凭证、候选状态、远端、分支和预期 SHA。');
  process.exitCode=2;
}

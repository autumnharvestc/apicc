import {createHash} from 'node:crypto';

// Only digests of titles are retained. Never persist assertion text or arguments.
export const caseId=name=>createHash('sha256').update(name).digest('hex');
const windowsOnly=new Map([
  ['apps/desktop/tests/source-host-package-probe.test.ts',[
    'checks a real descendant and cleans a fixture after proved collection',
    'retains the fixture and only safe lifecycle evidence when the native helper dies without proof',
    'retains the evidence when Windows denies the descendant liveness check']],
  ['packages/core/tests/ai/host/personal.test.ts',['normalizes Windows drive case and path separators']],
  ['packages/cli/tests/mcp-intents.test.ts',['audit_atomic_receipt_replace_failure_preserves_evidence_and_blocks_submit']],
  ['packages/execution/tests/sourceHost/process.test.ts',[
    'does not keep the host alive when an in-flight monitor fails after native close',
    'retains actual material and lease when the native helper dies without collection proof']],
  ['packages/execution/tests/sourceHost/gitSsh.test.ts',[
    'C native askpass outputs exact UTF-8 secret bytes without JSON or command-line secrets',
    'C native askpass preserves a leading U+FEFF secret code point',
    'C native SSH bridge preserves its actual stdout and stderr pipes',
    ...['missing','oversized'].map(arg=>'C native askpass rejects '+arg+' private input without output'),
    ...['ssh','unknown'].map(arg=>'C native bridge refuses incomplete or unsupported '+arg+' mode without protocol output')]],
  ['apps/runner-agent/tests/e2e-server.test.ts',[
    'keeps an actual Windows personal credential local and rejects agent routing before requests']],
]);

export function conditionalCases(file,env=process.env,platform=process.platform,arch=process.arch) {
  const optional=new Set(platform==='win32'?[]:windowsOnly.get(file));
  if(file==='packages/execution/tests/sourceHost/process.test.ts'&&(platform!=='win32'||arch!=='x64'))
    optional.add('owns the suspended root atomically when the helper dies at native CreateProcess return');
  if(file==='apps/runner-agent/tests/e2e-server.test.ts'&&(platform!=='win32'||!env.APICC_RUNNER_E2E_PACKAGED_EXE))
    optional.add('uses actual asar packaged Electron Node-mode workers and cleans children on main IPC disconnect');
  if(file==='apps/runner-agent/tests/f7d-acceptance.test.ts'&&!env.APICC_F7D_RESUME_ROOT)
    optional.add('UI context resumes retained identities without replaying prior jobs');
  return optional;
}

export const caseComplete=c=>c.passed>0&&!c.failed&&!c.cancelled&&!c.todo&&
  (c.skipped??0)===(c.conditional??0);

export function caseObligations(rows) {
  return rows.filter(c=>c.failed).map(c=>{
    const failed=c.failedCases??[];
    // Require the full multiplicity if a sibling had the same title.
    const affected=new Set(failed);
    return {file:c.file,unknown:failed.length!==c.failed,minimum:Math.max(1,c.passed+c.failed-(c.containerFailures??0)),
      ids:[...failed,...(c.passedCases??[]).filter(name=>affected.has(name))]};
  });
}

export function confirmsCases(rows,obligations=[],grouped=false) {
  return obligations.every(({file,unknown,minimum,ids})=>{
    const row=rows.find(c=>c.file===file);
    if(unknown&&(!grouped||!Number.isInteger(minimum)||!(row?.passed>=minimum)))return false;
    const passed=[...(row?.passedCases??[])];
    return ids.every(id=>{
      const i=passed.indexOf(id);
      if(i<0)return false;
      passed.splice(i,1);
      return true;
    });
  });
}

// Use the JUnit class and method, including parameter indices. Ignore log
// payloads and require every named failure to agree with the suite totals.
export function javaCases(xml,owner) {
  const passedCases=[],failedCases=[];
  let containerFailures=0;
  const source=xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->/g,'');
  for(const [,attrs,body=''] of source.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)){
    const name=attrs.match(/\bname="([^"]+)"/)?.[1],type=attrs.match(/\bclassname="([^"]+)"/)?.[1];
    if(!name||!type||owner&&type!==owner||/<skipped\b/.test(body))continue;
    const failed=/<(?:failure|error)\b/.test(body);
    if(failed&&[type,type.split('.').at(-1),'initializationError','classMethod'].includes(name)){
      containerFailures++;
      continue;
    }
    const ids=failed?failedCases:passedCases;
    ids.push(caseId(JSON.stringify([type,name])));
  }
  return {passedCases,failedCases,containerFailures};
}

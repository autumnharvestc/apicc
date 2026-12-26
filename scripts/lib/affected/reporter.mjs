import { join, relative, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export default class AffectedReporter {
  onInit(ctx) {
    this.workerLimit=ctx.config.maxWorkers;
    const root = resolve(ctx.config.root, '../..');
    this.root = root;
    for (const project of ctx.projects) {
      if (project.config.isolate) project.config.setupFiles.push(join(root, 'scripts/lib/affected/coverage.mjs').replaceAll('\\','/'));
    }
  }
  onTestModuleEnd(module) {
    const test = relative(this.root, module.moduleId).replaceAll('\\','/');
    const id = createHash('sha256').update(test).digest('hex');
    const out = join(this.root, 'local/affected/observations');
    mkdirSync(out, {recursive:true});
    const cases=[...module.children.allTests()];
    const states=cases.map(c=>c.result().state);
    const optional=new Set();
    if(test==='apps/runner-agent/tests/e2e-server.test.ts'){
      if(process.platform!=='win32')optional.add('keeps an actual Windows personal credential local and rejects agent routing before requests');
      if(process.platform!=='win32'||!process.env.APICC_RUNNER_E2E_PACKAGED_EXE)
        optional.add('uses actual asar packaged Electron Node-mode workers and cleans children on main IPC disconnect');
    }
    if(test==='apps/runner-agent/tests/f7d-acceptance.test.ts'&&!process.env.APICC_F7D_RESUME_ROOT)
      optional.add('UI context resumes retained identities without replaying prior jobs');
    const counts={passed:states.filter(s=>s==='passed').length,failed:states.filter(s=>s==='failed').length,
      skipped:states.filter(s=>s==='skipped'||s==='pending').length,
      conditional:cases.filter((c,i)=>states[i]==='skipped'&&optional.has(c.name)).length};
    writeFileSync(join(out, id + '.result.json'), JSON.stringify({
      counts,node:process.version,coordinator:process.pid,workerLimit:this.workerLimit,
      version:1, head:process.env.APICC_AFFECTED_HEAD, run:process.env.APICC_AFFECTED_RUN, test, status:module.state(),
    }));
  }
}

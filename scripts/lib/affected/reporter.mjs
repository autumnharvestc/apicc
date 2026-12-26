import { join, relative, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {caseId,conditionalCases} from './cases.mjs';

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
    const optional=conditionalCases(test);
    const ids=state=>cases.filter((_,i)=>states[i]===state).map(c=>caseId(c.fullName??c.name));
    const counts={passed:states.filter(s=>s==='passed').length,failed:states.filter(s=>s==='failed').length,
      skipped:states.filter(s=>s==='skipped'||s==='pending').length,
      passedCases:ids('passed'),failedCases:ids('failed'),
      conditional:cases.filter((c,i)=>states[i]==='skipped'&&optional.delete(c.name)).length};
    writeFileSync(join(out, id + '.result.json'), JSON.stringify({
      counts,node:process.version,coordinator:process.pid,workerLimit:this.workerLimit,
      version:1, head:process.env.APICC_AFFECTED_HEAD, run:process.env.APICC_AFFECTED_RUN, test, status:module.state(),
    }));
  }
}

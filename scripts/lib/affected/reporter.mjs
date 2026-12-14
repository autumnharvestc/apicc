import { join, relative, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export default class AffectedReporter {
  onInit(ctx) {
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
    writeFileSync(join(out, id + '.result.json'), JSON.stringify({
      version:1, head:process.env.APICC_AFFECTED_HEAD, run:process.env.APICC_AFFECTED_RUN, test, status:module.state(),
    }));
  }
}

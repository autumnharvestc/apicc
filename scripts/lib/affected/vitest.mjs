import { createRequire } from 'node:module';
import { resolve, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { acceptanceEnv, privateSuites } from './acceptance.mjs';
import { isTest } from './plan.mjs';
import { configureWorkers } from './workers.mjs';
import AffectedReporter from './reporter.mjs';

const [pkg, ...files] = process.argv.slice(2);
if (!files.length || files.length > 40 || !files.every(f => isTest(f) && f.startsWith(pkg + '/tests/') && !f.includes('..'))) {
  throw Error('需要明确的包内测试文件');
}
const root = resolve(import.meta.dirname, '../../..');
const image = process.env.APICC_AFFECTED_ACCEPTANCE_IMAGE;
if (image && files.some(f => privateSuites.has(f))) {
  if (files.length !== 1) throw Error('私有验收文件必须单独执行');
  Object.assign(process.env, acceptanceEnv(root, files[0], image, process.env.APICC_AFFECTED_RUN));
}
const cwd = resolve(root, pkg);
const require = createRequire(resolve(cwd, 'package.json'));
process.chdir(cwd);
const maxWorkers = configureWorkers(process.env);
const {createVitest} = await import(pathToFileURL(require.resolve('vitest/node')).href);
const filters = files.map(f => f.slice(pkg.length + 1));
const ctx = await createVitest('test', { watch: false, run: true, maxWorkers, allowOnly: false,cache:false,
  reporters: ['default', new AffectedReporter()] });
const exact = list => {
  const actual = list.map(spec => relative(root, spec.moduleId).replaceAll('\\', '/')).sort();
  if (JSON.stringify(actual) !== JSON.stringify([...files].sort())) throw Error('Vitest 收集范围不符 ' + actual.join(', '));
};
try {
  if (ctx.config.maxWorkers > maxWorkers) throw Error("Vitest 并发数超过指定上限");
  // Vitest CLI path filters are substring matches. Never start before resolving the actual set.
  exact(await ctx.globTestSpecifications(filters));
  const {testModules, unhandledErrors} = await ctx.start(filters);
  exact(testModules);
  if (unhandledErrors.length || testModules.some(m => m.state() !== 'passed')) {
    throw Error('测试文件未通过或全部跳过');
  }
} finally {
  await ctx.close();
}

// Only tests are independent. Failed builds, fixtures and interrupted processes
// cannot provide a valid basis for continuing the remaining commands.
export function isTestBatch({tool, args}) {
  return (tool === 'node' && ['--test', 'scripts/lib/affected/vitest.mjs'].includes(args[0])) ||
    (tool === 'mvn' && args.at(-1) === 'test' && args.some(a => a.startsWith('-Dtest=')));
}

export function runChecks(checks, execute) {
  let failed = false;
  for (const step of checks) {
    const result = execute(step);
    if (result.error || result.signal || result.status === null) return true;
    if (result.status === 0) continue;
    failed = true;
    if (!isTestBatch(step) || result.status !== 1) break;
  }
  return failed;
}

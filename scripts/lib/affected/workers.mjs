// The runner's effective concurrency is part of the verification cache key.
export const affectedWorkers = env =>
  env.APICC_AFFECTED_VITEST_WORKERS === '1' || env.VITEST_MAX_WORKERS === '1' ? 1 : 2;

export function configureWorkers(env) {
  const count = affectedWorkers(env);
  // Vitest reads this environment variable after applying its programmatic options.
  env.VITEST_MAX_WORKERS = String(count);
  return count;
}

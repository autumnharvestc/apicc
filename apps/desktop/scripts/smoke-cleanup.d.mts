import type { ChildProcess } from "node:child_process";

export function createSmokeRoot(prefix: "apicc-smoke-dir-" | "apicc-f1-credentials-" | "apicc-f2b-host-"): {
  readonly path: string;
  remove(): Promise<void>;
};
export function trackSmokeProcess(
  child: ChildProcess,
  terminate?: (pid: number) => void,
  timeoutMs?: number,
): () => Promise<void>;

import type { ExecutionProcess } from "../../src/ledger.js";

type ObservedProcess = Pick<ExecutionProcess, "role" | "pid" | "birth" | "exited">;
type Observation = { fact: string; processes?: readonly ObservedProcess[] };

// A SELECT on the live DELETE-journal ledger can block the agent's zero-wait COMMIT.
// Both requests are held by the receiver until the test cancels the job or injects the fault.
export async function inspectRunningStress<T extends Observation>(
  received: number,
  inspect: () => Promise<T | null>,
): Promise<T> {
  if (received !== 2) throw new Error(`Waiting for two held requests, received ${received}`);
  const value = await inspect();
  const tree = value?.processes;
  if (value?.fact !== "started" || tree?.length !== 3
    || tree.map(row => row.role).sort().join(",") !== "coordinator,worker,worker"
    || !tree.every(row => Number.isSafeInteger(row.pid) && row.pid > 0 && !row.exited
      && (row.role === "coordinator" || (typeof row.birth === "string" && /^[1-9]\d*$/.test(row.birth))))) {
    throw new Error(`Waiting for a live stress tree, fact=${value?.fact ?? "absent"}, processes=${tree?.length ?? 0}`);
  }
  return value;
}

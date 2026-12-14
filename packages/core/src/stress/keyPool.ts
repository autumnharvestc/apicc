import type { StressIterationContext, StressIterationResult } from "./execution.js";
import { StressKeyValueSchema, type StressKeyFlow } from "./plan.js";

type Key = string | number;
type Binding = NonNullable<StressIterationContext["keyBinding"]>;

/** Task-scoped only. The coordinator owns the FIFO and never sends it to workers. */
export function createKeyPool() {
  const seen = new Set<string>();
  const available: Key[] = [];
  let head = 0, leased = 0, duplicates = 0, rejected = 0, consumed = 0, quarantined = 0;
  const remaining = () => available.length - head;
  return {
    empty(flow: StressKeyFlow) {
      return flow.action !== "publish" && !remaining() && (!leased || flow.action === "consume");
    },
    claim({ action, variable }: StressKeyFlow): Binding | undefined {
      if (action === "publish") return { action, variable };
      if (!remaining()) return;
      const value = available[head++]!;
      if (head >= 4096 && head * 2 >= available.length) { available.splice(0, head); head = 0; }
      leased++;
      return { action, variable, value };
    },
    settle(binding: Binding, result: StressIterationResult): StressIterationResult["state"] {
      if (binding.action === "publish") {
        if (result.state !== "passed") { rejected++; return result.state; }
        const key = StressKeyValueSchema.safeParse(result.publishedKey);
        if (!key.success) { rejected++; return "failed"; }
        const id = String(key.data);
        if (seen.has(id)) { duplicates++; return "failed"; }
        seen.add(id);
        available.push(key.data);
      } else {
        leased--;
        if (result.state !== "passed") quarantined++;
        else if (binding.action === "consume") consumed++;
        else available.push(binding.value!);
      }
      return result.state;
    },
    summary() { return { published: seen.size, duplicates, rejected, consumed, quarantined, remaining: remaining() }; },
  };
}

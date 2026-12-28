import { expect, it } from "vitest";
import { TaskWorker } from "../src/debugWorker.js";
import { stressFixture } from "./helpers/stressFixture.js";

// Hold only delivery to TaskWorker, not the OS exit or the child IPC itself.
// A dedicated child may be descheduled differently from its parent's message handler.
it.each(["consume", "lost"] as const)("waits for consumption of a dedicated terminal reply (%s)", async route => {
  const item = await stressFixture("http://127.0.0.1:1", 986, 1);
  const task = item.delivery.task;
  const worker = new TaskWorker({ ...item.config, workerHeartbeatIntervalMs: 75 }, false, item.identity);
  try {
    await worker.ready;
    const [consume] = worker.child.listeners("message");
    expect(consume).toBeTypeOf("function");
    const forward = (msg: object) => consume!.call(worker.child, msg, undefined);
    worker.child.removeListener("message", consume!);
    let terminal: object | undefined, afterTerminal = 0;
    const ordering = new Promise<string>(resolve => {
      worker.child.once("exit", () => resolve("exited"));
      worker.child.on("message", message => {
        if (typeof message !== "object" || !("kind" in message)) return;
        const frame = message;
        if (frame.kind === "done") {
          terminal = message;
          // The generation, execution ID and scope must each belong to the pending call.
          forward({ ...message, generation: "stale" });
          forward({ ...message, executionId: "other" });
          forward({ ...message, scope: {} });
          return;
        }
        forward(message);
        if (terminal && frame.kind === "heartbeat" && ++afterTerminal === 2) resolve("pending");
      });
    });
    // A real rejected invocation returns a terminal frame without business traffic.
    const result = worker.run({ task, inputs: item.inputs, materials: item.materials,
      serverId: "https://control.test/api/v1", minFreeDiskBytes: 1, runtimeCompatibilityId: item.compatibility,
      appliedAgentConfig: item.config }, {} as never);
    const first = await ordering;
    if (first === "exited" && terminal) forward(terminal);
    expect(first).toBe("pending");
    expect(worker.inFlight).toBe(1);
    expect(worker.child.exitCode).toBeNull();
    if (route === "consume") {
      forward(terminal!);
      expect(await result).toMatchObject({ error: "Execution preparation or invocation rejected" });
    } else {
      worker.terminate();
      expect(await result).toMatchObject({ interrupted: true });
    }
    await worker.exited;
    expect(worker.pid).toBeUndefined();
    expect(worker.inFlight).toBe(0);
    if (route === "consume") expect(worker.child.exitCode).toBe(0);
  } finally { await worker.retire(); }
}, 30000);

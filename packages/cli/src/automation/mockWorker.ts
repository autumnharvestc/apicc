import { hostMock, type HostOptions } from "./mockHost.js";

// A CLI start hands an immutable compiled snapshot to this bounded, loopback-only worker.
// Losing the parent before its receipt is delivered must not orphan the listener.
if (process.send) {
  let acknowledged = false;
  let current: Awaited<ReturnType<typeof hostMock>> | undefined;
  process.on("disconnect", () => { if (!acknowledged) void current?.stop(); });
  for (const signal of ["SIGINT","SIGTERM"] as const) process.once(signal, () => { void current?.stop(); });
  process.once("message", async (options: HostOptions) => {
    try {
      current = await hostMock(options);
      if (!process.connected) { await current.stop(); return; }
      process.once("message", (message: unknown) => {
        if (message === "ready") acknowledged = true;
        process.disconnect?.();
      });
      process.send?.({ info: current.info });
    } catch (error) {
      if (process.connected) process.send?.({ error: error instanceof Error ? error.message : "mock-control-failed" }, () => process.disconnect?.());
    }
  });
}

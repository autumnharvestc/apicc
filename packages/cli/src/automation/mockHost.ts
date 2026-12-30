import { createHash } from "node:crypto";
import { createConnection, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockServerError, startMockServer, type CompiledMockPlan, type MockServerHandle } from "@apitern/core";
import { z } from "zod";

const header = z.string().regex(/^[a-zA-Z0-9-]{1,64}$/)
  .refine(key => !/^(?:host|connection|transfer-encoding|content-length|cookie|authorization|proxy-.*|upgrade|expect)$/i.test(key));
export const probe = z.object({
  path: z.string().max(2048).regex(/^\/(?!\/)[^\s\\#\x00-\x1f]*$/),
  method: z.enum(["GET","POST","PUT","DELETE","PATCH","HEAD","OPTIONS"]).default("GET"),
  headers: z.record(header, z.string().max(512).regex(/^[^\r\n]*$/)).optional(),
  body: z.string().max(8192).optional(),
}).strict();
const request = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("status") }).strict(),
  z.object({ operation: z.literal("stop") }).strict(),
  probe.extend({ operation: z.literal("probe") }),
]);
type Command = z.infer<typeof request>;
export type HostOptions = { scope: string; port: number; plan: CompiledMockPlan; durationSeconds: number };
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
function endpoint(scope: string) {
  const name = "apicc-mock-" + hash("pipe:" + scope).slice(0, 32);
  return process.platform === "win32" ? "\\\\.\\pipe\\" + name : join(tmpdir(), name + ".sock");
}
function channel(socket: Socket, receive: (line: string) => void) {
  let buffer = "";
  socket.setEncoding("utf8");
  socket.setTimeout(15000, () => socket.destroy());
  socket.on("data", chunk => {
    buffer += chunk;
    if (Buffer.byteLength(buffer) > 32768) { socket.destroy(); return; }
    while (buffer.includes("\n")) {
      const index = buffer.indexOf("\n"), line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      receive(line);
    }
  });
}

/** The probe runs inside the owner while its listener is still alive. Never follow a configured redirect. */
async function sendProbe(handle: MockServerHandle, input: z.infer<typeof probe>) {
  const start = handle.logs().at(-1)?.requestId;
  const url = new URL(input.path, "http://127.0.0.1:" + handle.address.port);
  if (url.origin !== "http://127.0.0.1:" + handle.address.port || url.username || url.password) throw new Error("mock-probe-failed");
  const response = await fetch(url, { method: input.method, headers: input.headers, body: input.body,
    redirect: "manual", signal: AbortSignal.timeout(8000) });
  const bytes = Buffer.from(await response.arrayBuffer());
  const logs = handle.logs();
  // A simultaneous external call may have generated more than one log. Don't attribute another caller's match.
  const last = logs.at(-1), unique = last && last.requestId !== start && logs.at(-2)?.requestId === start;
  return { httpStatus: response.status, bytes: bytes.length, responseDigest: createHash("sha256").update(bytes).digest("hex"),
    ...(unique ? { reason: last.reason, ruleId: last.ruleId, contractId: last.contractId, responseBindingId: last.responseBindingId }
      : { reason: "AMBIGUOUS_LOG" }) };
}

export async function hostMock({ scope, plan, port, durationSeconds }: HostOptions, onStopped?: () => void) {
  const handle = await startMockServer(plan, { port }).catch((error: unknown) => {
    throw new Error(error instanceof MockServerError && error.code === "MOCK_PORT_IN_USE" ? "mock-port-in-use" : "mock-listen-failed");
  });
  const expiresAt = new Date(Date.now() + durationSeconds * 1000).toISOString();
  let stopping: Promise<void> | undefined;
  const info = () => ({ state: handle.status, port: handle.address.port, host: "127.0.0.1", expiresAt,
    revision: plan.sourceProjectRevision, requests: handle.logs().length, recentRequestLimit: 200 });
  function stop() {
    stopping ??= (async () => {
      clearTimeout(timer);
      if (server.listening) server.close();
      await handle.stop();
      onStopped?.();
    })();
    return stopping;
  }
  async function invoke(input: Command) {
    if (input.operation === "stop") await stop();
    if (input.operation === "probe") {
      if (stopping || handle.status !== "running") throw new Error("mock-not-owned");
      return { ...await sendProbe(handle, input), ...info() };
    }
    return info();
  }

  // The socket address, host proof and command proof are independent of one another.
  // No user-supplied filesystem location or HTTP control route is accepted.
  const server = createServer(socket => {
    let handled = false;
    socket.on("error", () => socket.destroy());
    channel(socket, line => {
      if (handled || !line.startsWith(hash("command:" + scope) + " ")) { socket.destroy(); return; }
      handled = true;
      let input: Command;
      try { input = request.parse(JSON.parse(line.slice(65))); }
      catch { socket.destroy(); return; }
      void invoke(input).then(result => socket.end(JSON.stringify(result) + "\n"),
        () => socket.end('{"error":"mock-request-failed"}\n'));
    });
    socket.write(hash("host:" + scope) + "\n");
  });
  server.maxConnections = 16;
  const timer = setTimeout(() => { void stop().catch(() => {}); }, durationSeconds * 1000);
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(endpoint(scope), () => { server.off("error", reject); resolve(); });
    });
    server.on("error", () => { void stop().catch(() => {}); });
    return { info: info(), stop };
  } catch {
    await stop();
    throw new Error("mock-control-failed");
  }
}

export function controlMock(scope: string, command: Command, onDispatch?: () => void): Promise<Record<string, unknown>> {
  const payload = hash("command:" + scope) + " " + JSON.stringify(request.parse(command)) + "\n";
  if (Buffer.byteLength(payload) > 32768) throw new Error("mock-budget");
  return new Promise((resolve, reject) => {
    const socket = createConnection(endpoint(scope));
    let ready = false;
    const unavailable = () => { socket.destroy(); reject(new Error(ready ? "mock-control-failed" : "mock-not-owned")); };
    socket.on("error", unavailable).on("close", unavailable);
    channel(socket, line => {
      if (!ready) {
        if (line !== hash("host:" + scope)) { unavailable(); return; }
        ready = true;
        onDispatch?.();
        socket.write(payload);
        return;
      }
      try {
        const result = JSON.parse(line);
        if (result.error) reject(new Error("mock-request-failed"));
        else resolve(result);
      } catch { unavailable(); }
      socket.destroy();
    });
  });
}

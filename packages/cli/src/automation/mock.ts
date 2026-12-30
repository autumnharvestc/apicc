import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { compileProjectMock, redactAiText } from "@apitern/core";
import { z } from "zod";
import type { McpSource } from "../mcp/source.js";
import type { Operation, OperationContext } from "./operations.js";
import { projectReference } from "./scope.js";
import { controlMock, hostMock, probe, type HostOptions } from "./mockHost.js";

type Stop = () => Promise<void>;
const active = new WeakMap<McpSource, Set<Stop>>();
export async function closeLocalMock(source: McpSource) {
  const running = active.get(source);
  active.delete(source);
  await Promise.all(Array.from(running ?? [], stop => stop()));
}
function owned(ctx: OperationContext, id: string) {
  if (ctx.remote || ctx.source.identity.kind !== "local") throw new Error("mock-local-only");
  return createHash("sha256").update(JSON.stringify([resolve(ctx.privateRoot), projectReference(ctx.source, ctx.project), id])).digest("hex");
}

function background(options: HostOptions, signal: AbortSignal, handoff: () => void): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const worker = spawn(process.execPath, [fileURLToPath(new URL("./mockWorker.js", import.meta.url))], { detached: true, windowsHide: true,
      stdio: ["ignore", "ignore", "ignore", "ipc"], serialization: "advanced" });
    const timer = setTimeout(() => { worker.kill(); fail(); }, 15000);
    function clear() {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    }
    function fail(message = "mock-control-failed") { clear(); reject(new Error(message)); }
    function abort() { worker.kill(); fail(); }
    signal.addEventListener("abort", abort, { once: true });
    worker.once("error", () => fail());
    worker.once("exit", () => fail());
    worker.once("message", (message: { error?: string; info?: Record<string, unknown> }) => {
      if (!message.info || signal.aborted) { fail(message.error); return; }
      handoff();
      worker.send("ready", error => {
        if (error) { abort(); return; }
        clear();
        worker.unref();
        resolve(message.info!);
      });
    });
    worker.send(options, error => { if (error) abort(); });
  });
}

const receipt = z.object({ instanceId: z.uuid() });
export const localMockOperations: Operation[] = [
  { name: "mock-start", localOnly: true, access: "run", description: "按已保存的项目规则在本机回环地址启动 Mock。限时运行，端口 0 自动分配。",
    input: z.object({ port: z.number().int().min(0).max(65535), durationSeconds: z.number().int().min(1).max(1800).default(300),
      contractIds: z.array(z.uuid()).min(1).max(100).optional() }),
    async execute(ctx, input) {
      const instanceId = randomUUID(), scope = owned(ctx, instanceId);
      const compiled = compileProjectMock(ctx.project.snapshot);
      if (!compiled.ok) throw new Error("mock-invalid-config");
      const selected = input.contractIds && new Set<string>(input.contractIds);
      const routes = compiled.plan.routes.filter(route => !selected || selected.has(route.contractId));
      if (!routes.length || (selected && routes.length !== selected.size)) throw new Error("mock-route-unavailable");
      if (routes.length > 100 || routes.reduce((sum, route) =>
        sum + route.rules.reduce((n, rule) => n + rule.body.length, 0), 0) > 8 * 1024 * 1024) throw new Error("mock-budget");
      const options: HostOptions = { scope, plan: { ...compiled.plan, routes }, port: input.port, durationSeconds: input.durationSeconds };
      ctx.signal.throwIfAborted();
      const handoff = () => ctx.onDispatch?.({ runId: instanceId });
      let info: Record<string, unknown>;
      if (ctx.cli) info = await background(options, ctx.signal, handoff);
      else {
        const running = active.get(ctx.source) ?? new Set<Stop>();
        active.set(ctx.source, running);
        if (running.size >= 8) throw new Error("mock-budget");
        const stop = () => current.stop();
        const current = await hostMock(options, () => running.delete(stop));
        if (ctx.signal.aborted || active.get(ctx.source) !== running) { await current.stop(); throw new Error("mock-start-aborted"); }
        handoff();
        running.add(stop);
        info = current.info;
      }
      return { ...info, instanceId, lifecycle: ctx.cli ? "until-stop-or-expiry" : "until-session-close-stop-or-expiry",
        routes: routes.map(route => ({ contractId: route.contractId, method: route.method,
          path: redactAiText(route.pathTemplate).slice(0, 300), ruleCount: route.rules.length })) };
    } },
  { name: "mock-status", localOnly: true, access: "read", description: "查询本项目 Mock 实例的端口、最近收件数和到期时间。",
    input: receipt, execute: (ctx, input) => controlMock(owned(ctx, input.instanceId), { operation: "status" }) },
  { name: "mock-probe", localOnly: true, access: "run", description: "向本项目已启动的回环实例发送相对路径请求，核对匹配规则、示例和响应摘要。",
    input: probe.extend(receipt.shape), execute(ctx, { instanceId, ...input }) {
      const scope = owned(ctx, instanceId);
      return controlMock(scope, { ...input, operation: "probe" }, () => ctx.onDispatch?.({ runId: instanceId }));
    } },
  { name: "mock-stop", localOnly: true, access: "run", description: "只停止本项目原回执指向的 Mock 服务并释放端口。",
    input: receipt, execute(ctx, input) {
      const scope = owned(ctx, input.instanceId);
      return controlMock(scope, { operation: "stop" }, () => ctx.onDispatch?.({ runId: input.instanceId }));
    } },
];

import { CommanderError } from "commander";
import type { ReportOutcome } from "./reporting.js";

const exitCodes = {
  succeeded: 0, accepted: 0, failed: 1, rejected: 2, report_failed: 3, cancelled: 4, timeout: 5, unknown: 6,
} as const;
type Status = keyof typeof exitCodes;
export interface CliResult {
  status: Status;
  safeToRetry?: boolean;
  data?: unknown;
  report?: ReportOutcome;
  error?: { code: string; message: string };
}

/** Only explicitly public diagnostics may be returned to automation clients. */
export class CliInputError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

// Parse only the global prefix. In particular, "export --output json" names a file.
export function parseMachineOutput(argv: string[]) {
  const args: string[] = [], values: string[] = [];
  let index = 0;
  while (index < argv.length) {
    const token = argv[index]!;
    if (!token.startsWith("-") || token === "--") break;
    index++;
    if (token === "--output") values.push(argv[index++] ?? "");
    else if (token.startsWith("--output=")) values.push(token.slice("--output=".length));
    else {
      args.push(token);
      if (["--project", "--workspace", "--online-profile"].includes(token) && index < argv.length) args.push(argv[index++]!);
    }
  }
  const command = argv[index];
  if (values.length && command && ["mcp", "stress-worker", "stress-plan-worker"].includes(command)) {
    throw new Error(`${command} 使用独立协议，不能与 --output 混用`);
  }
  if (values.length && !values.includes("json")) throw new Error("全局 --output 仅支持 json");
  return { args: args.concat(argv.slice(index)), enabled: values.includes("json"), duplicate: values.length > 1 };
}

/** One receipt per CLI invocation. The result belongs to this invocation, never to process-global state. */
export class CliMachineOutput {
  private dispatched = false;
  private reference?: { intentId?: string; ticketId?: string; runId?: string; projectRef?: string };
  private result?: CliResult;
  private readonly lines: string[] = [];

  readonly log = (line: string) => { this.lines.push(line); };
  started(reference?: { intentId?: string; ticketId?: string; runId?: string; projectRef?: string }) {
    this.dispatched = true;
    if (reference) this.reference = reference;
  }
  set(result: CliResult) { this.result = result; }
  setReport(report: ReportOutcome) {
    const status = report.errors.length ? "report_failed" : report.verdict === "aborted" ? "cancelled"
      : report.verdict === "passed" ? "succeeded" : report.verdict === "failed" ? "failed" : "unknown";
    this.set({ status, report, ...(status === "report_failed" && {
      error: { code: status, message: report.errors.map(item => `${item.format}：${item.reason}`).join("，") },
    }) });
  }
  fail(error: unknown) {
    if (error instanceof CommanderError && error.exitCode === 0) return;
    if (this.dispatched) {
      // A denied receipt read can follow a successful write. Keep the submitted
      // reference and never infer a safe replay from a later permission failure.
      const message = error instanceof CliInputError && error.code === "forbidden"
        ? "当前权限不足，原操作结果尚未确认。请核对项目权限和原记录，勿重复提交。"
        : "执行结果尚未确认，请核对原运行，勿重复提交。";
      this.set({ status: "unknown", data: this.reference, error: { code: "outcome_unknown", message } });
      return;
    }
    const detail = error instanceof CliInputError ? { code: error.code, message: error.message }
      : error instanceof CommanderError ? { code: error.code, message: "命令或参数无效，请使用 apitern --help 查看用法。" }
      : { code: "preflight_failed", message: "准备失败，请检查项目、目标、配置和授权。" };
    this.set({ status: "rejected", error: detail });
  }
  finish(code: number, output: (line: string) => void): number {
    const result = this.result ?? this.legacyResult(code);
    const exitCode = exitCodes[result.status];
    const safeToRetry = !this.dispatched && result.status === "rejected" && result.safeToRetry !== false;
    if (result.error) process.stderr.write(`${result.error.message}\n`);
    output(JSON.stringify({ schemaVersion: 1, ...result, exitCode, safeToRetry }));
    return exitCode;
  }

  private legacyResult(code: number): CliResult {
    if (code === 130) return { status: "cancelled" };
    if (code !== 0) return { status: "failed", error: { code: "command_failed", message: "命令执行失败" } };
    if (!this.lines.length) return { status: "succeeded" };
    const text = this.lines.join("\n");
    if (this.lines.length === 1 && /^\s*[[{]/.test(text)) {
      try { return { status: "succeeded", data: JSON.parse(text) }; } catch { /* Plain business text. */ }
    }
    return { status: "succeeded", data: { text } };
  }
}

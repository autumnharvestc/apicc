import { randomUUID } from "node:crypto";
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { CliInputError } from "./machineOutput.js";
import {
  isStressReportV2, renderStressHtml,
  type PluginRegistry, type ReadableStressReport, type HostReporter as Reporter, type RunResult, type StressComparison,
} from "@apitern/core";
import { localReportDirectory, localReportId } from "./mcp/reports.js";

type Report = RunResult | ReadableStressReport;
type Kind = "collection" | "workflow" | "suite" | "stress" | "stress-plan";
type Log = (line: string) => void;
type ReportOptions = {
  kind: Kind;
  registry: PluginRegistry;
  targetId?: string;
  reporters: string;
  html?: string;
} & ({ root: string; projectId: string; runsDir?: string; exportOnly?: false } | { runsDir: string; exportOnly: true });
type Verdict = "passed" | "failed" | "aborted" | "incomplete" | "no-data" | "unknown";
export interface ReportOutcome {
  verdict: Verdict;
  requestsStarted: number | null;
  projectId?: string;
  definitionRevision?: string;
  runId?: string;
  reportId?: string;
  files: { format: string; path: string }[];
  errors: { format: string; stage: "archive" | "render"; reason: string }[];
}

const verdictText: Record<Verdict, string> = {
  passed: "通过", failed: "失败", aborted: "已取消", incomplete: "不完整", "no-data": "无数据", unknown: "结论未知",
};

function reportFacts(report: Report): Pick<ReportOutcome, "verdict" | "requestsStarted" | "runId"> {
  if ("cases" in report) return {
    verdict: report.workflow?.verdict ?? report.suite?.verdict ?? (report.moduleStopped || report.failed ? "failed" : "passed"),
    requestsStarted: report.requestFacts?.requestStarted ?? report.moduleScope?.requestsStarted ?? null,
    runId: report.suite?.suiteRunId ?? report.executionIdentity?.invocationId,
  };
  if (isStressReportV2(report)) return { verdict: report.verdict.status, requestsStarted: report.requests.started, runId: report.runId };
  return {
    verdict: report.verdict ? report.verdict.passed ? "passed" : "failed" : "unknown",
    requestsStarted: report.endpoints?.reduce((total, item) => total + item.requests.started, 0) ?? null,
  };
}

// Never quote arbitrary plugin exceptions or runtime payloads in a receipt.
function failureReason(error: unknown, fallback: string): string {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (code === "EEXIST") return "目标已存在，未覆盖";
  if (code === "ENOSPC") return "磁盘空间不足";
  if (code === "ENOENT" || code === "ENOTDIR" || code === "EISDIR") return "目标路径无效";
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") return "目标位置不可写";
  if (code === "ENAMETOOLONG") return "目标路径过长";
  return fallback;
}

/** Custom outputs must stay outside managed project archives, including through directory aliases. */
export function assertCustomDirectory(directory: string): void {
  for (let current = resolve(directory); ; current = dirname(current)) {
    if (/^p-[a-f0-9]{64}$/i.test(basename(current)) && basename(dirname(current)).toLowerCase() === "runs"
      && basename(dirname(dirname(current))).toLowerCase() === ".apicc") throw new Error("不能自选受控项目归档目录");
    if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("输出目录不能包含符号链接");
    if (dirname(current) === current) break;
  }
}

// Never open existing files for writing. Remove only the file we created if writing fails.
function writeExclusive(path: string, value: string, probe = false): void {
  const fd = openSync(path, "wx", 0o600);
  let complete = false;
  try { writeFileSync(fd, value); complete = true; }
  finally {
    let created;
    try { if (probe || !complete) created = fstatSync(fd); }
    finally { closeSync(fd); }
    if (created) {
      const current = lstatSync(path);
      if (current.dev !== created.dev || current.ino !== created.ino) throw new Error("报告路径已改变");
      unlinkSync(path);
    }
  }
}

export function formatsFor(options: Pick<ReportOptions,"kind"|"reporters"|"registry"|"html">): { formats: string[]; renderers: Reporter[] } {
  const formats = options.reporters.split(",").map(format => format.trim());
  const invalid = (reason: string) => new CliInputError("report_format_invalid", reason);
  if (formats.some(format => !format) || new Set(formats).size !== formats.length) throw invalid("报告格式不能为空或重复");
  const kind=options.kind;
  const stress=kind==="stress"||kind==="stress-plan";
  if (stress) {
    if (options.html !== undefined && (!formats.includes("html") || !options.html.trim())) throw invalid("请为 HTML 报告指定有效文件并启用 html 格式");
  }
  const renderers = formats.filter(format => format !== "json" && !(stress && format==="html")).map(format => {
    const reporter = options.registry.getReporter(format);
    if (!reporter || typeof reporter.render !== "function") throw invalid("未注册报告格式，请检查格式和插件是否已启用");
    if (stress) {
      if (!reporter.stress?.versions.includes(kind==="stress"?1:2)||typeof reporter.stress.render!=="function")
        throw invalid("报告器不支持该压测报告版本");
    } else if (reporter.supports?!reporter.supports.includes(kind):kind==="suite"&&!["html","junit"].includes(format)) {
      throw invalid("报告器不支持当前运行类型");
    }
    return reporter;
  });
  return { formats, renderers };
}

function writeJson(file: string, report: Report): void {
  let json = JSON.stringify(report, null, 2);
  if (Buffer.byteLength(json) > 16 * 1024 * 1024) json = JSON.stringify(report);
  if (Buffer.byteLength(json) > 16 * 1024 * 1024) throw new RangeError("报告超过 16 MiB");
  writeExclusive(file, json);
}

async function renderFile(reporter: Reporter, result: Report, directory: string): Promise<string> {
  // SDK reporters often use a fixed basename. Give each invocation its own output directory.
  const out = ["html", "junit"].includes(reporter.format) ? directory : join(directory, `plugin-${randomUUID()}`);
  if (out !== directory) mkdirSync(out);
  const path = "cases" in result ? await reporter.render(result, out, { alreadyProjected: true })
    : await reporter.stress!.render(result,out,{alreadyProjected:true});
  if (lstatSync(path).isSymbolicLink()) throw new Error("报告器返回了链接");
  const file = realpathSync(path);
  const local = relative(realpathSync(out), file);
  if (isAbsolute(local) || local === ".." || local.startsWith(`..${sep}`) || !lstatSync(file).isFile()) throw new Error("报告器未返回有效文件");
  return file;
}

const prefix: Record<Kind, string> = {
  collection: "run", workflow: "workflow", suite: "suite-run", stress: "stress", "stress-plan": "stress-plan",
};

/** Bind formats, reporters and destinations before any business requests can start. */
export function prepareReports(options: ReportOptions) {
  const { formats, renderers } = formatsFor(options);
  const target = options.targetId && /^[\da-f-]+$/i.test(options.targetId) ? `${options.targetId}-` : "";
  const name = `${prefix[options.kind]}-${target}${options.kind === "workflow" ? "" : Date.now() + "-"}${randomUUID()}`;
  let directory: string, json: string, html: string;
  try {
    if (options.runsDir !== undefined && !options.runsDir.trim()) throw new Error("报告目录不能为空");
    if (options.runsDir !== undefined) {
      directory = resolve(options.runsDir);
      assertCustomDirectory(directory);
    }
    else if (!options.exportOnly) directory = localReportDirectory(options.root, options.projectId);
    else throw new Error("缺少导出目录");
    if (options.html !== undefined) assertCustomDirectory(dirname(resolve(options.html)));
    mkdirSync(directory, { recursive: true });
    json = join(directory, `${name}.json`);
    html = options.html === undefined ? join(directory, `${name}.html`) : resolve(options.html);
    writeExclusive(join(directory, `.${name}.tmp`), "\n", true);
    if (formats.includes("html") && (options.kind==="stress"||options.kind==="stress-plan")) writeExclusive(html, "\n", true);
  } catch (error) {
    throw new CliInputError("report_destination_invalid", `报告输出预检失败：${failureReason(error, "请检查目录归属、符号链接和写入权限")}`);
  }
  return async (report: Report, log: Log, comparison?: StressComparison): Promise<ReportOutcome> => {
    const outcome: ReportOutcome = { ...reportFacts(report), projectId: report.projectId,
      definitionRevision: report.definitionRevision, files: [], errors: [] };
    const record = (format: string, path: string) => {
      outcome.files.push({ format, path });
      log(`报告已生成: ${path}`);
    };
    const failed = (format: string, error: unknown) => {
      const archive = format === "json";
      const reason = failureReason(error, archive ? error instanceof RangeError ? "报告超过 16 MiB" : "无法写入文件" : "报告器执行异常");
      outcome.errors.push({ format, stage: archive ? "archive" : "render", reason });
      log(`${archive ? "JSON 存档失败" : format + " 报告渲染失败"}：${reason}`);
    };
    log(`${options.exportOnly ? "原报告" : ""}业务${verdictText[outcome.verdict]} · 请求开始 ${outcome.requestsStarted ?? "未采集"}`);
    if (!options.exportOnly || formats.includes("json")) {
      try {
        writeJson(json, report);
        record("json", json);
        if (!options.exportOnly && options.runsDir === undefined) {
          outcome.reportId = localReportId(options.root, options.projectId, basename(json));
          log(`报告引用：${outcome.reportId}`);
        }
      } catch (error) { failed("json", error); }
    }
    for (const renderer of renderers) {
      try { record(renderer.format, await renderFile(renderer, report, directory)); }
      catch (error) { failed(renderer.format, error); }
    }
    if (!("cases" in report) && formats.includes("html")) {
      try {
        writeExclusive(html, renderStressHtml(report, comparison));
        record("html", html);
      } catch (error) { failed("html", error); }
    }
    if (outcome.errors.length && outcome.reportId) log("请使用原报告引用重新导出。");
    return outcome;
  };
}

export function exportRetainedReport(directory:string,projectRef:string,reportId:string,
  sections:import("./mcp/reportSections.js").RetainedReport){
  assertCustomDirectory(directory);
  mkdirSync(directory,{recursive:true,mode:0o700});
  assertCustomDirectory(directory);
  const file=join(resolve(directory),"summary-"+randomUUID()+".json");
  writeExclusive(file,JSON.stringify({format:"retained-v1",projectRef,reportId,sections})+"\n");
  return {projectRef,reportId,file,format:"retained-v1",fullReport:false};
}

/** The caller has resolved and authorised the original report in its project. No execution or archive lookup here. */
export async function exportStoredReport(report: Report, options: {
  registry: PluginRegistry; runsDir: string; reporters: string; log: Log;
}): Promise<ReportOutcome> {
  const kind: Kind = "cases" in report ? report.suite ? "suite" : report.workflow ? "workflow" : "collection"
    : isStressReportV2(report) ? "stress-plan" : "stress";
  const publish = prepareReports({ ...options, kind, exportOnly: true });
  return publish(report, options.log);
}

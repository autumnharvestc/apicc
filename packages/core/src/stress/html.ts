import type { ReadableStressReport, StressLatencyMetric, StressTimelineBucket, StressReportV2 } from "./reportV2.js";
import { presentEndpoints } from "./endpointReport.js";
export { presentEndpoints } from "./endpointReport.js";
import type { EvidencePreview, SafeExecutionEvidence } from "../report/types.js";
import { isStressReportV2, type StressComparison } from "./compare.js";
import { arrivalWindowMessages, stressArrivalWindowNotices } from "./arrivalWindow.js";
import type { StressHtmlPresentation, StressExecutionSummary, StressExecutionComparison } from './presentation.js';
import {stressProcessObservationText,stressContentionHintText} from './presentation.js';
export {stressProcessObservationText,stressContentionHintText,stressSafetyCodeText} from './presentation.js';
import { escapeHtml as esc, text as t, code, number as num, ms, percent, yesNo, notCollected, notApplicable as na, notComputable, table, fieldTable, wallTime } from "./htmlDisplay.js";

const heading = (zh: string, en: string) => `<h3>${t(zh, en)}</h3>`;
const note = (zh: string, en: string) => `<p class="note">${t(zh, en)}</p>`;
const rate = (n: number, iteration = false) => `${num(n)} ${iteration ? t("迭代/秒", "iterations/s") : t("请求/秒", "requests/s")}`;
function metric(v: ReadableStressReport["rps"] | undefined, iteration = false): string {
  return v === undefined ? notCollected() : typeof v === "number" ? rate(v, iteration) : v.availability === "available" ? rate(v.value, iteration) : code(v.reason);
}
type Latency = Exclude<ReadableStressReport["latency"], StressLatencyMetric>;
function latency(label: string, v: Latency | StressLatencyMetric | undefined): string[] {
  if (!v || "availability" in v && v.availability === "unavailable") return [label, v ? code(v.reason) : notCollected(), ...Array<string>(6).fill(na())];
  const value = "availability" in v ? v.value : v;
  return [label, ...(["min", "avg", "p50", "p90", "p95", "p99", "max"] as const).map(k => ms(value[k]))];
}
function preview(v: EvidencePreview | undefined): string {
  return !v ? notCollected() : `<pre class="payload">${esc(v.text)}</pre>${v.omitted ? note("内容已按输出策略省略", "Content omitted by output policy") : ""}${v.truncated ? note("预览已截断", "Preview truncated") : ""}`;
}
function independentLoad(report: StressReportV2, reasons: Record<NonNullable<StressReportV2["load"]["stopReason"]>, string>) {
  const details: string[] = [], timing: string[][] = [];
  const rows = report.scenarios!.map((row, i) => {
    const { schedule, target, keyFlow } = report.plan.scenarios![i]!;
    const phase = keyFlow && (keyFlow.action === "publish" ? t("创建", "Create") : keyFlow.action === "borrow" ? t("修改", "Update") : t("删除", "Delete"));
    const title = keyFlow ? num(keyFlow.phase) + " · " + phase + " · " + esc(row.name) + " · " + esc(keyFlow.variable) : esc(row.name);
    const { load, termination, delayMs, maxVus } = schedule!;
    const observed = row.observation!;
    const arrival = load.kind === "constant-arrival" || (load.kind === "stages" && load.executor === "arrival");
    const amount = (n: number) => arrival ? rate(n, true) : num(n) + " VU";
    function planned() {
      if (load.kind !== "stages") return amount(load.kind === "constant-vus" ? load.vus : load.rate);
      const values = [load.startTarget, ...load.stages.map(s => s.target)];
      if (values.every((v, i) => !i || v >= values[i - 1]!) || values.every((v, i) => !i || v <= values[i - 1]!))
        return num(load.startTarget) + " → " + amount(values.at(-1)!);
      return t("分阶段峰值", "Stage peak") + " " + amount(Math.max(...values));
    }
    const actual = observed.startOffsetMs === null ? t("未启动", "Not started")
      : arrival ? metric(observed.actualStartRate, true) : t("峰值", "Peak") + " " + amount(observed.peakActiveVus);
    const window = observed.startOffsetMs === null ? na() : ms(observed.startOffsetMs) + " – " + ms(observed.endOffsetMs!);
    const label = code(target.kind) + " · " + esc(row.targetLabel ?? (target.kind === "workflow" ? target.workflowId : target.caseId));
    const stages = load.kind === "stages" ? table([t("阶段", "Stage"), t("时长", "Duration"), t("目标负载", "Target load")],
      load.stages.map(stage => [esc(stage.id), ms(stage.durationMs), amount(stage.target)])) : "";
    const trend = table([t("窗口开始", "Window start"), t("窗口结束", "Window end"), t("活跃用户峰值", "Peak active VUs"),
      t("启动迭代", "Iteration starts"), t("迭代启动率", "Iteration start rate")], observed.trend.map(point =>
      [ms(point.startOffsetMs), ms(point.endOffsetMs), num(point.peakActiveVus) + " VU", num(point.started),
        point.endOffsetMs > point.startOffsetMs ? rate(point.started * 1000 / (point.endOffsetMs - point.startOffsetMs), true) : notComputable()]));
    details.push(`<details><summary>${esc(row.name)} · ${t("目标与实测窗口", "Target and measured windows")}</summary>
      <p>${label}</p>${fieldTable({ target, maxVus, ...(termination.durationMs || termination.maxIterations ? { termination } : {}) })}
      ${load.kind === "stages" ? `<p>${t("初始目标", "Initial target")} · ${amount(load.startTarget)}</p>` : ""}
      ${stages}${trend}</details>`);
    timing.push([esc(row.name), ms(delayMs), window, num(row.passed), num(row.aborted), num(observed.requests.completed), num(observed.requests.failed)]);
    return [title, planned(), actual, num(row.started), num(observed.requests.started), num(row.failed),
      num(observed.dropped), row.latency.availability === "available" ? ms(row.latency.value.p95) : code(row.latency.reason),
      observed.poolEmpty ? t("可用 Key 已耗尽", "No available keys") : reasons[observed.stopReason]];
  });
  return note("时间从正式测量开始计算。实际负载显示活跃用户峰值或发压窗口内的平均迭代启动率。请求数按已启动的协议请求统计。",
    "Offsets start at measurement. Actual load shows peak active VUs or average iteration starts during the launch window. Request counts cover started protocol requests.")
    + '<div class="scenario-load">'
    + table([t("场景名称", "Scenario"), t("计划负载", "Planned load"), t("实际负载", "Actual load"), t("迭代数", "Iterations"),
      t("请求数", "Requests"), t("失败迭代", "Failed iterations"), t("丢弃迭代", "Dropped"),
      t("迭代 P95", "Iteration P95"), t("停止原因", "Stop reason")], rows)
    + heading("发压时间与请求", "Launch times and requests")
    + table([t("场景名称", "Scenario"), t("延迟启动", "Start delay"), t("发压窗口", "Launch window"),
      t("通过迭代", "Passed iterations"), t("中止迭代", "Aborted iterations"),
      t("已完成请求", "Completed requests"), t("失败请求", "Failed requests")], timing) + details.join("") + "</div>";
}
function evidence(e: SafeExecutionEvidence, index: number): string {
  return `<details class="evidence"><summary>${t("样本", "Sample")} ${index + 1} · VU ${esc(e.identity.vuId ?? "—")} · ${t("迭代", "Iteration")} ${esc(e.identity.iterationId ?? "—")} · ${code(e.state)}</summary>${fieldTable(e.identity)}
  <p>${t("样本截断", "Sample truncated")}: ${yesNo(e.truncated)} · ${t("脚本诊断", "Script diagnostics")}: ${code(e.scriptDiagnostics)}</p>
  ${e.timings ? table([t("请求耗时", "Request duration"), t("脚本耗时", "Script duration"), t("迭代耗时", "Iteration duration")], [[ms(e.timings.requestMs), ms(e.timings.scriptMs), ms(e.timings.iterationMs)]]) : ""}
  ${heading("请求", "Request")}${e.request ? `<p>${esc(e.request.protocol)} ${esc(e.request.method ?? "")}</p>${preview(e.request.url)}${heading("请求头", "Request headers")}${preview(e.request.headers)}${heading("请求正文", "Request body")}${preview(e.request.body)}` : `<p>${notCollected()}</p>`}
  ${heading("响应", "Response")}${e.response ? `<p>HTTP ${e.response.status}</p>${heading("响应头", "Response headers")}${preview(e.response.headers)}${heading("响应正文", "Response body")}${preview(e.response.body)}` : `<p>${notCollected()}</p>`}${e.bodyUnavailable ? note("响应正文不可用", "Response body unavailable") : ""}
  ${heading("断言", "Assertions")}${table(["ID", t("操作", "Operator"), t("选择器", "Selector"), t("结果", "Result"), t("诊断码", "Diagnostic code"), t("说明", "Message"), t("实际值", "Actual"), t("期望值", "Expected"), t("差异路径", "Difference path"), t("模式路径", "Schema path")], (e.assertions ?? []).map(a => [preview(a.id), preview(a.op), preview(a.selector), code(a.pass ? "passed" : "failed"), preview(a.code), preview(a.message), preview(a.actual), preview(a.expected), preview(a.differencePath), preview(a.schemaPath)]))}
  ${heading("提取结果", "Extractions")}${table(["ID", t("名称", "Name"), t("选择器", "Selector"), t("状态", "State"), t("诊断码", "Diagnostic code"), t("已发布", "Published"), t("敏感值", "Sensitive"), t("值", "Value"), t("说明", "Message")], (e.extractions ?? []).map(a => [preview(a.id), preview(a.name), preview(a.selector), code(a.status), preview(a.code), yesNo(a.published), yesNo(a.sensitive), preview(a.value), preview(a.message)]))}</details>`;
}
function executionBody(value:StressExecutionSummary):string {
  const rows=[
    [t('执行位置','Execution location'),t(value.location==='local'?'本机':'代理',value.location==='local'?'Local':'Agent')],
    [t('执行器','Executor'),esc(value.executorName||value.executorId)],
    [t('工作进程','Workers'),`${value.workerCount} worker`],
    [t('执行进程预算','Execution process budget'),`${value.processBudget} ${t('执行进程','execution processes')}`],
    [t('实际进程数','Observed process count'),t(stressProcessObservationText(value.processObservation,'zh-CN'),stressProcessObservationText(value.processObservation,'en'))],
    [t('实际 Core VU 限制','Effective Core VU limit'),value.limits?`${value.limits.maxVus} VU`:notCollected()],
    [t('实际 Core 请求并发限制','Effective Core request concurrency'),value.limits?`${value.limits.requestConcurrency} ${t('请求','requests')}`:notCollected()],
    [t('实际 Core 请求速率限制','Effective Core request RPS limit'),value.limits?.maxRps===undefined?notCollected():value.limits.maxRps===null?t('未设置请求速率上限','No request RPS limit'):rate(value.limits.maxRps)],
    [t('本次限制的来源','Recorded limit sources'),t('未采集；当前准入上界不代表本次 Core 最终来源','Not collected; current admission bounds do not prove recorded Core limit sources')],
  ];
  const runtime=value.runtime;
  const fingerprint=(label:string,v:string)=>`<details><summary>${label} · ${esc(v.length>12?`${v.slice(0,8)}…${v.slice(-4)}`:v)}</summary><code class="fingerprint-full">${esc(v)}</code></details>`;
  const vector=(v:NonNullable<StressExecutionSummary['reservation']>)=>[`${v.jobs} ${t('任务','jobs')}`,`${v.processes} ${t('执行进程','execution processes')}`,`${v.vus} VU`,`${v.requestConcurrency} ${t('请求','requests')}`,rate(v.maxRps),`${num(v.metricMemoryBytes/1048576)} MiB`];
  return `${table([t('项目','Field'),t('记录值','Recorded value')],rows)}${note('拓扑与资源预留是预算，不是实际观测；数值内存预算不是 RSS 硬上限。','Topology and reservations are budgets, not observations. Numeric memory is not an RSS hard limit.')}${value.reservation?table([t('预留向量','Reservation vector'),t('任务','Jobs'),t('执行进程','Execution processes'),'VU',t('请求并发','Request concurrency'),t('请求速率','Request RPS'),t('数值内存','Numeric memory')],[...(value.requestedReservation?[[t('本次声明','Requested'),...vector(value.requestedReservation)]]:[]),[t('生效预留','Effective reservation'),...vector(value.reservation)]]):note('未采集代理预留；本机不补造代理容量。','Agent reservations not collected; local execution does not invent agent capacity.')}
  <p>Node ${esc(runtime.nodeVersion)} · V8 ${esc(runtime.v8Version)}</p>${fingerprint('Core',runtime.coreBuildId)}${fingerprint(t('脚本 API','Script API'),runtime.scriptApiId)}${fingerprint(t('兼容身份','Compatibility identity'),runtime.runtimeCompatibilityId)}${value.status?table([t('准备状态','Preparation state'),t('执行状态','Execution state'),t('上传状态','Upload state')],[[code(value.status.preparation),code(value.status.execution),code(value.status.upload)]]):''}${value.contentionHints?.length?`<ul>${value.contentionHints.map(hint=>`<li>${t(stressContentionHintText(hint,'zh-CN'),stressContentionHintText(hint,'en'))}</li>`).join('')}</ul>`:''}`;
}
function stressNodeTable(report: StressReportV2) {
  const names = new Map(report.nodeLabels?.map(row => [row.key, row]));
  return table([t("工作流 / 节点", "Workflow / node"), t("访问", "Visits"), t("通过", "Passed"), t("失败", "Failed"),
    t("中止", "Aborted"), t("跳过", "Skipped"), t("合格请求/失败", "Eligible / failed requests"), t("请求 p95", "Request p95"), t("节点 p95", "Node p95")],
  report.nodes.map(row => {
    const label = names.get(row.key);
    const root = !report.scenarios && report.target.kind === "workflow" && report.target.workflowId === row.workflowId;
    const workflow = label?.workflow || (root && report.targetLabel);
    const title = label?.node ? esc(label.node) : label ? t("步骤 " + label.step, "Step " + label.step) : t("未记录节点名称", "Node name not recorded");
    const path = row.other ? t("其他节点", "Other nodes") :
      `<strong>${workflow ? esc(workflow) + " / " : ""}${title}</strong><details><summary>${t("工作流 ID / 节点 ID", "Workflow ID / Node ID")}</summary><code>${esc(row.workflowId ?? "")} / ${esc(row.nodeId ?? "")}</code></details>`;
    return [path, num(row.visits), num(row.passed), num(row.failed), num(row.aborted), num(row.skipped),
      `${row.requests.eligibleCompleted} / ${row.requests.failed}`, row.requestLatency.availability === "available" ? ms(row.requestLatency.value.p95) : code(row.requestLatency.reason),
      row.nodeLatency.availability === "available" ? ms(row.nodeLatency.value.p95) : code(row.nodeLatency.reason)];
  }));
}
function comparisonSources(sources: StressComparison["sources"]) {
  if (!sources) return "";
  return table([t("报告", "Report"), t("运行号或归档", "Run ID or archive"), t("开始时间（导出端时区）", "Start time (export time zone)"), t("执行位置", "Execution location")],
    ([sources.base, sources.candidate]).map((source, index) => [index ? t("候选", "Candidate") : t("基线", "Baseline"),
      (esc(source.runId ?? source.file ?? "") || notCollected()) + (source.planId ? "<br>" + t("计划 ID", "Plan ID") + " · " + esc(source.planId) + " · " + esc(source.planRevision ?? "") : ""), wallTime(source.startedAt),
      source.location === "agent" ? t("代理", "Agent") + (source.executorId ? " · " + esc(source.executorId) : "") :
        source.location === "local" ? t("本机", "Local") : notCollected()]));
}
function comparisonBody(value?: StressComparison, execution: StressExecutionComparison = {directlyComparable:false,reasons:['metadata']}): string {
  if (!value || value.sameRun) return `<p>${t("未选择基线", "No baseline selected.")}</p>`;
  const names: Record<string, string> = { rps: t("请求吞吐率", "Request RPS"), p95Ms: t("请求 p95", "Request p95"), errorRate: t("请求错误率", "Request error rate"), iterationsCompleted: t("已完成逻辑迭代", "Completed iterations"), iterationP95Ms: t("迭代 p95", "Iteration p95"), dropped: t("丢弃迭代槽", "Dropped iteration slots") };
  const format = (key: string, n: number | null) => n === null ? notComputable() : key.endsWith("Ms") ? ms(n) : key === "errorRate" ? percent(n) : key === "rps" ? rate(n) : num(n);
  const reasons = execution?.reasons ?? [];
  const namesByReason:Record<string,readonly [string,string]>={location:['执行位置不同','Different execution location'],executor:['执行器不同','Different executor'],workers:['工作进程或拓扑预算不同','Different workers or process budget'],runtime:['运行身份不同','Different runtime identity'],resources:['资源限制/预留不同或未采集','Resource limits/reservations differ or were not collected'],metadata:['执行元数据未采集，不能直接比较','Execution metadata not collected; not directly comparable'],'report-unavailable':['报告不可用，无法比较','Report unavailable; cannot compare']};
  return `<p>${value.directlyComparable && execution?.directlyComparable !== false ? t("记录的配置可直接比较", "Comparable recorded configuration") : t("配置不可直接比较", "Not directly comparable")}</p>${reasons.length?`<ul>${reasons.map(reason=>`<li>${t(...namesByReason[reason]!)}</li>`).join('')}</ul>`:''}${note("变化量为候选减基线，按原值计算；缺失或零基线时相对变化不可计算，不补零。", "Changes are candidate minus baseline, using unrounded values. Missing or zero baselines have no relative difference.")}
  ${comparisonSources(value.sources)}
  ${table([t("指标", "Metric"), t("基线", "Baseline"), t("候选", "Candidate"), t("变化量", "Absolute change"), t("相对变化", "Relative change %")], Object.entries(value.metrics).map(([key, n]) => [names[key] ?? esc(key), format(key, n.base), format(key, n.candidate), key === "errorRate" && n.absolute !== null ? num(n.absolute * 100) + " " + t("个百分点", "pp") : format(key, n.absolute), n.relative === null ? notComputable() : percent(n.relative)]))}
  ${heading("配置差异", "Configuration differences")}<ul>${value.mismatches.length ? value.mismatches.map(n => `<li>${n === "load" ? t("负载配置不同", "Different load configuration") : code(n)}</li>`).join("") : `<li>${t("未发现已比较字段差异", "No differences in compared fields")}</li>`}</ul>
  ${value.notices.length ? `${heading("比较说明", "Comparison notices")}<ul>${value.notices.map(n => `<li>${code(n)}</li>`).join("")}</ul>` : ""}`;
}
function chart(buckets: StressTimelineBucket[], kind: "rps" | "p95"): string {
  const label = kind === "rps" ? t("请求吞吐率（请求/秒）", "Request throughput (requests/s)") : t("请求 p95（ms）", "Request p95 (ms)");
  const points = buckets.map(b => ({ start: b.startOffsetMs, end: b.endOffsetMs, value: kind === "rps" ? b.rps.availability === "available" ? b.rps.value : null : b.latency.availability === "available" ? b.latency.value.p95 : null }));
  if (!points.some(p => p.value !== null)) return `<div class="chart"><h3>${label}</h3><p>${t("没有可用的时间桶数据", "No available time-bucket data")}</p></div>`;
  const max = Math.max(1, ...points.map(p => p.value ?? 0)), end = Math.max(1, ...points.map(p => p.end));
  const colour = kind === "rps" ? "#3468c0" : "#bc641e";
  const position = (p: typeof points[number]) => `${60 + (p.start / end + p.end / end) / 2 * 680},${170 - p.value! / max * 130}`;
  const paths: string[] = []; let group: string[] = [], previousEnd: number | undefined;
  const flush = () => { if (group.length > 1) paths.push(group.join(" ")); group = []; };
  for (const p of points) {
    if (p.value === null) { flush(); continue; }
    if (group.length && previousEnd !== p.start) flush();
    group.push(position(p)); previousEnd = p.end;
  }
  flush();
  return `<figure class="chart"><figcaption>${label} · ${t("● 桶内统计；仅连接相邻有效桶", "● Bucket statistics; adjacent available buckets only")}</figcaption><svg role="img" viewBox="0 0 800 220"><title>${kind === "rps" ? "RPS" : "p95 (ms)"}</title><path d="M60 30 V170 H750" fill="none" stroke="#52627c"/><path d="M60 105 H750 M60 40 H750" stroke="#d4ddeb" stroke-dasharray="4 4"/>
  <text x="52" y="174" text-anchor="end">0</text><text x="52" y="109" text-anchor="end">${num(max / 2)}</text><text x="52" y="44" text-anchor="end">${num(max)}</text><text x="60" y="192">0</text><text x="400" y="192" text-anchor="middle">${num(end / 2000)}</text><text x="750" y="192" text-anchor="end">${num(end / 1000)}</text><text x="400" y="214" text-anchor="middle" data-zh="距运行开始的时间（秒）" data-en="Time since run start (seconds)">距运行开始的时间（秒）</text>
  ${paths.map(p => `<polyline points="${p}" fill="none" stroke="${colour}" stroke-width="2"/>`).join("")}${points.map(p => p.value === null ? "" : `<circle cx="${position(p).split(",")[0]}" cy="${position(p).split(",")[1]}" r="4" fill="${colour}"><title>${num(p.start)}–${num(p.end)} ms: ${num(p.value)} ${kind === "rps" ? "requests/s" : "ms"}</title></circle>`).join("")}</svg></figure>`;
}

function endpointBody(report: ReadableStressReport) {
  const view = presentEndpoints(report.endpoints, t, code, esc);
  if (!view.items.length) return `<p>${view.empty}</p>`;
  const identity = (value: string) => value ? `<small>${value}</small>` : "";
  const summary = table(view.headers, view.items.map(item => [item.name + identity(item.identity), ...item.metrics]));
  const errors = view.items.filter(item => item.errors.length || item.warning).map(item => {
    const reason = item.errors.length ? " · " + item.errors[0]!.slice(0, 2).join(" · ") : "";
    const detail = item.errors.length ? table(view.errorHeaders, item.errors) : "";
    return `<details><summary>${view.details} · ${item.name}${reason}${identity(item.identity)}${identity(item.warning)}</summary>${detail}</details>`;
  }).join("");
  return `<p class="note">${view.hint}</p>${summary}${errors}`;
}

const logLabels = {
  log: ["日志", "Log"], info: ["信息", "Info"], warn: ["警告", "Warning"], error: ["错误", "Error"], debug: ["调试", "Debug"],
  pre: ["前置脚本", "Pre-request script"], post: ["后置脚本", "Post-response script"], extraction: ["提取", "Extraction"],
  network: ["网络", "Network"], request: ["请求", "Request"], script: ["脚本", "Script"],
  module: ["模块", "Module"], folder: ["文件夹", "Folder"],
  "script-start": ["开始执行脚本", "Script started"], "script-failed": ["脚本执行失败", "Script failed"],
  extracted: ["已提取并发布", "Extracted and published"], "not-extracted": ["未发布", "Not published"],
  direct: ["直连", "Direct connection"], proxy: ["通过代理连接", "Proxy connection"], redirect: ["跟随重定向", "Following redirect"],
  response: ["收到响应", "Response received"], "network-failed": ["网络请求失败", "Network request failed"],
  "tls-verified": ["证书校验已开启", "Certificate verification enabled"], "tls-unverified": ["证书校验已关闭", "Certificate verification disabled"],
  connected: ["连接已建立", "Connection established"], "too-large": ["消息过大，已省略", "Message too large to display"],
  unavailable: ["无法格式化消息", "Could not format message"],
} as const;
function logLabel(key: keyof typeof logLabels): string {
  const [zh, en] = logLabels[key];
  return t(zh, en);
}
function consoleBody(report: StressReportV2): string {
  const logs = report.consoleSamples;
  if (!logs) return notCollected();
  const privacy = report.plan.scenarios?.[0]?.keyFlow
    ? note("为保护共享 Key，仅保留系统事件，已隐藏业务消息。", "Only system events are retained. Business messages are hidden to protect shared keys.") : "";
  const summary = note(`每个进程及整份报告各最多 ${logs.limit} 组，保留 ${logs.samples.length} 组，未保留 ${logs.omitted} 组。`,
    `Up to ${logs.limit} groups per process and report. ${logs.samples.length} retained, ${logs.omitted} omitted.`);
  return privacy + summary + logs.samples.map((sample, i) => {
    const context = [
      sample.scenario === undefined ? "" : esc(report.scenarios?.[sample.scenario]?.name),
      report.load.trial && sample.phase === "measurement" ? "" : code(sample.phase),
      sample.vuId && "VU " + esc(sample.vuId), sample.iterationId && t("迭代", "Iteration") + " " + esc(sample.iterationId),
      sample.nodeId && esc(sample.workflowId) + " / " + esc(sample.nodeId), sample.attempt && t("尝试", "Attempt") + " " + num(sample.attempt),
      sample.caseId ? code("case") + " " + (sample.caseName ? esc(sample.caseName) + " (" + esc(sample.caseId) + ")" : esc(sample.caseId)) : t("容器脚本", "Container script"),
      sample.status === "failed" && t("日志采集失败", "Log capture failed"), sample.status === "omitted" && t("日志已省略", "Logs omitted"),
      sample.omitted && t(`已省略 ${sample.omitted} 条日志`, `${sample.omitted} entries omitted`),
    ].filter(Boolean).join(" · ");
    return `<details${i === 0 ? " open" : ""}><summary>${context}</summary>` +
      table([t("时间", "Time"), t("级别", "Level"), t("来源", "Source"), t("消息", "Message")], sample.entries.map(entry => [
        entry.at ? wallTime(Date.parse(entry.at)) : notCollected(), logLabel(entry.level),
        (entry.scope ? logLabel(entry.scope) + " · " : "") + (entry.source ? logLabel(entry.source) : notCollected()) + (entry.rowIndex === undefined ? "" : " · " + t("数据行", "Row") + " " + num(entry.rowIndex + 1)),
        [entry.code && logLabel(entry.code), esc(entry.message), entry.truncated && t("已截断", "Truncated")].filter(Boolean).join(" · "),
      ])) + "</details>";
  }).join("");
}

/** One safe DOM; business values are escaped and only fixed local code is executable. */
export function renderStressHtml(report: ReadableStressReport, comparison?: StressComparison, presentation?: StressHtmlPresentation): string {
  const v2 = isStressReportV2(report), status = v2 ? report.verdict.status : report.incomplete ? "incomplete" : report.verdict ? report.verdict.passed ? "passed" : "failed" : "legacy";
  const integrity = v2 ? Object.values(report.completeness).every(p => p.complete) ? t("完整", "Complete") : code("incomplete") : t("完整性：未采集", "Integrity: not collected");
  const eligible = v2 ? report.requests.eligibleCompleted : report.eligibleCompletedAttempts ?? report.measurementWindow?.eligibleCompletedAttempts ?? (report.totalRequests === 0 ? 0 : undefined);
  const failed = v2 ? report.requests.failed : report.eligibleFailureCounts ? Object.entries(report.eligibleFailureCounts).reduce((sum, [key, n]) => sum + (key === "aborted" ? 0 : n), 0) : undefined;
  const sections: { id: string; title: string; body: string }[] = [];
  const add = (id: string, zh: string, en: string, body: string) => sections.push({ id, title: t(zh, en), body });
  const pair = (rows: string[][]) => table([t("项目", "Field"), t("记录值", "Recorded value")], rows);
  add("summary", "运行摘要", "Summary", `<p class="verdict" data-status="${status}">${code(status)}</p><p>${t("完整性", "Integrity")}: ${integrity}</p>${pair([[t("请求吞吐率", "Request RPS"), eligible === 0 ? code("no-data") : metric(report.rps)], [t("请求错误率", "Request error rate"), eligible === undefined || failed === undefined ? notCollected() : eligible === 0 ? code("no-data") : percent(failed / eligible)], [t("报告统计时长", "Report duration"), ms(report.durationMs)], [t("开始时间（导出端时区）", "Start time (export time zone)"), wallTime(report.startedAt)], [t("结束时间（导出端时区）", "End time (export time zone)"), wallTime(report.finishedAt)]])}
  ${v2 ? `${note("逻辑迭代、用例行、协议请求和 HTTP hop 是不同总体。已恢复失败仍计入请求失败；正式顶层仅统计 measurement/drain。", "Iterations, case rows, protocol requests and HTTP hops are different populations. Recovered failures remain request failures. Formal top-level metrics cover measurement/drain only.")}${table([t("统计总体", "Population"), t("总数/启动", "Total / started"), t("已完成", "Completed"), t("通过/合格", "Passed / eligible"), t("失败", "Failed"), t("中止", "Aborted"), t("丢弃", "Dropped")], [
    [t("逻辑迭代", "Iterations"), String(report.iterations.started), String(report.iterations.completed), String(report.iterations.passed), String(report.iterations.failed), String(report.iterations.aborted), String(report.iterations.dropped)],
    [t("用例行", "Case rows"), String(report.caseRows.total), na(), String(report.caseRows.ok), String(report.caseRows.failed), na(), na()],
    [t("协议请求", "Requests"), String(report.requests.started), String(report.requests.completed), String(report.requests.eligibleCompleted), String(report.requests.failed), na(), na()],
    [t("HTTP 交换（hop）", "HTTP exchanges (hops)"), String(report.httpExchanges.started), String(report.httpExchanges.completed), na(), na(), na(), na()],
  ])}${table([t("完整性维度", "Integrity component"), t("完整", "Complete"), t("原因", "Reasons")], Object.entries(report.completeness).map(([key, p]) => [code(key), yesNo(p.complete), p.reasons.length ? p.reasons.map(code).join(" · ") : t("无", "None")]))}` : `${note("历史记录未采集 F6 迭代/负载/三维完整性，不能由旧 passed 或 incomplete=false 推断完整。", "Historical reports did not collect F6 iteration/load/integrity metrics. Legacy passed or incomplete=false does not prove completeness.")}<p>${t(`旧版不完整标记：${report.incomplete === undefined ? "未记录" : report.incomplete}`, `Legacy incomplete flag: ${report.incomplete === undefined ? "not recorded" : report.incomplete}`)}</p>${table([t("用例行", "Case rows"), t("通过", "Passed"), t("失败", "Failed")], [[String(report.totalRequests), String(report.ok), String(report.failed)]])}`}
  ${report.verdict?.violations.length ? `${heading("阈值与完整性结论", "Threshold and integrity violations")}${table([t("指标", "Metric"), t("实际", "Actual"), t("阈值", "Expected")], report.verdict.violations.map(v => [code(v.metric), v.metric.endsWith("Rate") ? percent(v.actual) : v.metric === "p95" ? ms(v.actual) : num(v.actual), v.metric.endsWith("Rate") ? percent(v.expected) : v.metric === "p95" ? ms(v.expected) : num(v.expected)]))}` : ""}`);
  if (v2) {
    const reasons = {
      "data-exhausted": code("data-exhausted"),
      "auto-stop": t("保护性停发", "Automatic stop"), "iteration-budget": t("达到迭代上限", "Iteration limit reached"), duration: t("达到计划时长", "Duration reached"),
      user: t("手动停止", "Stopped by user"), "root-abort": t("任务取消", "Cancelled"),
      "drain-timeout": t("排空超时", "Drain timeout"), "setup-failed": t("准备失败", "Setup failed"),
      "execution-failed": t("执行失败", "Execution failed"),
    };
    if (report.plan.scenarios?.[0]?.schedule) {
      const pool = report.load.keyPool;
      if (pool) add("key-pool", "Key 池", "Key pool", table(
        [t("成功入池", "Published"), t("重复", "Duplicates"), t("创建或提取失败", "Rejected"), t("已删除", "Deleted"), t("已隔离", "Quarantined"), t("可用剩余", "Available"), t("未清理（仅入池）", "Not cleaned up (published only)")],
        [[pool.published, pool.duplicates, pool.rejected, pool.consumed, pool.quarantined, pool.remaining, pool.remaining + pool.quarantined].map(value => num(value))]));
      add("scenarios", pool ? "分阶段负载" : "独立负载", pool ? "Phased load" : "Independent load", independentLoad(report, reasons));
    } else if (report.scenarios && report.plan.scenarios) {
      const definitions = report.plan.scenarios;
      add("scenarios", "混合场景", "Mixed scenarios",
        note("实际占比按正式测量期间启动的迭代计算。迭代时延含中止的迭代。", "Shares use iteration starts during measurement. Latencies include aborted iterations.") +
        table([t("场景名称", "Scenario name"), t("执行目标", "Target"), t("权重", "Weight"), t("实际启动占比", "Actual share of starts"),
          t("启动", "Started"), t("成功", "Passed"), t("失败", "Failed"), t("中止", "Aborted"), t("迭代 P95", "Iteration P95")],
        report.scenarios.map((row, index) => {
          const { weight, target } = definitions[index]!;
          const kind = target.kind === "workflow" ? t("工作流", "Workflow") : t("用例", "Case");
          const label = kind + " · " + esc(row.targetLabel ?? (target.kind === "workflow" ? target.workflowId : target.caseId));
          return [esc(row.name), label, String(weight), report.iterations.started ? percent(row.started / report.iterations.started) : code("no-data"),
            String(row.started), String(row.passed), String(row.failed), String(row.aborted), row.latency.availability === "available" ? ms(row.latency.value.p95) : code(row.latency.reason)];
        })) + definitions.map(s => `<details><summary>${esc(s.name)} · ${t("目标详情", "Target details")}</summary>${fieldTable(s.target)}</details>`).join(""));
    }
    const load = report.load;
    const early = (load.launchStopReason ?? load.stopReason) === "iteration-budget" && load.plannedDurationMs !== null && load.measurementDurationMs < load.plannedDurationMs;
    add("activity", "实际发压", "Observed load", pair([
      [t("运行类型", "Run type"), load.trial ? t("单次试跑", "Trial run") : t("压测", "Load test")],
      [t("已保存计划 ID / 版本", "Saved plan ID / revision"), report.recordedPlan ? esc(report.recordedPlan.id) + " / " + esc(report.recordedPlan.revision) : notCollected()],
      [t("结束原因", "Stop reason"), load.stopReason ? reasons[load.stopReason] : notCollected()],
      ...(!report.plan.scenarios?.[0]?.schedule ? [[t("最大逻辑迭代数", "Maximum logical iterations"),
        report.plan.termination.maxIterations === undefined ? t("未设置迭代上限", "No iteration limit") : num(report.plan.termination.maxIterations)]] : []),
      [t("已调度槽数（启动和丢弃）", "Scheduled slots (started + dropped)"), num(report.iterations.planned)],
      [t("发压时长", "Launch window"), ms(load.measurementDurationMs)],
      [t("计划时长", "Planned duration"), load.plannedDurationMs === null ? na() : ms(load.plannedDurationMs)],
      [t("活跃用户峰值", "Peak active VUs"), load.peakActiveVus === undefined ? notCollected() : String(load.peakActiveVus)],
      [t("在途请求峰值", "Peak in-flight requests"), load.peakInFlightRequests === undefined ? notCollected() : String(load.peakInFlightRequests)],
    ]) + (early ? note("迭代上限触发，发压提前结束，未覆盖完整计划时长。", "The iteration limit ended the run early. The planned duration was not covered.") : ""));
    const allocation = report.plan.dataAllocation, usage = load.dataAllocation;
    if (allocation && usage) add("allocation", "用例数据分配", "Case data allocation", pair([
      [t("分配方式", "Allocation"), allocation.mode === "global" ? t("跨 VU 逐次分配", "Sequential across VUs") : t("每个 VU 固定一行", "Fixed row per VU")],
      [t("数据耗尽时", "On exhaustion"), allocation.exhaustion === "stop" ? t("停止发压", "Stop launching") : t("循环复用", "Cycle rows")],
      [t("已用行数 / 可用行数", "Distinct / available rows"), `${usage.distinctRows} / ${usage.availableRows}`],
      [t("预热分配次数", "Warmup assignments"), num(usage.warmupAssignments)],
      [t("正式分配次数", "Measurement assignments"), num(usage.measurementAssignments)],
      ...(usage.exhaustedAt ? [[t("数据耗尽位置", "Data exhausted during"), code(usage.exhaustedAt.phase) +
        (usage.exhaustedAt.scenario === undefined ? "" : " · " + esc(report.plan.scenarios?.[usage.exhaustedAt.scenario]?.name))]] : []),
    ]));
    const policy = report.plan.stopPolicy, hit = load.protection;
    if (policy || hit) {
      const rows: string[][] = [];
      if (policy) {
        rows.push([t("观察窗口", "Window"), ms(policy.windowSeconds * 1000)],
          [t("每窗最少样本", "Minimum samples per window"), num(policy.minSamples)]);
        if (policy.maxFailureRate !== undefined) rows.push([t("迭代失败率上限", "Iteration failure rate limit"), percent(policy.maxFailureRate)]);
        if (policy.maxP95Ms !== undefined) rows.push([t("迭代 P95 上限", "Iteration P95 limit"), ms(policy.maxP95Ms)]);
        if (policy.maxDropRate !== undefined) rows.push([t("到达丢弃率上限", "Dropped slot rate limit"), percent(policy.maxDropRate)]);
        if (policy.maxCpuPercent !== undefined) rows.push([t("协调进程 CPU 上限", "Coordinator CPU limit"), num(policy.maxCpuPercent) + "%"]);
      }
      rows.push([t("连续窗口数", "Consecutive windows"), num((hit ?? policy)!.consecutiveWindows)]);
      if (hit) {
        const causes = { "iteration-failure": t("迭代失败率", "Iteration failure rate"), "iteration-p95": t("迭代 P95", "Iteration P95"),
          "dropped": t("到达丢弃率", "Dropped slot rate"), "coordinator-cpu": t("协调进程 CPU", "Coordinator CPU") };
        const cpu = hit.reason === "coordinator-cpu", latency = hit.reason === "iteration-p95";
        rows.push([t("触发条件", "Trigger"), causes[hit.reason]],
          [t("阈值", "Limit"), cpu ? num(hit.limit) + "%" : latency ? ms(hit.limit) : percent(hit.limit)],
          [latency ? t("超时长占比", "Share over latency limit") : t("最后窗口实测", "Last observed window"), cpu ? num(hit.observed) + "%" : percent(hit.observed)],
          [t("最后窗口时长", "Last window duration"), ms(hit.elapsedMs)]);
        if (!cpu) rows.push([t("最后窗口样本数", "Last window samples"), num(hit.samples)]);
      }
      add("protection", "自动停发", "Automatic stop", pair(rows));
    }
    const notices = stressArrivalWindowNotices(report);
    if (notices.length) add("arrival", "到达率窗口资格", "Arrival window qualification", notices.map(n => {
      const labels = n.scenarioNames ? `<strong>${n.scenarioNames.map(esc).join(" / ")}</strong> · ` : "";
      const zh = n.code === "quantization" ? "计划槽少于20个，量化/样本不足；本窗口不能验证5%的启动率精度。" : "窗口不完整、已丢弃或饱和；本窗口不能验证5%的启动率精度。";
      return `<p>${labels}${t(zh, arrivalWindowMessages[n.code])}</p>`;
    }).join(""));
  }
  add("configuration", "配置与负载", "Configuration", v2 ? `${fieldTable({ projectId: report.projectId, definitionRevision: report.definitionRevision, environmentFingerprint: report.environmentFingerprint, runId: report.runId, ...(report.targetLabel ? { targetLabel: report.targetLabel } : {}), ...(report.scenarios ? {} : { target: report.target }) })}<p>${t("环境", "Environment")}: ${report.environmentId === null ? t("未选择环境，仍使用项目与集合配置", "No environment selected. Project and collection settings still apply.") : esc(report.environmentId)}</p>${fieldTable({ dataIdentity: report.dataIdentity, ...(report.plan.scenarios?.[0]?.schedule ? {} : { load: report.plan.load, termination: report.plan.termination }), maxVus: report.plan.maxVus, warmupMs: report.plan.warmupMs, thinkTimeMs: report.plan.thinkTimeMs, pacingMs: report.plan.pacingMs, gracefulStopMs: report.plan.gracefulStopMs, maxRequestConcurrency: report.plan.maxRequestConcurrency, maxRps: report.plan.maxRps, connectionMode: report.plan.connectionMode, dataPolicy: report.plan.dataPolicy })}
  ${heading("实际负载与限制", "Actual load and limits")}${pair([[t("正式测量窗口", "Measurement window"), ms(report.load.measurementDurationMs)], [t("排空窗口", "Drain window"), ms(report.load.drainDurationMs)], [t("策略等待", "Policy waiting"), ms(report.load.policyLimitedMs)], [t("资源饱和", "Resource saturated"), yesNo(report.load.saturated)], [t("实际请求并发上限", "Effective request concurrency"), String(report.load.maxRequestConcurrency)], [t("计划窗口", "Planned window"), report.load.plannedDurationMs === null ? t("无固定时长（迭代预算）", "No fixed duration (iteration budget)") : ms(report.load.plannedDurationMs)], ...(report.plan.scenarios?.[0]?.schedule ? [] : [[t("目标迭代启动率", "Target iteration start rate"), report.load.targetArrivalRate ? metric(report.load.targetArrivalRate, true) : na()], [t("实际迭代启动率", "Actual iteration start rate"), report.load.actualStartRate ? metric(report.load.actualStartRate, true) : na()]])])}${fieldTable({ requestedMaxRequestConcurrency: report.load.requestedMaxRequestConcurrency, requestedMaxRps: report.load.requestedMaxRps, effectiveMaxRps: report.load.effectiveMaxRps })}
  ${heading("生命周期配置", "Lifecycle configuration")}${report.plan.lifecycle ? fieldTable(report.plan.lifecycle) : `<p>${t("未配置生命周期步骤", "No lifecycle steps configured")}</p>`}${heading("阈值", "Thresholds")}${report.plan.thresholds ? fieldTable(report.plan.thresholds) : `<p>${t("未配置显式阈值", "No explicit thresholds configured")}</p>`}` : fieldTable({ projectId: report.projectId, concurrency: report.concurrency, connectionMode: report.connectionMode }));
  if(presentation?.execution)add('execution','执行位置与资源','Execution location and resources',executionBody(presentation.execution));
  add("comparison", "基线比较", "Comparison", comparisonBody(comparison,presentation?.comparison));
  const stats = report.statistics;
  add("statistics", "统计与时延", "Statistics", `${note("精度说明保守覆盖全部分布。上下溢出数是单条统计序列的最大值，不是请求总数。", "Precision applies conservatively across all distributions. Underflow/overflow are the maximum count in any single statistical series, not request counts.")}${stats ? table([t("方法", "Method"), t("精确标记", "Exact flag"), t("相对误差参数", "Relative error parameter"), t("最小分辨率", "Minimum resolution"), t("最大序列下溢", "Maximum series underflow"), t("最大序列上溢", "Maximum series overflow")], [[code(stats.method), yesNo(stats.exact), percent(stats.relativeError), ms(stats.minValueMs), String(stats.underflow), String(stats.overflow)]]) : `<p>${notCollected()}</p>`}${stats?.overflow ? note("存在上溢，误差参数不是全范围误差保证。", "Overflow exists; the error parameter is not a full-range guarantee.") : ""}${stats?.underflow ? note("存在低于最小分辨率的样本，相对误差保证不覆盖这些样本。", "Underflow samples are below minimum resolution and outside the relative error guarantee.") : ""}
  ${table([t("时延分布", "Latency distribution"), t("最小值（ms）", "Minimum (ms)"), t("平均值（ms）", "Average (ms)"), "p50 (ms)", "p90 (ms)", "p95 (ms)", "p99 (ms)", t("最大值（ms）", "Maximum (ms)")], [latency(t("请求时延", "Request latency"), eligible === 0 ? { availability: "unavailable", reason: "no-data" } : report.latency), latency(t("逻辑迭代时延", "Iteration latency"), v2 ? report.iterations.latency : report.iterationLatency), latency(t("脚本时延", "Script latency"), report.scriptLatency), ...(v2 ? [latency(t("迭代启动延迟", "Iteration start delay"), report.iterations.startDelay)] : [])])}`);
  add("timeline", "时间趋势", "Timeline", v2 ? `<p>${t("时间桶分辨率", "Bucket resolution")}: ${ms(report.timeline.bucketWidthMs)} · ${t("已对齐", "Aligned")}: ${yesNo(report.timeline.aligned)} · ${t("时钟不确定度", "Clock uncertainty")}: ${ms(report.timeline.uncertaintyMs)}</p>${!report.timeline.aligned || !report.completeness.metrics.complete ? note("时序未对齐或指标不完整；图中仅显示已记录数据，不代表完整且精确的趋势。", "Timeline unaligned or metrics incomplete; plots show recorded data only, not a complete, precise trend.") : ""}${note("时间轴从运行开始计时；桶可含准备/预热/收尾等来源。桶内 RPS 按桶覆盖时长计算，不等于正式顶层 RPS。p95 直接使用已有桶统计。", "Time is since run start; buckets may include setup/warmup/teardown. Bucket RPS uses bucket coverage, not the formal top-level denominator. p95 uses recorded bucket statistics.")}${report.timeline.buckets.length === 1 ? note("仅1个时间桶；单点不能说明上升或下降趋势。", "Only one time bucket; a single point cannot establish a rising or falling trend.") : !report.timeline.buckets.length ? note("没有时间桶，未采集趋势数据。", "No time buckets; timeline data not collected.") : ""}
  <div class="charts">${chart(report.timeline.buckets, "rps")}${chart(report.timeline.buckets, "p95")}</div>${table([t("桶", "Bucket"), t("起点", "Start"), t("终点", "End"), "RPS", "p95 (ms)", t("合格完成请求", "Eligible completed"), t("失败请求", "Failed requests")], report.timeline.buckets.map((b, i) => [String(i + 1), ms(b.startOffsetMs), ms(b.endOffsetMs), metric(b.rps), b.latency.availability === "available" ? ms(b.latency.value.p95) : code(b.latency.reason), String(b.requests.eligibleCompleted), String(b.requests.failed)]))}
  ${heading("时间桶来源明细", "Time-bucket source details")}${table([t("桶", "Bucket"), t("阶段", "Phase"), t("负载段 ID", "Stage ID"), t("用例行", "Case rows"), t("合格完成请求", "Eligible completed"), t("失败请求", "Failed requests"), t("完成 HTTP hop", "Completed HTTP hops")], report.timeline.buckets.flatMap((b, i) => b.sources.map(s => [String(i + 1), code(s.phase), s.stageId === null ? na() : esc(s.stageId), String(s.caseRows.total), String(s.requests.eligibleCompleted), String(s.requests.failed), String(s.httpExchanges.completed)])))}` : `<p>${notCollected()}</p>`);
  add("phases", "阶段覆盖", "Phases", v2 ? table([t("阶段", "Phase"), t("负载段 ID", "Stage ID"), t("起点", "Start"), t("终点", "End"), t("覆盖时长", "Coverage"), "RPS", t("合格完成请求", "Eligible completed"), t("失败请求", "Failed requests")], report.phases.map(p => [code(p.phase), p.stageId === null ? na() : esc(p.stageId), p.startOffsetMs === null ? notCollected() : ms(p.startOffsetMs), p.endOffsetMs === null ? notCollected() : ms(p.endOffsetMs), p.durationMs === null ? notCollected() : ms(p.durationMs), metric(p.rps), String(p.requests.eligibleCompleted), String(p.requests.failed)])) : `<p>${notCollected()}</p>`);
  add("endpoints", "接口性能与错误聚类", "Endpoint performance and errors", endpointBody(report));
  if (v2) add("console", report.load.trial ? "试跑日志" : "压测日志采样", report.load.trial ? "Trial logs" : "Sampled load test logs", consoleBody(report));
  add("nodes", "节点统计", "Nodes", v2 ? note("“其他节点”汇总未单列的节点。", "The Other nodes row groups nodes not listed individually.") + stressNodeTable(report) : `<p>${notCollected()}</p>`);
  add("lifecycle", "生命周期结果", "Lifecycle", v2 ? table([t("角色", "Role"), "VU", t("结果", "Result"), t("耗时", "Duration"), t("失败分类", "Failure kind")], report.lifecycle.map(s => [code(s.role), s.vuId === null ? t("运行级", "Run-level") : esc(s.vuId), code(s.state), ms(s.durationMs), s.failureKind ? code(s.failureKind) : na()])) : `<p>${notCollected()}</p>`);
  add("failures", "失败分类与证据", "Failure evidence", `${note("分类保留已恢复请求的原失败。无证据样本不证明没有失败；JSON 正文保留原预览。", "Categories retain failures of recovered requests. No evidence sample does not prove no failures; JSON bodies retain their original previews.")}${heading("用例失败分类", "Case failure categories")}${report.failures ? table([t("分类", "Kind"), t("次数", "Count")], Object.entries(report.failures).map(([k, n]) => [code(k), String(n)])) : `<p>${notCollected()}</p>`}${heading("合格请求失败分类", "Eligible request failure categories")}${report.eligibleFailureCounts ? table([t("分类", "Kind"), t("次数", "Count")], Object.entries(report.eligibleFailureCounts).map(([k, n]) => [code(k), String(n)])) : `<p>${notCollected()}</p>`}${heading("状态码与错误码", "Status and error distributions")}${table([t("状态码", "Status"), t("次数", "Count")], Object.entries(report.statusDist).map(([k, n]) => [esc(k), String(n)]))}${table([t("错误码", "Error code"), t("次数", "Count")], Object.entries(report.errorKinds).map(([k, n]) => [code(k), String(n)]))}${heading("失败证据样本", "Failure evidence samples")}${report.failureEvidence === undefined ? `<p>${notCollected()}</p>` : report.failureEvidence.length ? report.failureEvidence.map(evidence).join("") : `<p>${t("没有保留样本", "No retained samples")}</p>`}`);
  if (report.generator || report.safety || report.distributed) add("host", "宿主与安全元数据", "Host and safety metadata", `${report.generator ? `${heading("发生器", "Generator")}${fieldTable(report.generator)}` : ""}${report.safety ? `${heading("目标安全策略", "Target safety policy")}${fieldTable(report.safety)}` : ""}${report.distributed ? `${heading("本地工作进程", "Local workers")}${fieldTable(report.distributed)}` : ""}`);
  add("raw", "原始数据", "Raw data", `<details class="raw-data"><summary>${t("原始数据（JSON，默认折叠）", "Raw data (JSON, collapsed by default)")}</summary><pre>${esc(JSON.stringify({ report, ...(comparison ? { comparison } : {}),...(presentation?{presentation}:{}) }, null, 2))}</pre></details>`);
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"><title>压测报告</title><style>
*{box-sizing:border-box}html,body{height:100%;margin:0;overflow:hidden;font:14px system-ui,sans-serif;color:#172033;background:#f4f6fa}body{display:grid;grid-template-columns:230px minmax(0,1fr)}aside{height:100%;overflow:auto;padding:20px;background:#16213b;color:white}aside a{display:block;padding:9px 0;color:#dce7ff;text-decoration:none}aside h1{font-size:22px}input,select{display:block;width:100%;padding:9px;margin:6px 0 14px}main{min-height:0;min-width:0;overflow:auto;padding:24px;scroll-behavior:smooth}section{background:white;padding:22px;margin-bottom:18px;border-radius:8px;min-width:0}h1,h2{margin-top:0}h3{margin:20px 0 10px;font-size:15px}.verdict{font-size:24px;font-weight:700}.note{color:#53627a;line-height:1.7}pre{white-space:pre-wrap;word-break:normal;overflow-wrap:break-word;max-height:360px;overflow:auto;background:#eef2f8;padding:12px}.payload{min-width:100px;margin:4px 0;font:12px ui-monospace,monospace}.table-scroll{overflow:auto;max-height:480px;border:1px solid #e0e6ef;border-radius:5px;margin:10px 0}table{border-collapse:collapse;width:max-content;min-width:100%;font-variant-numeric:tabular-nums}th,td{text-align:left;padding:10px 12px;border-bottom:1px solid #e0e6ef;vertical-align:top;white-space:nowrap}th{position:sticky;top:0;background:#eef2f8;z-index:1}td{max-width:520px}td:first-child{max-width:420px}td:has(.payload){white-space:normal;min-width:180px}.charts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(400px,100%),1fr));gap:16px}.chart{margin:12px 0;min-width:0}figcaption{line-height:1.6;color:#53627a}svg{display:block;width:100%;height:auto;max-height:280px;background:#f8faff}svg text{font:12px system-ui,sans-serif;fill:#52627c}details{margin:12px 0;border:1px solid #dce3ef;border-radius:6px;padding:12px}summary{cursor:pointer;font-weight:600}section[hidden]{display:none}@media(max-width:680px){body{grid-template-columns:160px minmax(0,1fr)}aside,main{padding:10px}section{padding:14px}}
aside{display:flex;flex-direction:column;overflow:hidden;padding:0}.reader-tools{flex:none;padding:20px 20px 8px;border-bottom:1px solid #ffffff24}aside nav{min-height:0;overflow:auto;padding:10px 14px}aside nav a{padding:8px;border-radius:6px}aside nav a:hover{background:#ffffff12}.search-field{position:relative}.search-field input{padding-right:58px}.search-field input::-webkit-search-cancel-button{display:none}.search-field button{position:absolute;right:4px;top:50%;transform:translateY(-50%);border:0;border-radius:4px;padding:4px 6px;font:inherit;background:#edf3fc;color:#234c87;cursor:pointer}input,select{font:inherit;border:1px solid #bac8da;border-radius:6px;background:white;color:#23324b}section{border:1px solid #d7e1ed;box-shadow:0 2px 8px #20345405}nav a[hidden],[hidden]{display:none!important}:focus-visible{outline:2px solid #65a7ff;outline-offset:3px}#filter-empty{padding:18px;border:1px solid #d7e1ed;border-radius:8px;background:white}@media(max-width:680px){aside{padding:0}.reader-tools{padding:12px}aside nav{padding:6px}}@media(max-height:400px){.reader-tools{padding:8px 12px}.reader-tools h1{font-size:16px;margin-bottom:4px}.reader-tools input,.reader-tools select{padding:4px;margin:2px 0 4px}}@media(prefers-reduced-motion:reduce){main{scroll-behavior:auto}}
#endpoints td:first-child,#endpoints summary{overflow-wrap:anywhere;white-space:normal;min-width:120px}#endpoints small{display:block;color:#53627a;font-weight:400}#endpoints details{padding:10px 14px}
#console summary,#console td:last-child{white-space:pre-wrap;overflow-wrap:anywhere}#console td:last-child{min-width:220px;font-family:ui-monospace,monospace}
.scenario-load th,.scenario-load td{padding:10px 8px}.scenario-load td,.scenario-load summary,.scenario-load p{white-space:normal;overflow-wrap:anywhere}.scenario-load td:first-child{max-width:220px}
</style></head><body><aside><div class="reader-tools"><h1>${t("压测报告", "Stress report")}</h1><label for="language">${t("显示语言", "Language")}</label><select id="language"><option value="zh-CN">简体中文</option><option value="en">English</option></select><label for="filter">${t("搜索报告章节", "Filter sections")}</label><div class="search-field"><input id="filter" type="search"><button id="filter-clear" type="button" hidden>${t("清除", "Clear")}</button></div></div><nav>${sections.map(s => `<a href="#${s.id}">${s.title}</a>`).join("")}</nav></aside><main><p id="filter-empty" role="status" hidden>${t("没有匹配章节，请清除搜索或更换关键词。", "No matching sections. Clear the search or try another keyword.")}</p>${sections.map(s => `<section id="${s.id}" data-section="${s.id}"><h2>${s.title}</h2>${s.body}</section>`).join("")}</main><script>
function filterSections(){const q=document.getElementById('filter').value.toLowerCase();let count=0;document.querySelectorAll('main section').forEach(function(s){s.hidden=!s.textContent.toLowerCase().includes(q);if(!s.hidden)count++});document.querySelectorAll('aside nav a').forEach(function(a){a.hidden=document.getElementById(a.getAttribute('href').slice(1)).hidden});document.getElementById('filter-empty').hidden=count>0;document.getElementById('filter-clear').hidden=q===''}
document.getElementById('filter').addEventListener('input',filterSections);
document.getElementById('filter-clear').addEventListener('click',function(){const input=document.getElementById('filter');input.value='';filterSections();input.focus()});
document.getElementById('language').addEventListener('change',function(){const en=this.value==='en';document.documentElement.lang=en?'en':'zh-CN';document.title=en?'Stress report':'压测报告';document.querySelectorAll('[data-zh][data-en]').forEach(function(el){el.textContent=en?el.dataset.en:el.dataset.zh});filterSections()});
</script></body></html>`;
}

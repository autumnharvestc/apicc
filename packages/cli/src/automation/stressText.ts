type Item = Record<string, unknown>;
const scalar = (value: unknown) => typeof value === "number" ? String(value)
  : typeof value === "string" ? value.replace(/[\u0000-\u001f]/g, " ").slice(0, 256) : "未采集";
const asItem = (value: unknown) => value && typeof value === "object" ? value as Item : {};
const list = (value: unknown) => Array.isArray(value) ? value.map(asItem) : [];
const translated: Record<string, string> = {
  target: "目标不同", environment: "环境不同", load: "负载不同", connection: "连接方式不同", data: "数据来源不同",
  statistics: "统计口径不同", allocation: "分配不同", "revision-changed": "定义版本已变化",
  "incomplete-run": "运行不完整", "environment-definition-not-compared": "缺少可比环境记录",
  publish: "创建并提取", borrow: "按同 Key 互斥修改", consume: "删除并移出",
  running: "运行中", ended: "已结束", preparing: "准备中", queued: "排队中", stopping: "正在停止",
  unknown: "待核实", passed: "通过", failed: "失败", aborted: "中止", incomplete: "不完整", "no-data": "无数据",
};
const word = (value: unknown) => translated[String(value)] ?? scalar(value);
export function stressText(data: Item): string {
  const lines: string[] = [];
  for (const item of list(data.items)) if (item.planRef) lines.push(
    [scalar(item.planRef), item.available ? "可用" : "不可用", "版本 " + scalar(item.version)].join(" · "));
  if (data.planRef) {
    lines.push("计划 " + scalar(data.planRef) + " · 版本 " + scalar(data.version));
    if (data.mode) lines.push((data.mode === "trial" ? "试跑" : "正式压测") +
      (data.previewId ? " · 启动后将发送真实请求，可能产生费用" : ""));
    if (data.previewId) lines.push("预览 " + scalar(data.previewId) + " · 有效期至 " + scalar(data.expiresAt));
    if (data.approvalId) lines.push("本次授权 " + scalar(data.approvalId));
    if (Array.isArray(data.origins)) lines.push("目标 " + data.origins.map(scalar).join("、"));
    if (data.timeoutMs) lines.push("时间上限 " + scalar(data.timeoutMs) + " ms · 迭代上限 " +
      (data.maxIterations ?? "由时间控制") + " · 请求数以实际发送为准");
    for (const scenario of list(data.scenarios)) {
      const flow = asItem(scenario.keyFlow), schedule = asItem(scenario.schedule);
      lines.push(["场景 " + scalar(scenario.order), scalar(scenario.name), "权重 " + scalar(scenario.weight),
        flow.action && word(flow.action) + " " + scalar(flow.variable),
        schedule.maxVus && "并发用户 " + scalar(schedule.maxVus)].filter(Boolean).join(" · "));
    }
    for (const shard of list(data.shards)) {
      const summary = asItem(shard.summary), progress = asItem(shard.progress);
      const requests = asItem(summary.requests ?? progress.requests), iterations = asItem(summary.iterations ?? progress.iterations);
      lines.push(["分片 " + (Number(shard.index) + 1), shard.agentId ? "代理 " + scalar(shard.agentId) : "本机",
        shard.state && word(shard.state), shard.reason && scalar(shard.reason), "进程 " + scalar(shard.processes),
        "并发用户 " + scalar(shard.maxVus), "并发请求上限 " + scalar(shard.maxRequestConcurrency),
        "请求速率上限 " + (shard.maxRps === null ? "未设置" : scalar(shard.maxRps) + " 次/秒")].filter(Boolean).join(" · "));
      if (shard.summary || shard.progress) lines.push([
        summary.verdict && word(summary.verdict), "完成迭代 " + scalar(iterations.completed ?? progress.completedIterations),
        "完成请求 " + scalar(requests.completed), "失败请求 " + scalar(requests.failed),
        "请求 P95 " + (summary.p95Ms == null ? "未采集" : scalar(summary.p95Ms) + " ms")].filter(Boolean).join(" · "));
    }
  }
  if (data.baselineId && typeof data.comparable === "boolean") {
    const reasons = [data.mismatches, data.notices].flatMap(items => Array.isArray(items) ? items.map(word) : []);
    lines.push([data.comparable ? "可直接比较" : "不可直接比较", ...reasons].join(" · "));
    for (const item of list(data.metrics)) {
      const p95 = asItem(item.p95Ms);
      if (item.index !== undefined) lines.push("分片 " + (Number(item.index) + 1) +
        " · 请求 P95（ms） " + scalar(p95.base) + " → " + scalar(p95.candidate));
    }
  }
  return lines.join("\n");
}

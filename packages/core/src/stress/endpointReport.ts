import type { Endpoint } from "./endpointSchema.js";
import { number as num, ms } from "./htmlDisplay.js";

/** Same populations, precision and language on both clients and in the exported page. */
export function presentEndpoints(rows: readonly Endpoint[] | undefined, t: (zh: string, en: string) => string,
  code: (key: string) => string, business: (text: string) => string = value => value) {
  const missing = t("未采集", "Not collected");
  const notApplicable = t("不适用", "Not applicable");
  const api = t("接口", "Endpoint");
  const cases = t("失败用例行", "Failed case rows");
  const failed = t("失败请求", "Failed requests");
  return {
    title: t("接口性能与错误聚类", "Endpoint performance and errors"),
    hint: t("仅统计正式测量和排空阶段。请求失败和延迟按合格完成请求统计。失败用例行还包括发送前失败和中止。",
      "Measurement and drain only. Request failures and latency cover eligible completions. Failed case rows also include pre-send failures and aborts."),
    empty: rows ? t("没有正式阶段的用例记录", "No case rows during measurement or drain") : t("未采集接口明细", "Endpoint details not collected"),
    headers: [api, t("已发起请求", "Started requests"), t("合格完成", "Eligible completions"), failed, cases, "P50", "P95", "P99"],
    errorHeaders: [t("错误类别", "Failure category"), t("状态码", "Status code"), cases, failed,
      t("脱敏样本", "Redacted sample"), t("运行偏移", "Run offset"), t("请求耗时", "Request duration"), "VU", t("迭代", "Iteration")],
    details: t("错误细分", "Error breakdown"),
    items: (rows ?? []).map(row => {
      const identity = row.apiId === null ? t("其他接口（超限或标识缺失）", "Other endpoints (limit or missing ID)")
        : business(row.collectionId + " / " + row.apiId);
      const name = row.label ? business(row.label) : identity;
      const latency = row.latency;
      const percentiles = (["p50", "p95", "p99"] as const).map(k =>
        latency.availability === "available" ? ms(latency.value[k]) : code(latency.reason));
      const { started, eligibleCompleted, failed } = row.requests;
      const warning = row.ungroupedFailures ? t(
        "分组达到上限，另有 " + row.ungroupedFailures + " 次失败未细分。已列分组仅显示已归组次数。",
        "Group limit reached. " + row.ungroupedFailures + " failures ungrouped. Listed groups count only classified failures.") : "";
      const errors = row.errors.map(({ kind, status, count, requestFailures, sample }) => [
        code(kind), status === null ? t("无状态码", "No status code") : String(status), String(count), String(requestFailures),
        !sample ? t("未保留", "Not retained") : count > 1 ? t("仅保留 1 条", "Only 1 retained") : t("已保留", "Retained"),
        sample ? ms(sample.atMs) : missing,
        !sample ? missing : sample.requestTimeMs === null ? notApplicable : ms(sample.requestTimeMs),
        sample?.vu ? num(sample.vu) : missing, sample?.iteration ? num(sample.iteration) : missing,
      ]);
      return { name, identity: row.label ? identity : "", warning, errors,
        metrics: [String(started), String(eligibleCompleted), String(failed), String(row.caseFailures), ...percentiles] };
    }),
  };
}

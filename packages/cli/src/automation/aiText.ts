import { aiLabel } from "../ai/output.js";
type Item = Record<string, unknown>;
const scalar = (value: unknown) => typeof value === "number" || typeof value === "boolean" ? String(value) :
  typeof value === "string" ? value.replace(/[\u0000-\u001f]/g, " ").slice(0, 500) : "";
const item = (value: unknown): Item => (typeof value === "object" && value !== null) ? value as Item : {};
const rows = (value: unknown) => Array.isArray(value) ? value.map(item) : [];
const labels = (value: unknown) => Array.isArray(value) ? value.map(scalar).map(aiLabel).join("、") : "";
function assertion(row: Item) {
  return [row.target, row.path, row.op, row.expected].map(scalar).filter(Boolean).join(" ");
}

export function aiText(data: Item) {
  if (!["case-suggestion","assertion-suggestion","report-analysis"].includes(scalar(data.purpose))) return "";
  const lines = [aiLabel(scalar(data.purpose)) + (data.basis ? " · 依据 " + aiLabel(scalar(data.basis)) : "")];
  if (data.previewId) {
    lines.push("预览 " + scalar(data.previewId) + " · 尚未向模型发送请求");
    if (data.via === "provider") {
      const budgets = item(data.budgets);
      lines.push("目标 " + scalar(data.target) + " · " + scalar(data.model) + " · " + scalar(data.protocol));
      lines.push("预算 输入 " + scalar(data.inputBytes) + " / " + scalar(budgets.maxInputBytes) + " 字节，输出最多 " +
        scalar(budgets.maxOutputTokens) + " tokens，请求上限 " + scalar(budgets.maxRequests) + " 次");
    } else lines.push("由当前助手提供候选，不调用其他模型。");
    lines.push("已选范围 " + (labels(data.included) || "无"));
    for (const body of rows(data.bodies)) lines.push("正文 " + scalar(body.location) + (body.selected ? " · 已选" : " · 不发送"));
    for (const e of rows(data.evidence)) lines.push("证据 " + scalar(e.id) + " · " + aiLabel(scalar(e.kind)) + " · " + aiLabel(scalar(e.state)));
    for (const e of rows(data.omitted)) lines.push("未发送 " + scalar(e.item) + " · " + aiLabel(scalar(e.reason)));
    if (data.truncated) lines.push("这里只展示部分条目。请缩小证据范围，再核对是否授权。");
    if (data.limits) lines.push(labels(data.limits));
  }
  for (const row of rows(data.items)) {
    const subject = row.assertion ? assertion(item(row.assertion)) : [row.name, row.scope].map(scalar).filter(Boolean).join(" · ");
    lines.push("候选 " + scalar(row.index) + " · " + subject + (row.requiresUserJudgment ? " · 须人工判断" : ""));
    for (const a of rows(row.assertions)) lines.push("  断言 " + assertion(a));
    if (row.reason) lines.push("  理由 " + scalar(row.reason));
    if (Array.isArray(row.evidenceIds) && row.evidenceIds.length) lines.push("  证据 " + labels(row.evidenceIds));
  }
  if (data.interpretation) {
    const reasoning = item(data.interpretation);
    lines.push("平台事实 · 引用 " + rows(data.facts).length + " 项");
    for (const fact of rows(data.facts)) {
      const details = item(fact.value);
      const fields = ["total","passed","failed","status","durationMs"].filter(k => scalar(details[k]))
        .map(k => aiLabel(k) + "=" + scalar(details[k]));
      lines.push("  " + [scalar(fact.id), scalar(fact.location), aiLabel(scalar(fact.state)), ...fields].filter(Boolean).join(" · "));
    }
    lines.push((data.origin === "provider" ? "模型解读 " : "外部助手解读 ") + scalar(reasoning.conclusion));
    for (const row of rows(reasoning.possibleCauses)) lines.push("可能原因 " + scalar(row.text));
    for (const row of rows(reasoning.checks)) lines.push("建议检查 " + scalar(row.text));
    if (labels(reasoning.limitations)) lines.push("限制 " + labels(reasoning.limitations));
  }
  return lines.join("\n");
}

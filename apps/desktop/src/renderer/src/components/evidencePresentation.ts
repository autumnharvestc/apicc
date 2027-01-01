// Only interpret the known, already-sanitized previews produced by projectExecutionEvidence.
// A truncated value is still available verbatim in the safe evidence disclosure.
type Preview = { text: string; truncated: boolean; omitted?: boolean };

/** Keep unknown service messages intact. Recognize only the runner's fixed diagnostics. */
export function extractionPreview(code: Preview, message: Preview, zh: boolean) {
  if (code.omitted || code.truncated) return;
  switch (code.text) {
    case "EXTRACTION_MISSING": return zh ? "响应中缺少必需的提取值。" : "The required value was missing from the response.";
    case "EXTRACTION_ABSENT": return zh ? "响应中缺少可选值，本次未写入。" : "The optional value was absent. No value was written.";
    case "EXTRACTION_DEFAULTED": return zh ? "响应中没有该值，已使用默认值。" : "Used the default because the response omitted this value.";
    case "EXTRACTION_PASSED": return zh ? "已从响应中提取该值。" : "Extracted the value from the response.";
    case "EXTRACTION_NOT_EXECUTED": return zh ? "未执行这条提取规则。" : "This extraction did not run.";
    case "EXTRACTION_CONFIG": return zh ? "请检查提取规则的配置。" : "Check the extraction rule settings.";
    case "RESPONSE_MISSING": return zh ? "没有可用于提取的响应。" : "No response was available for extraction.";
    case "EXTRACTION_TYPE": {
      const type = /^Extracted value does not match the declared type: (integer|number|string|boolean)$/.exec(message.text)?.[1];
      if (type && !message.truncated && !message.omitted) {
        const types: Record<string,string> = { integer:"整数", number:"数值", string:"字符串", boolean:"布尔值" };
        return zh ? "提取值类型不符，预期为" + types[type] + "。" : "Extracted value has the wrong type. Expected " + type + ".";
      }
      if (message.text === "Regex extraction requires a text value") return zh ? "正则提取需要文本值。" : "Regular expression extraction requires text.";
      return zh ? "提取值类型与规则不符。" : "The extracted value has the wrong type.";
    }
  }
}

export function evidenceMilliseconds(ms: number, locale: string) {
  return ms > 0 && ms < 0.01 ? "<0.01" : ms.toLocaleString(locale, { maximumFractionDigits: 2 });
}

function objectPreview(text: string): Record<string, unknown> | null {
  if (!text.trimStart().startsWith("{")) return null;
  try { return JSON.parse(text); }
  catch { return null; }
}

export function headerPreview(preview: Preview) {
  const rows: Array<[string, string]> = [];
  const headers = objectPreview(preview.text);
  if (headers) {
    for (const [name, value] of Object.entries(headers)) {
      for (const item of Array.isArray(value) ? value : [value]) {
        if (typeof item !== "string") return { rows: [], unavailable: true };
        rows.push([name, item]);
      }
    }
  } else if (preview.text && !preview.text.trimStart().startsWith("{")) {
    // Older records may store plain header lines rather than a map.
    return { rows, text: preview.text, unavailable: preview.omitted };
  }
  return { rows, unavailable: preview.omitted || preview.truncated || (!headers && !!preview.text) };
}

export function addressPreview(text: string) {
  const separator = " query=";
  const start = text.indexOf(separator);
  if (start < 0) return { url: text };
  const url = text.slice(0, start);
  try {
    const query: unknown = JSON.parse(text.slice(start + separator.length));
    if (Array.isArray(query) && query.every(item => item && typeof item.key === "string" && typeof item.value === "string")) {
      return { url, query: query as Array<{ key: string; value: string; enabled?: boolean }> };
    }
  } catch { /* Projection can end inside a query item. */ }
  return { url, unavailable: true };
}

export function selectorPreview(text: string, label: (code: string, group: string) => string, unavailable: string) {
  const selector = objectPreview(text);
  if (!selector || typeof selector.target !== "string") return text.trimStart().startsWith("{") ? unavailable : text;
  const parts = [label(selector.target, "testPresentation.targets")];
  for (const value of [selector.path, selector.headerName, selector.cookieName]) {
    if (typeof value === "string") parts.push(value);
  }
  if (selector.namespaces && typeof selector.namespaces === "object") {
    for (const [prefix, uri] of Object.entries(selector.namespaces)) {
      if (typeof uri === "string") parts.push(prefix + "=" + uri);
    }
  }
  if (typeof selector.match === "string") parts.push(label(selector.match, "testPresentation"));
  return parts.join(" · ");
}

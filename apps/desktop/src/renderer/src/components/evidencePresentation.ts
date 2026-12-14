// Only interpret the known, already-sanitized previews produced by projectExecutionEvidence.
// A truncated value is still available verbatim in the safe evidence disclosure.
type Preview = { text: string; truncated: boolean; omitted?: boolean };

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

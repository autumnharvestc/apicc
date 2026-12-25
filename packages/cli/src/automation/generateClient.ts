/** Generate a dependency-free business HTTP client using the public, already filtered OpenAPI paths. */
export function generateBusinessClient(document: Record<string, unknown>, sourceDigest: string) {
  const operations: Record<string, { method: string; path: string }> = Object.create(null);
  for (const [path, item] of Object.entries(document.paths as Record<string, Record<string, unknown>>)) {
    if (!/^\/(?!\/)[^\\?#\x00-\x1f]*$/.test(path)) throw new Error("export-client-path");
    for (const name of Object.keys(item).sort()) {
      if (!["get","post","put","delete","patch","head","options","trace"].includes(name)) continue;
      if (name === "trace") throw new Error("export-client-method");
      const method = name.toUpperCase();
      operations[method + " " + path] = { method, path };
    }
  }
  if (!Object.keys(operations).length) throw new Error("export-empty");
  const text = [
    "// Generated from the selected business OpenAPI 3.1 document. SHA-256 " + sourceDigest,
    "// Uses fetch. Supply request authentication and body serialization explicitly.",
    "const operations = " + JSON.stringify(operations, null, 2) + " as const;",
    "export type Operation = keyof typeof operations;",
    "export interface Options {",
    "  path?: Record<string, string | number>;",
    "  query?: Record<string, string | number | boolean>;",
    "  headers?: HeadersInit;",
    "  body?: BodyInit;",
    "  signal?: AbortSignal;",
    "}",
    "",
    "export async function request(baseUrl: string, operation: Operation, options: Options = {}): Promise<Response> {",
    "  const route = operations[operation];",
    "  if (!route) throw new Error('Unknown operation');",
    "  const url = new URL(baseUrl);",
    "  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)",
    "    throw new Error('Expected an HTTP base URL without credentials, query or fragment');",
    "  const path = route.path.replace(/\\{([^}]+)\\}/g, (_, key: string) => {",
    "    if (!options.path || !Object.hasOwn(options.path, key)) throw new Error('Missing path parameter ' + key);",
    "    const value = String(options.path[key]);",
    "    if (!value || value === '.' || value === '..') throw new Error('Invalid path parameter ' + key);",
    "    return encodeURIComponent(value);",
    "  });",
    "  url.pathname = url.pathname.replace(/\\/+$/, '') + path;",
    "  for (const [key, value] of Object.entries(options.query ?? {})) url.searchParams.set(key, String(value));",
    "  return fetch(url, { method: route.method, headers: options.headers, body: options.body,",
    "    signal: options.signal, redirect: 'manual' });",
    "}",
    "",
  ].join("\n");
  return { text, operationCount: Object.keys(operations).length,
    limitations: ["客户端只生成 HTTP 方法和路径。认证、请求体序列化和响应校验由调用方负责。"] };
}

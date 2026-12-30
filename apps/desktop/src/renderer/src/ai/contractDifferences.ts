import type { HttpRequest } from "@apitern/core/schema";

export function withoutAuthentication(request: HttpRequest): HttpRequest {
  return { ...request, auth: { kind: "none" }, disableInheritedAuth: true };
}

/** Return field names only. Values stay in the request editor and never become model context. */
export function contractDeltas(source: HttpRequest, next: HttpRequest) {
  const changes = new Set<string>();
  const changed = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
  for (const group of ["pathParams", "query", "headers", "cookies"] as const) {
    const name = (item: HttpRequest["headers"][number]) => item.kind === "inline" ? item.name : item.componentId;
    const names = new Set([...source[group], ...next[group]].map(name));
    for (const key of names) {
      const entries = (request: HttpRequest) => request[group].filter(item => name(item) === key);
      if (changed(entries(source), entries(next))) changes.add(group + "." + key);
    }
  }
  if (changed(source.auth, next.auth) || source.disableInheritedAuth !== next.disableInheritedAuth) changes.add("auth");
  const a = source.body, b = next.body;
  if (changed(a, b)) {
    if (a.kind === "json" && b.kind === "json") {
      function visit(left: unknown, right: unknown, path: string, depth: number) {
        if (left === right) return;
        if (left && right && typeof left === "object" && typeof right === "object" && Array.isArray(left) === Array.isArray(right) && depth < 20) {
          for (const k of new Set([...Object.keys(left), ...Object.keys(right)])) {
            visit(Reflect.get(left, k), Reflect.get(right, k), Array.isArray(left) ? path + "[" + k + "]" : path + "." + k, depth + 1);
          }
        } else changes.add(path);
      }
      try { visit(JSON.parse(a.content), JSON.parse(b.content), "body", 0); } catch { changes.add("body"); }
    } else if ((a.kind === "urlencoded" && b.kind === "urlencoded") || (a.kind === "multipart" && b.kind === "multipart")) {
      const left = a.kind === "urlencoded" ? a.fields : a.entries, right = b.kind === "urlencoded" ? b.fields : b.entries;
      for (const name of new Set([...left, ...right].map(row => row.name))) {
        if (changed(left.filter(row => row.name === name), right.filter(row => row.name === name))) changes.add("body." + name);
      }
    } else changes.add("body");
  }
  return [...changes];
}

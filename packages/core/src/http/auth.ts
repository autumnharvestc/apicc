import type { AuthProvider } from "../plugin/types.js";
import type { RuntimeAuth } from "../request/materialize.js";

type AppliedAuth = Exclude<RuntimeAuth, { kind: "none" }>;

function replaceHeader(headers: Record<string, string>, name: string, value: string) {
  for (const existing of Object.keys(headers)) if (existing.toLowerCase() === name.toLowerCase()) delete headers[existing];
  Object.defineProperty(headers, name, { value, enumerable: true, configurable: true, writable: true });
}

function requireKind<K extends AppliedAuth["kind"]>(auth: AppliedAuth, kind: K): Extract<AppliedAuth, { kind: K }> {
  if (auth.kind !== kind) throw Object.assign(new Error(`认证提供方 ${kind} 收到 ${auth.kind}`), { caseFailureKind: "config" as const });
  return auth as Extract<AppliedAuth, { kind: K }>;
}

export const builtinAuthProviders: AuthProvider[] = [
  {
    type: "bearer",
    apply(req, auth) {
      const bearer = requireKind(auth, "bearer");
      replaceHeader(req.headers, "Authorization", `Bearer ${bearer.token}`);
    },
  },
  {
    type: "basic",
    apply(req, auth) {
      const basic = requireKind(auth, "basic");
      replaceHeader(req.headers, "Authorization", `Basic ${Buffer.from(`${basic.username}:${basic.password}`).toString("base64")}`);
    },
  },
  {
    type: "apikey",
    apply(req, auth) {
      const apiKey = requireKind(auth, "apikey");
      if (apiKey.placement === "query") {
        req.query = req.query.filter(pair => pair.key !== apiKey.name);
        // Same-origin redirects may already carry the key in Location.
        const url = new URL(req.url);
        if (url.searchParams.has(apiKey.name)) {
          url.search = url.search.slice(1).split("&").filter(part => !new URLSearchParams(part).has(apiKey.name)).join("&");
          req.url = url.href;
        }
        req.query.push({ key: apiKey.name, value: apiKey.value, enabled: true });
      } else {
        replaceHeader(req.headers, apiKey.name, apiKey.value);
      }
    },
  },
];

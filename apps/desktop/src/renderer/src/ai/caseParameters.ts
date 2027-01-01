import type { ApiRequest, SchemaNode } from "@apitern/core/schema";

export const caseTemplate = /\{\{\s*([\w.$-]+)\s*\}\}/g;
export const sensitiveCaseKey = (name: string) =>
  /auth|secret|cookie|signature|passw|pwd|api[-_]?key|token|session|credential|private|bearer|密钥|凭据|令牌|密码/i.test(name);

type ParameterGroup = "path" | "pathParams" | "query" | "headers" | "cookies" | "urlencoded" | "multipart" | "json" | "graphql";
export interface CaseBinding {
  group: ParameterGroup;
  name: string;
  template: string;
  keys: string[];
  schema?: SchemaNode;
}

/** Resolve only explicit template references. A field name alone never consumes a case variable. */
export function caseBindings(request?: ApiRequest) {
  const bindings: CaseBinding[] = [];
  if (!request) return bindings;
  function add(group: ParameterGroup, name: string, template: string, schema?: SchemaNode) {
    const keys = [...new Set([...template.matchAll(caseTemplate)].map(match => match[1]!))];
    if (keys.length) bindings.push({ group, name, template, keys, schema });
  }
  for (const part of request.path?.split("/") ?? []) add("path", "", part);
  for (const group of ["pathParams", "query", "headers", "cookies"] as const) {
    for (const p of request[group] ?? []) {
      if (p.kind === "inline" && p.enabled) add(group, p.name, p.value ?? "", p.schema);
    }
  }
  if (request.protocol === "http") {
    const body = request.body;
    if (body?.kind === "json" || body?.kind === "graphql") {
      const group = body.kind;
      const content = body.kind === "graphql" ? body.variables ?? "" : body.content;
      // Only quote bare placeholders. JSON.parse decodes escaped property names and nested aliases.
      const visit = (node: unknown, path: string, depth: number) => {
        if (depth > 64) throw new Error("case-template-depth");
        if (typeof node === "string") add(group, path, node);
        else if (node && typeof node === "object") for (const [key, child] of Object.entries(node)) {
          visit(child, path ? path + "." + key : key, depth + 1);
        }
      };
      if (content) try {
        const quoted = content.replace(/"(?:\\[\s\S]|[^"\\])*"|\{\{\s*[\w.$-]+\s*\}\}/g,
          (token: string) => token.startsWith('"') ? token : JSON.stringify(token));
        visit(JSON.parse(quoted), "", 0);
      } catch {
        // An ambiguous template cannot establish that any of its values are safe to show.
        add(group, "private", content);
      }
    }
    if (body?.kind === "urlencoded" || body?.kind === "multipart") {
      for (const p of body.kind === "urlencoded" ? body.fields : body.entries) {
        if (!p.enabled || !("value" in p)) continue;
        const schema = body.schema?.kind === "object" ? body.schema.properties[p.name] : undefined;
        add(body.kind, p.name, p.value, schema);
      }
    }
  }
  return bindings;
}

export function privateCaseKeys(parameters: Record<string, string>, bindings: CaseBinding[]) {
  const hidden = new Set(Object.keys(parameters).filter(sensitiveCaseKey));
  for (const binding of bindings) {
    if (binding.group === "cookies" || sensitiveCaseKey(binding.name)) {
      for (const key of binding.keys) hidden.add(key);
    }
  }
  // A neutral alias may be the value of a sensitive variable.
  for (const key of hidden) {
    if (!Object.hasOwn(parameters, key)) continue;
    for (const match of parameters[key]!.matchAll(caseTemplate)) hidden.add(match[1]!);
  }
  return hidden;
}

export function caseDisplayParameters(parameters: Record<string, string>, request?: ApiRequest) {
  const hidden = privateCaseKeys(parameters, caseBindings(request));
  return Object.fromEntries(Object.entries(parameters).map(([key, value]) => [key, hidden.has(key) ? "•••" : value]));
}

import type { DeepReadonly } from "../assets/context.js";
import { stableJson } from "../assert/schemaValue.js";
import type { RequestBody, SchemaNode } from "./model.js";

export type FormBody = Extract<RequestBody, { kind: "urlencoded" | "multipart" }>;
export type FormDefinitionIssue = { code: "duplicate" | "mismatch" | "kindChange" | "unsupported"; name: string };

/** A file entry carries one concrete Content-Type header, never a list of alternatives. */
export function isFormFileMediaType(value: unknown): value is string {
  return typeof value === "string" && !/[\r\n]/.test(value)
    && /^[\w!#$%&'+.^`|~-]+\/[\w!#$%&'+.^`|~-]+(?:[ \t]*;[ \t]*[\w.-]+=(?:"[^"\x00-\x1f]*"|[\w!#$%&'+.^`|~-]+))*$/u.test(value);
}

function structure(body: DeepReadonly<FormBody>) {
  const rows = body.kind === "urlencoded" ? body.fields : body.entries;
  return rows.map(row => ({ id: row.id, name: row.name, file: "kind" in row && row.kind === "file" }));
}

/** Repeated text values may share one definition. Do not guess the identity of a stale property. */
export function formDefinitionIssues(body: DeepReadonly<FormBody>): FormDefinitionIssue[] {
  const { schema } = body;
  if (schema && schema.kind !== "object") return [{ code: "unsupported", name: "" }];
  const issues: FormDefinitionIssue[] = [];
  const names = new Map<string, boolean>();
  const ids = new Set<string>();
  for (const { id, name, file } of structure(body)) {
    if (ids.has(id) || names.has(name) && names.get(name) !== file) issues.push({ code: "duplicate", name });
    ids.add(id);
    names.set(name, file);
    if (!schema) continue;
    const node = Object.hasOwn(schema.properties, name) ? schema.properties[name] : undefined;
    if (!node || file && (node.kind !== "scalar" || node.type !== "string")) issues.push({ code: "mismatch", name });
  }
  if (schema) {
    for (const name of new Set([...Object.keys(schema.properties), ...schema.required])) {
      if (!names.has(name)) issues.push({ code: "mismatch", name });
    }
  }
  return issues;
}

/**
 * Preview a structural edit. Callers confirm kind changes and resolve collisions before applying.
 * Values, file references and enabled flags always come from the edited rows, never from a name lookup.
 */
export function reconcileFormBody(previous: FormBody, next: FormBody): { body: FormBody; issues: FormDefinitionIssue[] } {
  const issues = formDefinitionIssues(previous);
  if (previous.kind !== next.kind) issues.push({ code: "unsupported", name: "" });
  const before = structure(previous);
  const after = structure(next);
  if (issues.length || stableJson(before) === stableJson(after)) return { body: next, issues };

  const schema = previous.schema;
  if (schema && schema.kind !== "object") return { body: next, issues: [{ code: "unsupported", name: "" }] };
  const byId = new Map(before.map(row => [row.id, row]));
  const properties = new Map<string, { node: SchemaNode; required: boolean; file: boolean; explicit: boolean }>();
  const ids = new Set<string>();
  for (const { id, name, file } of after) {
    const old = byId.get(id);
    const changed = old && old.file !== file;
    const definition = old && schema?.properties[old.name];
    const required = !!old && !!schema?.required.includes(old.name);
    if (changed) issues.push({ code: "kindChange", name });
    const node: SchemaNode = definition && !changed ? definition : {
      kind: "scalar", type: "string", ...(definition?.description !== undefined ? { description: definition.description } : {}),
    };
    const explicit = !!old?.name || required || stableJson(node) !== stableJson({ kind: "scalar", type: "string" });
    const existing = properties.get(name);
    if (ids.has(id) || existing && (existing.file !== file || existing.explicit && explicit &&
        (existing.required !== required || stableJson(existing.node) !== stableJson(node)))) {
      issues.push({ code: "duplicate", name });
    }
    ids.add(id);
    if (!existing || explicit) properties.set(name, { node, required, file, explicit });
  }
  if (issues.some(issue => issue.code === "duplicate")) return { body: next, issues };
  const entries = [...properties];
  return {
    body: { ...next, schema: {
      kind: "object", additionalProperties: true, ...schema,
      properties: Object.fromEntries(entries.map(([name, { node }]) => [name, node])),
      required: entries.filter(([, value]) => value.required).map(([name]) => name),
    } },
    issues,
  };
}

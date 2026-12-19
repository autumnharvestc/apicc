import type { JsonValue, SchemaNode } from "../contract/model.js";
import { xmlTargets, type XmlTarget } from "../contract/xml.js";
import { redactCommonCredentialText } from "../import/schemaMapping.js";
import type { ContractResources } from "./contractPlan.js";
import { constraintSamples } from "./constraintSamples.js";

function escapeValue(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&apos;").replaceAll("\r", "&#13;").replaceAll("\n", "&#10;").replaceAll("\t", "&#9;");
}

export function xmlCandidates(
  source: string, schema: SchemaNode, resources: ContractResources,
  note: (field: string, reason: string) => void,
  emit: (field: string, rule: string, input: JsonValue | undefined, reason: string | undefined, content: string) => boolean,
) {
  if (schema.kind !== "object") { note("body", "unsupported"); return; }
  const targets = new Map<string, XmlTarget[]>();
  try {
    for (const target of xmlTargets(source)) {
      const group = targets.get(target.path) ?? [];
      group.push(target);
      targets.set(target.path, group);
    }
  } catch { note("body", "transport"); return; }
  for (const [path, node] of Object.entries(schema.properties)) {
    const matches = targets.get(path);
    const field = "body" + path;
    const first = matches?.[0];
    if (!matches || !first || matches.some(item => item.parent !== first.parent)) { note(field, "transport"); continue; }
    if (matches.some(target => target.protected)) { note(field, "protected"); continue; }
    const items = node.kind === "array" ? node.items : node;
    const required = schema.required.includes(path);
    const samples = constraintSamples(items, { wireText: true, resources, required: first.attribute && required });
    for (const [index, target] of matches.entries()) {
      const name = matches.length === 1 ? field : field + "[" + index + "]";
      for (const { rule, value, reason } of samples) {
        if (value === undefined && !target.attribute) continue;
        if (typeof value === "string" && redactCommonCredentialText(value) !== value) { note(name, "protected"); continue; }
        const escaped = escapeValue(String(value));
        if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(escaped)) { note(name, "transport"); continue; }
        const content = value === undefined ? source.slice(0, target.start) + source.slice(target.end)
          : source.slice(0, target.valueStart) + (target.tag ? ">" + escaped + "</" + target.tag + ">" + source.slice(target.end)
            : escaped + source.slice(target.valueEnd));
        if (!emit(name, rule, value, reason, content)) return;
      }
    }
    if (first.attribute || first.parent?.nodeType === 9) continue;
    const min = Math.max(required ? 1 : 0, node.minItems ?? 0);
    const max = node.maxItems;
    const counts: [string, number, string?][] = [];
    if (min) counts.push(["minimum", min], ["minItems", min - 1, "minItems"]);
    if (max !== undefined) counts.push(["maximum", max], ["maxItems", max + 1, "maxItems"]);
    for (const [rule, count, reason] of counts) {
      if (count === matches.length) continue;
      if (count > 64 || count * (first.end - first.start) > 65536) { note(field, "limit"); continue; }
      let content = source;
      if (count < matches.length) {
        for (const match of matches.slice(count).reverse()) content = content.slice(0, match.start) + content.slice(match.end);
      } else {
        const last = matches.at(-1)!;
        content = source.slice(0, last.end) + source.slice(first.start, first.end).repeat(count - matches.length) + source.slice(last.end);
      }
      if (!emit(field, rule, count, reason, content)) return;
    }
  }
}

import { mapContractSchema, type SchemaMappingContext } from "@apitern/core/import/schema-mapping";
import type { JsonValue, ModelAsset, SchemaNode } from "@apitern/core/schema";
import { schemaRows, type SchemaRow } from "./schemaTree.js";

/** Infer structure only. Never retain actual example values (including potential secrets). */
export function inferSchema(value: JsonValue): SchemaNode {
  if (value === null) return { kind: "scalar", type: "null" };
  if (Array.isArray(value)) {
    const variants = new Map<string, SchemaNode>();
    for (const item of value) {
      const shape = inferSchema(item);
      variants.set(JSON.stringify(shape), shape);
    }
    const options = [...variants.values()];
    const items: SchemaNode = !options.length ? { kind: "scalar", type: "string", unsupported: ["items"] }
      : options.length === 1 ? options[0]! : { kind: "anyOf", variants: options };
    return { kind: "array", items };
  }
  if (typeof value === "object") {
    const properties = Object.fromEntries(Object.entries(value).map(([name, v]) => [name, inferSchema(v)]));
    return { kind: "object", properties, required: [], additionalProperties: true };
  }
  if (typeof value === "number") return { kind: "scalar", type: Number.isInteger(value) ? "integer" : "number" };
  return { kind: "scalar", type: typeof value === "boolean" ? "boolean" : "string" };
}

export function importSchema(input: unknown, models: ModelAsset[]) {
  const diagnostics: SchemaMappingContext["diagnostics"] = [];
  const modelIds = new Map<string, string>();
  for (const model of models) {
    const name = model.name.replace(/~/g, "~0").replace(/\//g, "~1");
    for (const prefix of ["#/components/schemas/", "#/definitions/", "#/$defs/"]) {
      const key = prefix + name;
      modelIds.set(key, modelIds.has(key) ? "" : model.id);
    }
  }
  const node = mapContractSchema(input, { ownerId: "", sourcePath: "#", modelIds, diagnostics });
  return { node, diagnostics };
}

function signature(row: SchemaRow) {
  const { node, name, parent } = row;
  const required = parent?.node.kind === "object" && name !== undefined && parent.node.required.includes(name);
  const fields = Object.entries(node).filter(([key, value]) => !["properties", "items", "variants"].includes(key)
    && (key !== "additionalProperties" || typeof value === "boolean"));
  return JSON.stringify([required, fields.sort(([a], [b]) => a.localeCompare(b))]);
}

export function schemaDiff(before: SchemaNode | undefined, after: SchemaNode) {
  const old = new Map(schemaRows(before).map(row => [row.key, row]));
  const next = new Map(schemaRows(after).map(row => [row.key, row]));
  return [...new Set([...next.keys(), ...old.keys()])].map(key => {
    const prior = old.get(key);
    const row = next.get(key);
    return { key, prior, row, changed: !prior || !row || signature(prior) !== signature(row) };
  });
}

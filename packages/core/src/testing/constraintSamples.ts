import { decimalFactor, validateSchemaValue } from "../assert/schemaValue.js";
import type { JsonValue, SchemaNode } from "../contract/model.js";
import type { ContractResources } from "./contractPlan.js";

export type Sample = [rule: string, value: JsonValue | undefined];
export interface ConstraintOptions {
  wireText?: boolean;
  required?: boolean;
  resources?: ContractResources;
  location?: "path" | "query" | "header" | "cookie" | "form";
}
export interface ConstraintResult { valid: boolean | undefined; reason?: string; path?: string }
export interface ConstraintSample { rule: string; value?: JsonValue; valid: boolean; reason?: string }

export function canTransmit(value: JsonValue | undefined, location?: ConstraintOptions["location"]): boolean {
  if (value === undefined) return location !== "path";
  if (value === null || typeof value === "object") return false;
  const raw = String(value);
  if (location === "path" && (!raw || raw === "." || raw === "..")) return false;
  if ((location === "header" || location === "cookie") && (/[^\x20-\x7e]/.test(raw) || raw.trim() !== raw)) return false;
  return location !== "cookie" || !/[,;"\\\s]/.test(raw);
}

function resolvedSchema(schema: SchemaNode, resources?: ContractResources) {
  const seen = new Set<string>();
  while (schema.kind === "modelRef") {
    const { modelId } = schema;
    if (seen.has(modelId)) return;
    seen.add(modelId);
    const model = resources?.models?.find(item => item.id === modelId);
    if (!model) return;
    schema = model.schema;
  }
  return schema;
}

export function checkConstraintInput(schema: SchemaNode, value: JsonValue, options: ConstraintOptions = {}): ConstraintResult {
  const node = resolvedSchema(schema, options.resources);
  if (!node) return { valid: undefined, reason: "reference" };
  if (JSON.stringify(value).includes("{{")) return { valid: undefined, reason: "protected" };
  if (options.wireText || options.location) {
    if (node.kind !== "scalar" || node.type === "null" || !canTransmit(value, options.location)) return { valid: undefined, reason: "transport" };
    const parsed = textInput(node, String(value));
    if (parsed === undefined) return { valid: false, reason: "type" };
    value = parsed;
  }
  if (hasUnsafeNumber(value) || node.unsupported?.length) return { valid: undefined, reason: "unsupported" };
  try {
    const result = validateSchemaValue(value, schema, { getModel: id => options.resources?.models?.find(item => item.id === id) });
    if (result.pass) return { valid: true };
    return { valid: false, reason: result.schemaPath?.split(".").at(-1), path: result.differencePath };
  } catch { return { valid: undefined, reason: "unsupported" }; }
}

/** Suggestions are typed values. The caller decides when to fill the active editor. */
export function constraintSamples(schema: SchemaNode, options: ConstraintOptions = {}): ConstraintSample[] {
  const node = resolvedSchema(schema, options.resources);
  const wire = options.wireText || options.location;
  if (!node || node.unsupported?.length || wire && (node.kind !== "scalar" || node.type === "null")) return [];
  const values: Sample[] = [];
  const fallback = schema.default !== undefined ? schema.default : node.default;
  if (fallback !== undefined) values.push(["default", fallback]);
  for (const sample of (schema.parameterExamples ?? node.parameterExamples ?? []).slice(0, 10)) values.push(["sample:" + sample.name, sample.value]);
  (schema.examples ?? node.examples ?? []).slice(0, 10).forEach((value, index) => values.push(["sample:" + (index + 1), value]));
  const candidates = [...values.map(([, value]) => value), ...(node.enum ?? []).slice(0, 64), ...scalarSeeds(node)];
  const seed = candidates.find(value => value !== undefined && checkConstraintInput(schema, value, options).valid);
  const value = seed ?? (node.kind === "array" ? [] : scalarSeeds(node)[0]);
  if (value !== undefined) {
    values.push(...samples(node, value, !!options.required, () => node.kind === "array" ? scalarSeeds(node.items)[0] : undefined));
  } else if (options.required) values.push(["missing", undefined]);
  if (wire && typeof value !== "string") values.push(["empty", ""]);
  const result: ConstraintSample[] = [];
  for (const [rule, input] of values) {
    if (wire && (!canTransmit(input, options.location) || rule === "type" && typeof value === "string")) continue;
    if (input !== undefined && (hasUnsafeNumber(input) || JSON.stringify(input).length > 65536)) continue;
    const { valid, reason } = input === undefined ? { valid: false, reason: "required" } : checkConstraintInput(schema, input, options);
    if (valid === undefined || !valid && ["minimum", "maximum", "normal"].includes(rule)) continue;
    if (valid && ["above", "below", "multipleOf", "outside"].includes(rule) || rule === "pattern" && reason !== "pattern") continue;
    result.push({ rule, ...(input !== undefined ? { value: input } : {}), valid, ...(reason ? { reason } : {}) });
  }
  return result;
}

export function textInput(node: SchemaNode | undefined, raw: string): JsonValue | undefined {
  if (node?.kind !== "scalar") return;
  if (node.type === "string") return raw;
  if (node.type === "boolean") return raw === "true" ? true : raw === "false" ? false : undefined;
  if ((node.type === "number" || node.type === "integer") && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw)) return Number(raw);
}

// Rewriting one field serializes the whole JSON document, including unrelated IDs.
export function hasUnsafeNumber(value: JsonValue): boolean {
  const pending = [value];
  while (pending.length) {
    const item = pending.pop()!;
    if (typeof item === "number" && (!Number.isFinite(item) || (Number.isInteger(item) && !Number.isSafeInteger(item)))) return true;
    if (item && typeof item === "object") for (const child of Object.values(item)) pending.push(child);
  }
  return false;
}

export function numericBounds(node: SchemaNode) {
  const lower = Math.max(node.minimum ?? -Infinity, node.exclusiveMinimum ?? -Infinity);
  const upper = Math.min(node.maximum ?? Infinity, node.exclusiveMaximum ?? Infinity);
  const integer = node.kind === "scalar" && node.type === "integer";
  let step = node.multipleOf ?? (integer ? 1 : Math.min(0.1, upper > lower ? (upper - lower) / 4 : 0.1));
  if (integer && !Number.isInteger(step)) {
    // Only integer multiples of the reduced fraction's numerator are legal integers.
    const [digits, exponent] = decimalFactor(step);
    let a = digits, b = 10n ** BigInt(-exponent);
    while (b !== 0n) [a, b] = [b, a % b];
    step = Number(digits / a);
  }
  const round = (v: number) => Number(v.toPrecision(15));
  const minimum = !Number.isFinite(lower) ? undefined : node.multipleOf || integer
    ? round((node.exclusiveMinimum === lower ? Math.floor(round(lower / step)) + 1 : Math.ceil(round(lower / step))) * step)
    : node.exclusiveMinimum === lower ? round(lower + step) : lower;
  const maximum = !Number.isFinite(upper) ? undefined : node.multipleOf || integer
    ? round((node.exclusiveMaximum === upper ? Math.ceil(round(upper / step)) - 1 : Math.floor(round(upper / step))) * step)
    : node.exclusiveMaximum === upper ? round(upper - step) : upper;
  const middle = minimum !== undefined && maximum !== undefined ? round(Math.floor(round((minimum + maximum) / (2 * step))) * step) : undefined;
  return { minimum, maximum, middle, step };
}

export function scalarSeeds(node: SchemaNode): JsonValue[] {
  if (node.kind !== "scalar") return [];
  switch (node.type) {
    case "integer":
    case "number": {
      const { minimum, maximum, middle, step } = numericBounds(node);
      return [middle, minimum, maximum, step, 1, 0, -1].filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    }
    case "boolean": return [true, false];
    case "null": return [null];
    case "string": {
      const length = Math.max(node.minLength ?? 0, node.maxLength === 0 ? 0 : 1);
      if (length > 4096) return [];
      const fixed = node.pattern?.match(/^\^([A-Za-z0-9_.-]+)\$$/)?.[1];
      const count = Number(node.pattern?.match(/\{(\d+)\}/)?.[1] ?? length);
      return [fixed, ...["a","A","1","中"].map(s => s.repeat(Math.min(4096, count))), "", "abc", "test@example.com"]
        .filter((v): v is string => v !== undefined);
    }
  }
}

export function samples(node: SchemaNode, value: JsonValue, required: boolean, itemSeed: () => JsonValue | undefined): Sample[] {
  const result: Sample[] = [];
  if (node.kind === "scalar" && (node.type === "integer" || node.type === "number")) {
    const { minimum, maximum, step, middle } = numericBounds(node);
    if (middle !== undefined) result.push(["normal", middle]);
    if (minimum !== undefined) result.push(["minimum", minimum]);
    if (maximum !== undefined) result.push(["maximum", maximum]);
    if (minimum !== undefined) result.push(["below", Number((minimum - step).toPrecision(15))]);
    if (maximum !== undefined) result.push(["above", Number((maximum + step).toPrecision(15))]);
    if (minimum !== undefined && minimum >= 0) result.push(["negative", -1]);
    if (node.multipleOf) result.push(["multipleOf", Number(((minimum ?? 0) + step / 2).toPrecision(15))]);
    if (node.type === "integer") result.push(["fraction", 1.5]);
    result.push(["type", "abc"]);
  } else if (typeof value === "string") {
    const token = [...value][0] ?? "a";
    const length = (rule: string, size: number) => { if (size >= 0 && size <= 4096) result.push([rule, token.repeat(size)]); };
    if (node.minLength !== undefined) { length("minimum", node.minLength); length("minLength", node.minLength - 1); }
    if (node.maxLength !== undefined) { length("maximum", node.maxLength); length("maxLength", node.maxLength + 1); }
    if (node.pattern !== undefined) {
      for (const v of ["!", "0", "X", "a"]) result.push(["pattern", v.repeat(Math.max(1, [...value].length))]);
    }
    result.push(["empty", ""], ["type", 1]);
  } else if (Array.isArray(value) && node.kind === "array") {
    const first = value.length ? value[0] : node.maxItems !== undefined || node.uniqueItems ? itemSeed() : undefined;
    const size = (rule: string, n: number) => {
      if (n < 0 || n > 64 || (n > 0 && first === undefined)) return;
      const next = value.slice(0, n);
      while (next.length < n) {
        const i = next.length;
        next.push(!i || !node.uniqueItems ? first! : node.items.enum?.[i] ??
          (typeof first === "number" ? first + i : typeof first === "string" ? first + i : first!));
      }
      result.push([rule, next]);
    };
    if (node.minItems !== undefined) { size("minimum", node.minItems); size("minItems", node.minItems - 1); }
    if (node.maxItems !== undefined) { size("maximum", node.maxItems); size("maxItems", node.maxItems + 1); }
    if (node.uniqueItems && first !== undefined) result.push(["uniqueItems", [first, first, ...value.slice(2)]]);
    result.push(["type", "abc"]);
  } else result.push(["type", "abc"]);
  if (node.enum) {
    for (const v of node.enum.slice(0, 10)) result.push(["enum", v]);
    const values = new Set(node.enum);
    if (typeof value === "boolean") {
      if (!values.has(!value)) result.push(["outside", !value]);
    } else if (typeof value === "number" || typeof value === "string") {
      for (let i = 0; i <= values.size; i++) {
        const candidate = typeof value === "number" ? 987 + i : i ? "other" + i : "other";
        if (!values.has(candidate)) { result.push(["outside", candidate]); break; }
      }
    }
  }
  result.push(["null", null]);
  if (required) result.push(["missing", undefined]);
  return result;
}

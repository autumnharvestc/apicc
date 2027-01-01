import { compileRegex } from "@apitern/core/assert/regex";
import { ApiTestCaseSchema, builtinAssertDescriptors, validateSchemaValue,
  type ApiContract, type ApiRequest, type ApiTestCase, type Assertion, type SchemaNode } from "@apitern/core/schema";
import { reviewAssertion } from "./assertionReview.js";
import { caseBindings, caseTemplate } from "./caseParameters.js";

export interface CaseIssue {
  kind: "name" | "parameter" | "status" | "expected" | "type" | "duplicate" | "conflict" | "structure" | "override";
  field?: string;
}

const numberText = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i;
const statusText = /^[1-5]\d\d$/;
const numeric = (text: string) => numberText.test(text) && Number.isFinite(Number(text));
const control = /[\x00-\x1f\x7f]/;
const variable = /^\{\{\s*([\w.$-]+)\s*\}\}$/;

function conforms(text: string, schema: SchemaNode | undefined) {
  if (!schema || schema.kind !== "scalar" || schema.unsupported?.length) return true;
  let value: unknown = text;
  if (schema.type === "integer" || schema.type === "number") {
    if (!numeric(text) || (schema.type === "integer" && !Number.isSafeInteger(Number(text)))) return false;
    value = Number(text);
  } else if (schema.type === "boolean") {
    if (text !== "true" && text !== "false") return false;
    value = text === "true";
  } else if (schema.type === "null") {
    if (text !== "null") return false;
    value = null;
  }
  try { return validateSchemaValue(value, schema, { getModel: () => undefined }).pass; }
  catch { return false; }
}

function invalidParameter(request: ApiRequest, parameters: Record<string, string>): string | undefined {
  for (const [key, text] of Object.entries(parameters)) {
    if (!key.trim() || control.test(key) || text.length > 2048 || control.test(text)
      || [...text.matchAll(caseTemplate)].some(match => match[1] === key)) return key;
  }
  for (const { group, keys, template, schema } of caseBindings(request)) {
    // Unbound variables may be supplied by the environment or scripts at run time.
    if (!keys.every(key => Object.hasOwn(parameters, key) && !parameters[key]!.includes("{{"))) continue;
    const field = keys.join(" · ");
    const text = template.replace(caseTemplate, (_, key: string) => parameters[key]!);
    if (group === "path" || group === "pathParams") {
      if (!text.trim() || /^\.{1,2}$/.test(text)) return field;
      try { encodeURIComponent(text); } catch { return field; }
    }
    if (!conforms(text, schema)) return field;
  }
}

// Only infer a body scalar from an unambiguous inline response matching the *edited* status.
function responseSchema(contract: ApiContract, status: string | undefined, path: string) {
  if (!status || !statusText.test(status) || !/^(?:\$\.)?[\w-]+(?:\.[\w-]+)*$/.test(path)) return;
  const response = [status, status[0] + "XX", "default"]
    .map(code => contract.responses.find(item => item.status === code)).find(Boolean);
  if (response?.kind !== "inline") return;
  const json = Object.entries(response.content).filter(([mime]) => /[/+]json\b/i.test(mime));
  if (json.length !== 1) return;
  let schema = json[0]![1].schema;
  for (const field of path.replace(/^\$\./, "").split(".")) {
    if (schema?.kind !== "object" || !Object.hasOwn(schema.properties, field)) return;
    schema = schema.properties[field];
  }
  return schema;
}

function operandIssue(rule: Assertion, contract: ApiContract, status?: string): CaseIssue["kind"] | undefined {
  const { op, target, expected } = rule;
  const descriptor = Object.hasOwn(builtinAssertDescriptors, op) && builtinAssertDescriptors[op];
  if (!descriptor || (descriptor.targets && !descriptor.targets.includes(target))) return "type";
  if (expected === undefined) return descriptor.expectedRequired ? "expected" : undefined;
  if (descriptor.expectedFormat === "none") return "type";
  // Core resolves variable expressions at execution. Literal numeric and structured values can be checked now.
  if (variable.test(expected)) return;
  const scalarStatus = target === "status" && rule.match !== "all";
  if ((scalarStatus || (target === "responseTime" && rule.match !== "all")) && (op === "length" || op === "regex")) return "type";
  if (scalarStatus && (op === "eq" || op === "neq") && !statusText.test(expected)) return "status";
  if ((["lt", "lte", "gt", "gte"].includes(op) ||
       target === "responseTime" && ["eq", "neq"].includes(op)) && !numeric(expected)) return "type";
  if (descriptor.expectedFormat === "integer" &&
      (!/^(0|[1-9]\d*)$/.test(expected) || !Number.isSafeInteger(Number(expected)))) return "type";
  try {
    if (descriptor.expectedFormat === "pattern") compileRegex(expected, rule.options?.flags as string | undefined);
    if (descriptor.expectedFormat === "json" || descriptor.expectedFormat === "jsonArray") {
      const value: unknown = JSON.parse(expected);
      const array = descriptor.expectedFormat === "jsonArray";
      if (array && !Array.isArray(value)) return "type";
      const values = array && Array.isArray(value) ? value : [value];
      if (scalarStatus && (!values.length || values.some(v => typeof v !== "number" || !Number.isInteger(v) || v < 100 || v > 599))) return "status";
    }
    if (descriptor.expectedFormat === "xpath") {
      const end = expected.lastIndexOf("[==");
      document.createExpression(end < 0 ? expected : expected.slice(0, end), null);
    }
  } catch { return "expected"; }
  if (target === "bodyJson" && rule.match !== "all" && rule.path && op === "eq") {
    if (/(?:^|\.)code$/i.test(rule.path) && (!expected.trim() || control.test(expected))) return "expected";
    if (!conforms(expected, responseSchema(contract, status, rule.path))) return "type";
  }
}

// Validate the same draft that will be written, after request/authorization/retained assertion choices.
export function caseIssue(draft: ApiTestCase, contract: ApiContract): CaseIssue | undefined {
  if (!ApiTestCaseSchema.safeParse(draft).success) return { kind: "structure" };
  if (!draft.name.trim() || draft.name.length > 256 || control.test(draft.name)) return { kind: "name" };
  const invalid = invalidParameter(draft.requestOverride ?? contract.request, draft.parameters);
  if (invalid !== undefined) return { kind: "parameter", field: invalid };
  const status = draft.assertions.find(a => a.target === "status" && a.op === "eq" && a.match !== "all")?.expected;
  const prior: Assertion[] = [];
  for (const rule of draft.assertions) {
    const field = rule.path || rule.headerName || rule.cookieName || rule.target;
    const kind = operandIssue(rule, contract, status);
    if (kind) return { kind, field };
    const relation = reviewAssertion(prior, rule);
    if (relation.conflicts.length) return { kind: "conflict", field };
    if (relation.duplicate) return { kind: "duplicate", field };
    prior.push(rule);
  }
}

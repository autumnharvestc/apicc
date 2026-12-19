import { expect, it } from "vitest";
import * as core from "../../src/schema.js";

const integer = { kind: "scalar", type: "integer", minimum: 1, maximum: 5, default: 3 } as const;

it("checks typed values and locates the offending property, while interpreting text exactly once", () => {
  expect(core.checkConstraintInput(integer, "001", { location: "form" })).toEqual({ valid: true });
  expect(core.checkConstraintInput(integer, "1.00", { wireText: true })).toEqual({ valid: true });
  expect(core.checkConstraintInput(integer, "1.00")).toMatchObject({ valid: false, reason: "type" });
  expect(core.checkConstraintInput(integer, "7", { location: "query" })).toMatchObject({ valid: false, reason: "maximum" });
  expect(core.checkConstraintInput(integer, "{{page}}", { location: "path" })).toEqual({ valid: undefined, reason: "protected" });
  expect(core.checkConstraintInput(integer, "9007199254740993", { wireText: true })).toMatchObject({ valid: undefined });
  expect(core.checkConstraintInput({ kind: "object", properties: { lines: { kind: "array", items: integer } },
    required: [], additionalProperties: true }, { lines: [1, 7] })).toMatchObject({ valid: false, path: '$["lines"][1]', reason: "maximum" });
});

it("computes legal integer boundaries with fractional multiples and distinguishes current values from defaults", () => {
  const schema = { ...integer, exclusiveMinimum: 1, maximum: 7, multipleOf: 1.5, examples: [6] };
  const rows = core.constraintSamples(schema, { location: "query" });
  expect(rows).toEqual(expect.arrayContaining([
    { rule: "default", value: 3, valid: true }, { rule: "minimum", value: 3, valid: true },
    { rule: "maximum", value: 6, valid: true }, expect.objectContaining({ rule: "below", value: 0, valid: false }),
    expect.objectContaining({ rule: "above", value: 9, valid: false }), expect.objectContaining({ rule: "empty", value: "", valid: false }),
  ]));
  const noDefault = core.constraintSamples({ kind: "scalar", type: "number", maximum: 8 }, { location: "query" });
  expect(noDefault.some(row => ["default", "minimum", "below"].includes(row.rule))).toBe(false);
});

it("uses the named location to remove unsafe suggestions without confusing null, omissions and empty strings", () => {
  const schema: core.SchemaNode = { kind: "scalar", type: "string", enum: ["other", "abc", ".", "", "a;b", "bad\r\nX:x", "{{user}}"] };
  const path = core.constraintSamples(schema, { location: "path", required: true });
  for (const value of ["", ".", null, undefined, "{{user}}"]) expect(path.some(row => row.value === value)).toBe(false);
  const cookie = core.constraintSamples(schema, { location: "cookie" });
  expect(cookie.some(row => row.value === "bad\r\nX:x" || row.value === "a;b")).toBe(false);
  const query = core.constraintSamples(schema, { location: "query", required: true });
  expect(query.find(row => row.rule === "empty")).toMatchObject({ value: "", valid: true });
  expect(query.find(row => row.rule === "missing")).toMatchObject({ valid: false, reason: "required" });
  const outside = query.find(row => row.rule === "outside");
  expect(outside).toMatchObject({ valid: false, reason: "enum" });
  expect(schema.enum).not.toContain(outside?.value);
  expect(core.constraintSamples(schema).find(row => row.rule === "null")).toMatchObject({ value: null });
});

it("does not guess values for unresolved references or unsupported wire encodings", () => {
  const model: core.ModelAsset = { id: crypto.randomUUID(), formatVersion: 1, name: "Quantity", description: "", schema: integer };
  const ref: core.SchemaNode = { kind: "modelRef", modelId: model.id };
  expect(core.constraintSamples(ref)).toEqual([]);
  expect(core.checkConstraintInput(ref, "5", { wireText: true })).toEqual({ valid: undefined, reason: "reference" });
  expect(core.constraintSamples(ref, { wireText: true, resources: { models: [model] } })).toContainEqual({ rule: "maximum", value: 5, valid: true });
  const array: core.SchemaNode = { kind: "array", items: integer };
  expect(core.checkConstraintInput(array, "1,2", { location: "form" })).toMatchObject({ valid: undefined, reason: "transport" });
});

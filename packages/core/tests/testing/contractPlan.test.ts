import { applyProjectSave, projectSaveDependencies } from "../../src/collaboration/projectSave.js";
import { expect, it } from "vitest";
import { parseContractOpenapi } from "../../src/import/contractOpenapi.js";
import { ApiAssetSchema } from "../../src/contract/model.js";
import * as core from "../../src/schema.js";

const body = { type: "object", required: ["productId", "quantity"], properties: {
  productId: { type: "string", minLength: 1, maxLength: 32, example: "P-001" },
  quantity: { type: "integer", minimum: 1, maximum: 100, default: 1 },
  paymentMethod: { type: "string", enum: ["wechat", "alipay", "bank"] },
} };
export function orderAsset(schema: unknown = body, parameters: unknown[] = []) {
  const post = { parameters, requestBody: { required: true, content: { "application/json": { schema } } },
    responses: { 200: { description: "ok", content: { "application/json": { schema: body } } }, 400: { description: "bad" } } };
  const { project } = parseContractOpenapi({ openapi: "3.1.0", paths: { "/orders": { post } } });
  return project.collections[0]!.apis[0]!;
}
it("authorizes append-only case batches without permitting ordinary API updates to bypass case protections", () => {
  const { project } = parseContractOpenapi({ openapi: "3.1.0", paths: { "/orders": { post: { responses: { 200: { description: "ok" } } } } } });
  const collection = project.collections[0]!;
  const baseline = collection.apis[0]!;
  const target = { collectionId: collection.id, folderIds: [], apiId: baseline.contract.id };
  const [one, two] = core.adoptContractRows(core.planContractTests(orderAsset()).rows.slice(0,2), () => crypto.randomUUID());
  baseline.cases.push(one!);
  const submitted = { ...baseline, cases: [one!, two!] };
  const operation = { kind: "api" as const, target, baseline, submitted, appendContractCases: true as const };
  const change = { ...operation, dependencies: projectSaveDependencies(project, operation) };
  const result = applyProjectSave(project, change);
  expect(result.status).toBe("ready");
  if (result.status !== "ready") return;
  expect(result.project.collections[0]!.apis[0]!.cases).toHaveLength(2);
  expect(applyProjectSave(result.project, change)).toMatchObject({ status: "ready", changed: false });
  const { appendContractCases, ...ordinary } = operation;
  expect(applyProjectSave(project, { ...ordinary, dependencies: projectSaveDependencies(project, ordinary) }).status).toBe("conflict");
  const modified = { ...change, submitted: { ...submitted, cases: [{ ...one!, name: "rewritten" }, two!] } };
  expect(applyProjectSave(project, modified).status).toBe("conflict");
  const latest = structuredClone(project);
  latest.collections[0]!.apis[0]!.contract.request.path = "/new";
  expect(applyProjectSave(latest, change).status).toBe("conflict");
});
it("reviews 100 → 50 before a direct save and applies exactly one generated input without touching handwritten work", () => {
  const { project } = parseContractOpenapi({ openapi: "3.1.0", paths: { "/orders": { post: { responses: { 200: { description: "ok" } } } } } });
  const collection = project.collections[0]!, baseline = orderAsset();
  collection.apis = [baseline];
  const row = core.planContractTests(baseline).rows.find(item => item.field === "body.quantity" && item.input === 100)!;
  const [generated] = core.adoptContractRows([{ ...row, name: "Generated limit" }], () => crypto.randomUUID());
  const manual = structuredClone(generated!);
  manual.id = crypto.randomUUID(); manual.tags = []; manual.name = "Keep handwritten";
  manual.assertions = [{ id: "manual", op: "eq", target: "status", expected: "200", match: "first" }];
  baseline.cases = [generated!, manual];
  const before = structuredClone(baseline);
  const submitted = structuredClone(baseline), request = submitted.contract.request;
  if (request.protocol !== "http" || request.body.kind !== "json" || request.body.schema?.kind !== "object") throw Error("JSON expected");
  request.body.schema.properties.quantity!.maximum = 50;
  const rows = core.reviewEditedContract(baseline, submitted, project);
  const options = rows.filter(item => item.replace);
  expect(options.map(item => item.suggestion)).toEqual([50,51]);
  expect(options[0]).toMatchObject({ name: "Generated limit", field: "body.quantity", current: "upper", next: "invalid",
    boundary: { previous: 100, limit: 50, adjacent: 51 } });
  expect(rows.find(item => item.caseId === manual.id)?.replace).toBeFalsy();
  expect(baseline).toEqual(before);
  const target = { collectionId: collection.id, folderIds: [], apiId: baseline.contract.id };
  const save = (boundaryUpdates: string[]) => {
    const operation = { kind: "api" as const, target, baseline, submitted, boundaryUpdates };
    return { ...operation, dependencies: projectSaveDependencies(project, operation) };
  };
  const change = save([options[1]!.changeId!]);
  const result = applyProjectSave(project, change);
  if (result.status !== "ready") throw Error("Expected reviewed update");
  const saved = result.project.collections[0]!.apis[0]!;
  expect(saved.cases).toHaveLength(2);
  expect(saved.cases[0]).toMatchObject({ id: generated!.id, name: generated!.name, tags: ["OpenAPI","above"] });
  const updated = saved.cases[0]!.requestOverride;
  if (updated?.protocol !== "http" || updated.body.kind !== "json") throw Error("Expected updated JSON request");
  expect(JSON.parse(updated.body.content).quantity).toBe(51);
  expect(saved.cases[1]).toEqual(manual);
  expect(applyProjectSave(result.project, change)).toMatchObject({ status: "ready", changed: false });
  expect(applyProjectSave(project, save(options.map(item => item.changeId!))).status).toBe("conflict");
  expect(applyProjectSave(project, save(["f".repeat(64)])).status).toBe("conflict");
  const raced = structuredClone(project);
  raced.collections[0]!.apis[0]!.cases[0]!.name = "Another editor";
  expect(applyProjectSave(raced, change).status).toBe("conflict");
  expect(baseline).toEqual(before);
});

it("generates the ten independent quantity requests without predicting a status or rewriting the contract", () => {
  const api = orderAsset();
  const original = structuredClone(api);
  expect(core.planContractTests).toBeTypeOf("function");
  const plan = core.planContractTests(api);
  const rows = plan.rows.filter(r => r.field === "body.quantity" || r.rule === "baseline");
  expect(rows.map(r => [r.input, r.valid])).toEqual([
    [50, true], [1, true], [100, true], [0, false], [101, false], [-1, false], [1.5, false], ["abc", false], [null, false], [undefined, false],
  ]);
  expect(plan).toEqual(core.planContractTests(api));
  for (const row of rows) {
    const request = row.request;
    if (request.body.kind !== "json") throw Error("JSON required");
    expect(JSON.parse(request.body.content)).toEqual({ productId: "P-001", paymentMethod: "wechat", ...(row.input === undefined ? {} : { quantity: row.input }) });
  }
  const cases = core.adoptContractRows(rows, () => crypto.randomUUID());
  expect(cases.every(c => !c.assertions.length)).toBe(true);
  const saved = ApiAssetSchema.parse({ ...api, cases });
  expect(core.planContractTests(saved).rows.filter(row => row.duplicate)).toHaveLength(10);
  expect(api).toEqual(original);
});
it("refuses to rewrite an unsafe integer anywhere in the saved JSON body", () => {
  const api = orderAsset({ type: "object", required: ["quantity"], properties: {
    quantity: { type: "integer", minimum: 1, maximum: 100 },
  } });
  const request = api.contract.request;
  if (request.protocol !== "http" || request.body.kind !== "json") throw Error("JSON required");
  const content = '{"quantity":50,"items":[{"orderId":9007199254740993}]}';
  request.body.content = content;
  const plan = core.planContractTests(api);
  expect(plan.issues).toContain("unsupported · body");
  expect(plan.rows).toEqual([]);
  expect(request.body.content).toBe(content);
  const rounded = { ...request, body: { ...request.body, content: content.replace("993", "992") } };
  expect(core.requestInputKey(request)).not.toBe(core.requestInputKey(rounded));
  request.body.content = '{"quantity":50,"orderId":9007199254740991,"account":"9007199254740993","amount":0.5}';
  const minimum = core.planContractTests(api).rows.find(row => row.field === "body.quantity" && row.input === 1);
  if (!minimum) throw Error("minimum required");
  const [saved] = core.adoptContractRows([minimum], () => crypto.randomUUID());
  expect(saved?.requestOverride).toMatchObject({ body: { content: request.body.content.replace(":50", ":1") } });
});
it("does not round an integer parameter or offer unsafe numeric examples", () => {
  const api = orderAsset(body, [{ name: "id", in: "query", required: true, schema: { type: "integer" } }]);
  const request = api.contract.request;
  if (request.protocol !== "http") throw Error("HTTP required");
  request.query[0]!.value = "-9007199254740993";
  const plan = core.planContractTests(api);
  expect(plan.issues).toContain("unsupported · query.id");
  expect(plan.rows).toEqual([]);
  const choices = core.planContractTests(orderAsset({ type: "integer", enum: [1, 2 ** 53] }));
  expect(choices.issues).toContain("unsupported · body");
  expect(choices.rows.some(row => row.input === 1)).toBe(true);
  expect(choices.rows.some(row => row.input === 2 ** 53)).toBe(false);
});
it("rejects template-bearing seeds and reports sizes outside the bounded generation budget", () => {
  const unsafe = core.planContractTests(orderAsset({ type: "string", enum: ["{{privateValue}}"] }));
  expect(unsafe.rows).toEqual([]);
  expect(unsafe.issues.join()).toContain("protected");
  const huge = core.planContractTests(orderAsset({ type: "array", minItems: 64, items: { type: "string", minLength: 4096 } }));
  expect(huge.rows).toEqual([]);
  expect(huge.issues.join()).toContain("limit");
  const oversized = core.planContractTests(orderAsset({ type: "string", maxLength: 8200 }));
  expect(oversized.issues.join()).toContain("limit");
});
it("mutates each nested array position without changing its siblings or losing limits", () => {
  const plan = core.planContractTests(orderAsset({ type:"array", example:[[{quantity:10}], [{quantity:11},{quantity:12}]],
    items:{type:"array",items:{type:"object",properties:{quantity:{type:"integer",minimum:1,maximum:100}}}} }));
  const row = plan.rows.find(item => item.field === "body[1][1].quantity" && item.rule === "above");
  expect(row?.valid).toBe(false);
  expect(row?.request.body).toMatchObject({ content:'[[{"quantity":10}],[{"quantity":11},{"quantity":101}]]' });
  const large = core.planContractTests(orderAsset({type:"array",example:Array.from({length:96},(_,i)=>i),items:{type:"integer"}}));
  expect(large.rows.length).toBeLessThanOrEqual(128);
  expect(large.issues.join()).toContain("limit");
});
it("labels literal keys separately from array indexes in the plan", () => {
  const integer = { type: "integer", maximum: 10 };
  const plan = core.planContractTests(orderAsset({ type: "object", properties: {
    a: { type: "array", items: integer }, "a[0]": integer,
  } }));
  expect(plan.rows.filter(row => row.rule === "above").map(row => row.field).sort()).toEqual(['body.a[0]', 'body["a[0]"]']);
});
it("grows empty arrays with valid item seeds and isolates size violations", () => {
  const plan = core.planContractTests(orderAsset({ type: "array", maxItems: 3, example: [],
    items: { type: "object", required: ["qty"], properties: { qty: { type: "integer", minimum: 2 } } } }));
  const atMaximum = plan.rows.find(row => row.rule === "maximum");
  expect(atMaximum).toMatchObject({ valid: true, input: [{ qty: 2 }, { qty: 2 }, { qty: 2 }] });
  expect(plan.rows.find(row => row.rule === "maxItems")).toMatchObject({ valid: false, reason: "maxItems" });
});
it("does not label an array boundary as a uniqueness violation or vice versa", () => {
  const singleton = core.planContractTests(orderAsset({
    type: "array", minItems: 1, maxItems: 1, uniqueItems: true, items: { type: "integer" },
  }));
  expect(singleton.rows.some(row => row.rule === "uniqueItems")).toBe(false);
  expect(singleton.issues).toContain("unsupported · body");
  const uniqueObjects = core.planContractTests(orderAsset({ type: "array", minItems: 1, maxItems: 3, uniqueItems: true,
    example: [{ name: "fixed" }], items: { type: "object", additionalProperties: false,
      required: ["name"], properties: { name: { type: "string", enum: ["fixed"] } } } }));
  expect(uniqueObjects.rows.some(row => row.rule === "maximum")).toBe(false);
  expect(uniqueObjects.issues).toContain("unsupported · body");
  expect(uniqueObjects.rows.find(row => row.rule === "uniqueItems")).toMatchObject({ valid: false, reason: "uniqueItems" });
});
it("checks constraints before emitting negative samples and diagnoses impossible seeds", () => {
  expect(core.planContractTests).toBeTypeOf("function");
  const schema = { type: "object", properties: {
    price: { type: "number", exclusiveMinimum: 0, maximum: 0.5, multipleOf: 0.1 },
    code: { type: "string", minLength: 2, maxLength: 5, pattern: "^[a-z]+$" },
    list: { type: "array", items: { type: "integer", minimum: 1 }, minItems: 1, maxItems: 4, uniqueItems: true },
  } };
  const plan = core.planContractTests(orderAsset(schema));
  expect(plan.rows.map(row => row.rule)).toEqual(expect.arrayContaining(["minimum","maximum","multipleOf","minLength","maxLength","pattern","minItems","maxItems","uniqueItems"]));
  expect(plan.rows.find(r => r.field === "body.list[0]" && !r.valid)).toBeDefined();
  const invalid = core.planContractTests(orderAsset({ type: "integer", minimum: 4, maximum: 2 }));
  expect(invalid.rows).toEqual([]);
  expect(invalid.issues.join()).toContain("body");
});
it("rejects unsupported transport variants, leaves duplicate names in place and binds only chosen responses", () => {
  expect(core.planContractTests).toBeTypeOf("function");
  const api = orderAsset(body, [{ name: "q", in: "query", required: true, schema: { type: "integer", minimum: 1, maximum: 3 } }]);
  const plan = core.planContractTests(api);
  expect(plan.rows.filter(r => r.field === "query.q" && r.input === null)).toHaveLength(0);
  expect(plan.issues.join()).toContain("query.q");
  expect(plan.rows.find(r => r.field === "query.q" && r.input === 4)?.request.query[0]?.value).toBe("4");
  expect(plan.responses.map(r => [r.status,r.media])).toEqual([["200","application/json"],["400",""]]);
  expect(core.adoptContractRows([{ ...plan.rows[0]!, choices: [plan.responses[0]!] }], () => crypto.randomUUID())[0]?.assertions[0]).toMatchObject({ op: "schema", options: { allowedResponses: [{ status: "200", media: "application/json" }] } });
});

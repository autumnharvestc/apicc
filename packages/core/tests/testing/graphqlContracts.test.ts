import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import * as core from "../../src/schema.js";
import { createProjectSnapshot } from "../../src/assets/snapshot.js";
import { cloneProjectDefinition } from "../../src/assets/clone.js";
import { parseContractOpenapi } from "../../src/import/contractOpenapi.js";
import { materializeRequest } from "../../src/request/materialize.js";
import { decodeContractProjectFiles, encodeContractProjectFiles } from "../../src/storage/contractFiles.js";

const query = "query Search($filter: Filter!, $qty: Int! = 3, $tags: [String!]) { orders }\nquery Detail($id: ID!) { order }";
const body = { kind: "graphql" as const, query, operationName: "Search", variables: '{"filter":{"status":"paid","count":2},"qty":4}' };
const qty: core.SchemaNode = { kind: "scalar", type: "integer", minimum: 1, maximum: 5, default: 3 };
const schema: core.SchemaNode = { kind: "object", required: ["filter"], properties: {
  filter: { kind: "object", required: ["status"], properties: {
    status: { kind: "scalar", type: "string", enum: ["new", "paid"] }, count: { kind: "scalar", type: "integer", minimum: 1, maximum: 5 },
  }, additionalProperties: true },
  qty,
}, additionalProperties: false };

function fixture() {
  const post = { responses: { 200: { description: "OK" } } };
  const { project } = parseContractOpenapi({ openapi: "3.1.0", paths: { "/graphql": { post } } });
  const api = project.collections[0].apis[0];
  const request = api.contract.request as core.HttpRequest;
  request.baseUrl = "http://127.0.0.1";
  const graphql = { ...body, variableSchemas: { Search: structuredClone(schema) } };
  request.body = graphql;
  return { project, api, graphql };
}

it("infers only the selected GraphQL operation, including optional non-null defaults and list element nullability", () => {
  expect(core.graphqlOperationKey({ ...body, operationName: undefined })).toBeUndefined();
  expect(core.graphqlOperationKey({ ...body, operationName: "Unknown" })).toBeUndefined();
  expect(core.graphqlOperationKey({ ...body, operationName: "", query: "{ orders }" })).toBe("");
  expect(core.inferGraphqlVariables(body).schema).toMatchObject({ required: ["filter"], properties: {
    qty: { kind: "scalar", type: "integer", default: 3 },
    tags: { kind: "array", nullable: true, items: { kind: "scalar", type: "string" } },
    filter: { kind: "object", properties: { status: { type: "string" }, count: { type: "integer" } } },
  } });
  expect(core.inferGraphqlVariables({ ...body, operationName: "Detail" }).schema).toMatchObject({ required: ["id"] });
  expect(core.inferGraphqlVariables({ ...body, query: "query (" }).issues.length).toBeGreaterThan(0);
});

it("preserves operation, sibling variables and null versus omission in saved GraphQL cases", async () => {
  const { project, api, graphql } = fixture();
  expect(core.RequestBodySchema.safeParse(graphql).success).toBe(true);
  const rows = core.planContractTests(api).rows;
  const find = (name: string, rule: string) => rows.find(row => row.field === "body.variables." + name && row.rule === rule);
  expect(find("filter.status", "outside")).toMatchObject({ valid: false, reason: "enum" });
  expect(find("filter.count", "above")).toMatchObject({ input: 6, valid: false });
  expect(find("filter", "missing")).toMatchObject({ valid: false, reason: "required" });
  expect(find("qty", "missing")).toMatchObject({ valid: true });
  expect(find("qty", "default")).toMatchObject({ input: 3, valid: true });
  expect(find("qty", "null")).toMatchObject({ input: null, valid: false });
  api.cases = core.adoptContractRows([find("qty", "missing")!, find("qty", "null")!, find("filter.count", "above")!], randomUUID);
  const restored = await decodeContractProjectFiles(encodeContractProjectFiles(project).files);
  expect(restored.problems).toEqual([]);
  const saved = restored.project!.collections[0].apis[0];
  expect(saved.contract.request).toMatchObject({ body: graphql });
  const snapshot = createProjectSnapshot(restored.project!);
  const requests = saved.cases.map(entry => {
    const runtime = materializeRequest(saved.contract, snapshot.context, {
      globals: {}, resolve: value => value, credentials: { versions: {}, resolve: () => "" },
    }, entry.requestOverride);
    if (runtime.protocol !== "http" || runtime.body?.kind !== "json") throw Error("Expected GraphQL over JSON");
    expect(runtime.headers["Content-Type"]).toBe("application/json");
    return JSON.parse(runtime.body.content);
  });
  const expected = { query, operationName: "Search" };
  const filter = { status: "paid", count: 2 };
  expect(requests).toEqual([
    { ...expected, variables: { filter } }, { ...expected, variables: { filter, qty: null } },
    { ...expected, variables: { filter: { status: "paid", count: 6 }, qty: 4 } },
  ]);
  graphql.operationName = "Detail";
  expect(core.planContractTests(api).rows.some(row => row.field.includes("qty"))).toBe(false);
  graphql.variables = "[]";
  expect(core.planContractTests(api).issues).toContain("transport · GraphQL");
});

it("tracks and rewrites GraphQL variable schema model references when cloning", () => {
  const { project, api, graphql } = fixture();
  const id = randomUUID();
  project.models.push({ id, formatVersion: 1, name: "QueryInputs", description: "", schema });
  graphql.variableSchemas.Search = { kind: "modelRef", modelId: id };
  expect(core.referencesFromApiAsset(api)).toContainEqual(expect.objectContaining({ targetId: id }));
  const clone = cloneProjectDefinition(project, { newId: () => randomUUID() }).project;
  expect(clone.collections[0].apis[0].contract.request).toMatchObject({ body: { variableSchemas: { Search: { modelId: clone.models[0].id } } } });
});

it("keeps protected nested inputs out of the baseline, parent, child and default samples without changing siblings", () => {
  const { api, graphql } = fixture();
  graphql.query = "query Search($payload: Input!) { orders }";
  const data = { payload: { password: 777, size: 2, page: [{ clientSecret: "hidden", userPassword: 987654, limit: 4 }] } };
  graphql.variables = JSON.stringify(data);
  const inferred = core.inferGraphqlVariables(graphql).schema!;
  graphql.variableSchemas.Search = inferred;
  if (inferred.kind !== "object" || inferred.properties.payload.kind !== "object") throw Error("payload expected");
  inferred.properties.payload.default = { password: 778, size: 2 };
  inferred.properties.payload.examples = [{ password: 779, size: 3 }];
  inferred.properties.payload.properties.size.maximum = 5;
  const plan = core.planContractTests(api);
  expect(plan.issues).toContain("protected · body.variables.payload.password");
  const previews = plan.rows.map(({request: _request, ...preview}) => preview);
  expect(JSON.stringify(previews)).not.toMatch(/777|778|779|hidden|password|clientSecret|userPassword|987654/);
  const row = plan.rows.find(item => item.field === "body.variables.payload.size" && item.rule === "above");
  expect(row?.request.body).toMatchObject({ variables: JSON.stringify({ payload: {...data.payload, size: 6} }) });
  for (const item of plan.rows) {
    if (item.request.body.kind !== "graphql") throw Error("GraphQL expected");
    const payload = JSON.parse(item.request.body.variables!).payload;
    expect(payload.password).toBe(777);
    expect(payload.page[0].clientSecret).toBe("hidden");
    expect(payload.page[0].userPassword).toBe(987654);
  }
  expect(graphql.variables).toBe(JSON.stringify(data));
});

it("filters defaults and examples with protected object keys even without supplied variables", () => {
  const { graphql, api } = fixture();
  graphql.query = "query Search($payload: Input!) { orders }";
  graphql.variables = "{}";
  graphql.variableSchemas.Search = {
    kind: "object", required: ["payload"], additionalProperties: false, properties: {
      payload: { kind: "object", required: [], additionalProperties: true,
        properties: { userPassword: {kind:"scalar",type:"integer",default:998877}, size: qty },
        examples:[{ "{{private}}": "template-value" }], default: {password:112233} },
    },
  };
  const plan = core.planContractTests(api);
  expect(JSON.stringify(plan.rows.map(row => [row.field,row.input]))).not.toMatch(/private|template-value|112233|998877|userPassword/);
  expect(plan.rows.some(row => row.field.endsWith(".size"))).toBe(true);
});

it("omits protected nested defaults even inside lists and skips sensitive missing fields in seeds", () => {
  const { api, graphql } = fixture();
  graphql.query = 'query Search($payload: Input = {entries:[{password:777},{apiKey:"hidden"}]}, $qty: Int = 4) { orders }';
  graphql.variables = "{}";
  const preview = core.inferGraphqlVariables(graphql);
  expect(preview.issues).toContain("protected · payload");
  expect(JSON.stringify(preview)).not.toMatch(/777|hidden/);
  expect(preview.schema).toMatchObject({properties:{qty:{default:4}}});
  graphql.variableSchemas.Search = preview.schema!;
  const plan = core.planContractTests(api);
  expect(plan.rows.some(row => row.field === "body.variables.qty")).toBe(true);
  expect(plan.rows.some(row => row.field.includes("password"))).toBe(false);
  expect(JSON.stringify(plan.rows.map(row => row.input))).not.toMatch(/777|hidden|password|apiKey/);
});

it.each([
  "query Search($qty: Int! = 3) { orders }",
  "query Search($filter: Filter!, $qty: String! = \"3\") { orders }",
  "query Search($filter: Filter!, $qty: [Int!]!) { orders }",
  "query Search($filter: Filter!, $qty: Int!) { orders }",
  "query Search($filter: Filter!, $qty: Int! = 4) { orders }",
  "query Search($filter: Filter!, $qty: Int! = 3, $other: String!) { orders }",
])("requires confirmation after an incompatible edit to %s", newQuery => {
  const { api, graphql } = fixture();
  graphql.query = newQuery;
  const before = structuredClone(graphql);
  const plan = core.planContractTests(api);
  expect(plan.rows.some(row => row.field.startsWith("body.variables"))).toBe(false);
  expect(plan.issues).toContain("graphqlChanged · GraphQL");
  expect(graphql).toEqual(before);
});

it("checks the list element type and nullability against the selected variable definition", () => {
  const { api, graphql } = fixture();
  graphql.variableSchemas.Search = core.inferGraphqlVariables(graphql).schema!;
  expect(core.planContractTests(api).issues).not.toContain("graphqlChanged · GraphQL");
  for (const type of ["[Int!]", "[String]", "[String!]!"]) {
    graphql.query = query.replace("[String!]", type);
    expect(core.planContractTests(api).issues).toContain("graphqlChanged · GraphQL");
  }
});

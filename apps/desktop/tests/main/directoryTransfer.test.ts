import { describe, expect, it } from "vitest";
import type { ApiAsset, ContractFolder } from "@apicc/core";
import { applyDirectoryChange, duplicateAsset, type DirectoryChange } from "../../src/shared/directoryChange.js";
import { transferDependencies } from "../../src/shared/directoryTransfer.js";
import { IDS, makeApi, makeWorkspace, projectOne, projectTwo, uuid } from "./helpers/contract-assets.js";

function setup() {
  const workspace = makeWorkspace();
  const from = projectOne(workspace), to = projectTwo(workspace);
  const parent = from.collections[0]!, target = to.collections[0]!;
  const api = makeApi(uuid(850), "Orders");
  parent.apis.push(api);
  const request = api.contract.request;
  if (request.protocol !== "http") throw Error("Expected HTTP");
  const command: Extract<DirectoryChange, { kind: "copy" }> = {
    kind: "copy", type: "api", parent: parent.id, target: target.id, ids: [api.contract.id],
    includeCases: true, includeDependencies: true,
  };
  function preview(includeCases = true, folders: ContractFolder[] = []) {
    return transferDependencies(from, to, [duplicateAsset(api, includeCases)], false, true, folders);
  }
  function submit(includeCases = true) {
    const candidate = structuredClone(to);
    const receipt = applyDirectoryChange(candidate, { ...command, includeCases }, from);
    const copy = candidate.collections[0]!.apis.find(item => item.contract.id === receipt.ids[0])!;
    return { copy, candidate };
  }
  return { from, to, api, request, testCase: api.cases[0]!, preview, submit, command };
}

describe("cross-project dependency checks", () => {
  it("only maps selected project keys and case scopes, preserving escapes and isolating values", () => {
    const { from, to, request, testCase, preview, submit, command } = setup();
    to.variables = { region: "hidden-example", area: "also-hidden" };
    to.environments = [{ id: uuid(871), name: "target", variables: {}, baseUrls: {} }];
    testCase.scope = "dev";
    request.path = "/{{region}}";
    request.query = [{ kind: "inline", required: false, id: uuid(870), description: "", schema: { kind: "scalar", type: "string" }, name: "test", value: "\\{{region}}-{{ region }}", enabled: true }];
    expect(preview().blocked.sort()).toEqual(["environment · dev", "variable · region"]);
    expect(preview().choices?.find(choice => choice.kind === "variable")?.options.map(o => o.value)).toEqual(["region", "area"]);
    expect(JSON.stringify(preview())).not.toContain("hidden");
    expect(preview().choices?.find(choice => choice.kind === "environment")?.options).toEqual([{ value: uuid(871), label: "target" }]);
    expect(() => submit()).toThrow("directory-dependency");
    command.mappings = [{ kind: "variable", source: "region", target: "area" },
      { kind: "environment", source: "dev", target: uuid(871) }];
    const { copy } = submit();
    expect(copy.contract.request.path).toBe("/{{area}}");
    expect(copy.contract.request.query[0]?.value).toBe("\\{{region}}-{{area}}");
    expect(copy.cases[0]?.scope).toBe("target");
    expect(JSON.stringify(copy)).not.toContain("hidden");
    expect(request.path).toBe("/{{region}}");
    expect(testCase.scope).toBe("dev");
    expect(from.variables).not.toHaveProperty("area");
    to.variables = {};
    expect(() => submit()).toThrow("directory-dependency");
    to.variables = { area: "" };
    to.environments = [];
    expect(() => submit()).toThrow("directory-dependency");
  });

  it("refuses many-to-one environment mappings and unknown approvals", () => {
    const { to, testCase, api, command, submit } = setup();
    to.environments = [{ id: uuid(871), name: "target", variables: {}, baseUrls: {} }];
    testCase.scope = "dev";
    api.cases.push({ ...structuredClone(testCase), scope: "test" });
    command.mappings = ["dev","test"].map(source => ({ kind: "environment", source, target: uuid(871) }));
    expect(() => submit()).toThrow("directory-dependency");
    api.cases.pop();
    expect(() => submit()).toThrow("directory-dependency");
  });

  it("does not rebind runtime values, dynamic tokens, or the environment address", () => {
    const { request, testCase, to, submit, preview, command } = setup();
    request.path = "/{{tenant}}/{{$uuid}}";
    request.baseUrl = "{{baseUrl}}";
    testCase.parameters = { tenant: "per-case" };
    to.variables = { area: "not-the-runtime-value" };
    expect(preview().blocked).toEqual([]);
    expect(submit().copy.contract.request).toMatchObject({ path: request.path, baseUrl: "{{baseUrl}}" });
    command.mappings = [{ kind: "variable", source: "tenant", target: "area" }];
    expect(() => submit()).toThrow("directory-dependency");
  });

  it("rejects a project binding shadowed by module, environment or a copied dataset", () => {
    const { from, to, request, testCase, submit, command } = setup();
    request.path = "/{{region}}";
    to.variables = { area: "intended" };
    command.mappings = [{ kind: "variable", source: "region", target: "area" }];
    expect(submit().copy.contract.request.path).toBe("/{{area}}");
    to.collections[0]!.variables = { area: "module" };
    expect(() => submit()).toThrow("directory-dependency");
    to.collections[0]!.variables = {};
    to.environments = [{ id: uuid(873), name: "dev", variables: { area: "env" }, baseUrls: {} }];
    expect(() => submit()).toThrow("directory-dependency");
    to.environments = [];
    from.datasets = [{ formatVersion: 1, id: uuid(855), name: "Rows", columns: ["area"], rows: [{ area: "data" }] }];
    testCase.dataDriver = { kind: "dataset", datasetId: uuid(855) };
    expect(() => submit()).toThrow("directory-dependency");
    request.path = "/{{area}}";
    delete command.mappings;
    expect(submit().copy.contract.request.path).toBe("/{{area}}");
  });

  it("blocks binary bodies even when cases are omitted and never reveals the file path", () => {
    const { request, preview, submit } = setup();
    request.body = { kind: "binary", file: { path: "private/upload.bin" }, contentType: "application/octet-stream" };
    expect(preview(false).blocked).toEqual(["file"]);
    expect(() => submit(false)).toThrow("directory-dependency");
  });

  it.each(["binary", "multipart"] as const)("checks %s files inside a copied case override only", kind => {
    const { request, testCase, preview, submit } = setup();
    testCase.requestOverride = { ...request, body: kind === "binary"
      ? { kind, file: { path: "private/upload.bin" }, contentType: "application/octet-stream" }
      : { kind, entries: [{ kind: "file", name: "upload", id: uuid(851), enabled: false, file: { path: "private/image.png" } }] } };
    expect(preview().blocked).toEqual(["file"]);
    expect(() => submit()).toThrow("directory-dependency");
    expect(preview(false).blocked).toEqual([]);
    expect(submit(false).copy.cases[0]!.requestOverride).toBeUndefined();
  });

  it.each(["csv", "json"] as const)("blocks a selected case's %s file driver", format => {
    const { testCase, preview, submit } = setup();
    testCase.dataDriver = { sourcePath: "private/data." + format, format };
    expect(preview().blocked).toEqual(["file"]);
    expect(() => submit()).toThrow("directory-dependency");
    expect(preview(false).blocked).toEqual([]);
    expect(submit(false).copy.cases[0]!.dataDriver).toBeUndefined();
  });

  it.each(["missing", "same name"])("refuses to transfer an environment-scoped case to a project with %s", target => {
    const { to, testCase, preview, submit } = setup();
    testCase.scope = "dev";
    to.environments = target === "missing" ? [] : [{ id: uuid(852), name: "dev", baseUrls: {}, variables: {} }];
    expect(preview().blocked).toEqual(["environment · dev"]);
    expect(() => submit()).toThrow("directory-dependency");
    expect(preview(false).blocked).toEqual([]);
    expect(submit(false).copy.cases[0]!.scope).toBe("base");
  });

  it("preserves business data resembling dependencies inside examples, schema defaults and dataset rows", () => {
    const { from, api, request, testCase, preview, submit } = setup();
    const value = { kind: "file", filePath: "sample", id: "mock-id", policy: "mock", label: "{{sample}}" };
    api.contract.responses.push({
      kind: "inline", id: uuid(853), status: "200", description: "ok", headers: {},
      content: { "application/json": { examples: [{ kind: "inline", id: uuid(854), name: "example", value }] } },
    });
    request.body = { kind: "json", content: "{}", schema: { kind: "scalar", type: "string", default: "{{sample}}" } };
    from.datasets = [{ formatVersion: 1, id: uuid(855), name: "Rows", columns: ["payload"], rows: [{ payload: value }] }];
    testCase.dataDriver = { kind: "dataset", datasetId: uuid(855) };
    expect(preview()).toEqual({ required: ["dataset · Rows"], blocked: [] });
    const { copy, candidate } = submit();
    expect(copy.contract.responses[0]).toMatchObject({ content: { "application/json": { examples: [{ value }] } } });
    expect(candidate.datasets?.find(d => d.name === "Rows")?.rows[0]?.payload).toEqual(value);
    const driver = copy.cases[0]!.dataDriver;
    expect(driver).toMatchObject({ kind: "dataset", datasetId: candidate.datasets!.find(d => d.name === "Rows")!.id });
    expect(driver).not.toEqual(testCase.dataDriver);
  });

  it("checks nested folder settings without scanning omitted cases in the source tree", () => {
    const { from, to, api, testCase, preview } = setup();
    testCase.scope = "dev";
    const folder = (id: string, apis: ApiAsset[]): ContractFolder => ({
      id, name: "Orders", folders: [], apis, preOperations: [], postOperations: [],
    });
    const child = folder(uuid(856), [api]), parent = folder(uuid(857), []);
    parent.folders.push(child);
    expect(preview(false, [parent]).blocked).toEqual([]);
    child.settings = { auth: { kind: "componentRef", expectedKind: "auth", componentId: IDS.auth } };
    expect(preview(false, [parent]).blocked).toEqual(["credential"]);
    const target = structuredClone(to);
    expect(() => transferDependencies(from, target, [], true, false, [structuredClone(parent)])).toThrow("directory-dependency");
    expect(target).toEqual(to);
    child.settings = { auth: { kind: "bearer", token: { id: "local", policy: "test-auto" } } };
    expect(preview(false, [parent]).blocked).toEqual(["credential"]);
    child.settings = { pathPrefix: "{{region}}" };
    expect(preview(false, [parent]).blocked).toEqual(["variable · region"]);
  });

  it("keeps escaped query text separate from runtime variables and protects inline authentication", () => {
    const { request, preview, submit } = setup();
    request.query.push({ kind: "inline", id: uuid(858), name: "sample", required: false, enabled: true,
      schema: { kind: "scalar", type: "string" }, description: "{{example}}", value: "\\{{sample}}" });
    expect(preview().blocked).toEqual([]);
    request.query[0]!.value = "{{region}}";
    request.auth = { kind: "apikey", name: "key", placement: "query", value: { id: "local", policy: "test-auto" } };
    expect(preview().blocked.sort()).toEqual(["credential", "variable · region"]);
    expect(() => submit()).toThrow("directory-dependency");
  });
});

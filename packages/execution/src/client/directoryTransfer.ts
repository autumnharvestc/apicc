import {
  referencesFromApiAsset,
  referencesFromComponentAsset,
  referencesFromModelAsset,
  type AssetReference,
} from "@apitern/core/schema";
import type { ApiAsset, ApiRequest, AuthBinding, ContractFolder, ContractProject } from "@apitern/core";
type MappingChoice = Omit<DirectoryMapping, "target"> & { key: string; fixed: boolean; options: { value: string; label: string }[] };
export type Transfer = { required: string[]; blocked: string[]; choices?: MappingChoice[]; caseInputs?: string[] };
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

// Only executable fields own dependencies. Response examples, schema defaults and
// dataset values can contain arbitrary objects that resemble file or secret refs.
export type DirectoryMapping = { kind: "variable" | "environment"; source: string; target: string };

const reservedNames = new Set(["baseUrl", "$timestamp", "$isoTimestamp", "$uuid", "$randomInt"]);
function caseInputs(project: ContractProject, asset: ApiAsset) {
  return asset.cases.map(row => {
    const keys = new Set(Object.keys(row.parameters));
    const driver = row.dataDriver;
    if (driver && "datasetId" in driver) {
      for (const col of project.datasets?.find(item => item.id === driver.datasetId)?.columns ?? []) keys.add(col);
    }
    return keys;
  });
}
function shadowedKeys(from: ContractProject, to: ContractProject, assets: ApiAsset[], target?: string) {
  const module = to.collections.find(item => item.id === target?.split("/")[0]);
  const names = new Set(Object.keys(module?.variables ?? {}));
  for (const item of to.environments) for (const key of Object.keys(item.variables)) names.add(key);
  for (const asset of assets) for (const set of caseInputs(from, asset)) for (const key of set) names.add(key);
  return names;
}
function mappingTargets(project: ContractProject, kind: DirectoryMapping["kind"]) {
  if (kind === "variable") return Object.keys(project.variables)
    .filter(key => /^[\w.$-]+$/.test(key)).map(key => ({ value: key, label: key }));
  return project.environments.filter(env => env.name && env.name !== "base" &&
    project.environments.filter(row => row.name === env.name || row.id === env.id).length === 1)
    .map(env => ({ value: env.id, label: env.name }));
}

function inspectDependencies(blocked: Set<string>, from: ContractProject, to: ContractProject, mappings: DirectoryMapping[], shadowed: Set<string>) {
  const options = {
    variable: mappingTargets(to, "variable").filter(opt => !shadowed.has(opt.value) && !reservedNames.has(opt.value)),
    environment: mappingTargets(to, "environment"),
  };
  let localKeys: Set<string>[] = [];
  let defaultRequest = false;
  const runtimeInputs = new Set<string>();
  const selected = new Map<string, string>(), used = new Set<string>();
  const destinations = new Set<string>();
  const choices = new Map<string, MappingChoice>();
  for (const { kind, source, target } of mappings) {
    const key = kind + " · " + source;
    const option = options[kind].find(item => item.value === target);
    if (!option || selected.has(key) || destinations.has(kind + " · " + target)) throw Error("directory-dependency");
    selected.set(key, option.label);
    destinations.add(kind + " · " + target);
  }
  function resolve(kind: DirectoryMapping["kind"], source: string, fixed = false) {
    const key = kind + " · " + source;
    if (kind === "variable") {
      if (reservedNames.has(source)) {
        if (source !== "baseUrl" && (Object.hasOwn(to.variables, source) || Object.hasOwn(from.variables, source) || shadowed.has(source)))
          blocked.add("shadow · " + source);
        return source;
      }
      // Case parameters and dataset columns travel with the case. Never turn
      // a partial runtime override into an unrelated project-level binding.
      if (localKeys.some(keys => keys.has(source))) {
        if (!localKeys.every(keys => keys.has(source))) blocked.add("shadow · " + source);
        else if (defaultRequest) runtimeInputs.add(source);
        return source;
      }
    }
    const next = selected.get(key);
    if (!next) {
      blocked.add(key);
      // One mapping applies to every use of this source. Intersect across
      // cases without hiding extraction names from unrelated, earlier inputs.
      const prior = choices.get(key);
      const candidates = prior?.options ?? options[kind];
      const available = kind === "variable"
        ? candidates.filter(option => !localKeys.some(keys => keys.has(option.value)))
        : candidates;
      choices.set(key, { kind, source, key, fixed: fixed || !!prior?.fixed, options: available });
    }
    else {
      if (kind === "variable" && localKeys.some(keys => keys.has(next))) blocked.add("shadow · " + next);
      used.add(key);
    }
    return next ?? source;
  }
  // Preserve the stored representation, including escaped literal query tokens.
  // Only rewrite request templates. Never rewrite arbitrary script source code.
  function template<T extends string | undefined>(value: T, query = false, fixed = false): T {
    if (!value) return value;
    return value.replace(/\{\{\s*([\w.$-]+)\s*\}\}/g, (token, variable: string, offset: number) => {
      if (query) {
        let start = offset;
        while (start > 0 && value[start - 1] === "\\") start--;
        if ((offset - start) % 2) return token;
      }
      const next = resolve("variable", variable, fixed);
      if (fixed && next !== variable) throw Error("directory-dependency");
      return next === variable ? token : "{{" + next + "}}";
    }) as T;
  }
  function complete() {
    if (used.size !== mappings.length) throw Error("directory-dependency");
  }
  function auth(binding?: AuthBinding) {
    if (!binding || binding.kind === "none" || binding.kind === "componentRef") return;
    blocked.add("credential");
    if (binding.kind === "basic") template(binding.username);
    if (binding.kind === "apikey") template(binding.name);
  }
  function request(value: ApiRequest) {
    auth(value.auth);
    value.baseUrl = template(value.baseUrl);
    value.path = template(value.path);
    for (const row of [...value.pathParams, ...value.headers, ...value.cookies]) row.value = template(row.value);
    for (const row of value.query) row.value = template(row.value, true);
    if (value.protocol === "websocket") { value.message = template(value.message); return; }
    if (value.protocol === "soap") {
      value.soapAction = template(value.soapAction);
      value.envelope = template(value.envelope); return;
    }
    const body = value.body;
    switch (body.kind) {
      case "none": return;
      case "binary": blocked.add("file"); return;
      case "multipart":
        for (const entry of body.entries) {
          if (entry.kind === "file") blocked.add("file");
          else entry.value = template(entry.value);
        }
        return;
      case "urlencoded":
        for (const field of body.fields) field.value = template(field.value);
        return;
      case "graphql":
        body.query = template(body.query);
        body.variables = template(body.variables);
        body.operationName = template(body.operationName);
        return;
      default: body.content = template(body.content);
    }
  }
  function asset(item: ApiAsset) {
    const layers = caseInputs(from, item);
    // A request override never supplies bindings to the default request.
    localKeys = layers.filter((_, index) => !item.cases[index]!.requestOverride);
    defaultRequest = true;
    request(item.contract.request);
    defaultRequest = false;
    for (const [index, testCase] of item.cases.entries()) {
      localKeys = [layers[index]!];
      // Environment names are only meaningful in the source project.
      if (testCase.scope !== "base") testCase.scope = resolve("environment", testCase.scope);
      if (testCase.dataDriver && "sourcePath" in testCase.dataDriver) blocked.add("file");
      if (testCase.requestOverride) request(testCase.requestOverride);
      for (const op of [...testCase.preOperations, ...testCase.postOperations]) template(op.content, false, true);
      for (const [name, parameter] of Object.entries(testCase.parameters)) testCase.parameters[name] = template(parameter);
      // The runner publishes response extractions after the post-script, before assertions.
      localKeys = [new Set([...layers[index]!, ...(testCase.extractors ?? []).map(item => item.name)])];
      for (const assertion of testCase.assertions) if (assertion.expected !== undefined) assertion.expected = template(assertion.expected);
    }
    localKeys = [];
  }
  function folder(node: ContractFolder) {
    auth(node.settings?.auth);
    if (node.settings?.pathPrefix) node.settings.pathPrefix = template(node.settings.pathPrefix);
    for (const row of node.settings?.headers ?? []) row.value = template(row.value);
    for (const row of node.settings?.query ?? []) row.value = template(row.value, true);
    for (const op of [...node.preOperations, ...node.postOperations]) template(op.content, false, true);
  }
  return { asset, folder, auth, complete, choices, runtimeInputs };
}

// Same-project moves can leave request templates without their source module's variables.
export function missingModuleVariables(project: ContractProject, parent: string, target: string, assets: ApiAsset[], includeCases: boolean) {
  const origin = project.collections.find(row => row.id === parent.split("/")[0]);
  const destination = project.collections.find(row => row.id === target.split("/")[0]);
  if (!origin || !destination || origin === destination) return [];
  const missing = new Set(Object.keys(origin.variables)
    .filter(name => !Object.hasOwn(destination.variables, name) && !Object.hasOwn(project.variables, name)));
  if (!missing.size) return [];
  const inspector = inspectDependencies(new Set(), project, project, [], new Set());
  for (const asset of assets) inspector.asset(clone(includeCases ? asset : { ...asset, cases: [] }));
  return [...inspector.choices.values()].filter(row => row.kind === "variable" && missing.has(row.source)).map(row => row.source);
}

// Resolve by typed IDs and follow the dependency graph before publishing any new identity.
// A project-local credential or a file is never transferred as a side effect of an API copy.
export function transferDependencies(
  from: ContractProject,
  to: ContractProject,
  assets: ApiAsset[],
  allow: boolean,
  preview = false,
  folders: ContractFolder[] = [],
  mappings: DirectoryMapping[] = [],
  target?: string,
): Transfer {
  const required = new Set<string>(),
    blocked = new Set<string>();
  const queue = assets.flatMap(referencesFromApiAsset);
  const inspect = inspectDependencies(blocked, from, to, mappings, shadowedKeys(from, to, assets, target));
  assets.forEach(inspect.asset);
  const bindings: [unknown, AssetReference[]][] = [];
  function config(folder: ContractFolder) {
    const auth = folder.settings?.auth;
    if (auth?.kind === "componentRef") {
      const edge: AssetReference = {
        targetId: auth.componentId,
        expectedKind: "auth",
        ownerId: folder.id,
        path: "settings.auth.componentId",
      };
      bindings.push([folder, [edge]]);
      queue.push(edge);
    }
    inspect.folder(folder);
    folder.folders.forEach(config);
  }
  folders.forEach(config);
  const ids = new Map<string, string>();
  const additions: (() => void)[] = [];
  const key = (ref: AssetReference) => ref.expectedKind + ":" + ref.targetId;
  for (const ref of queue) {
    if (ids.has(key(ref))) continue;
    const id = crypto.randomUUID();
    ids.set(key(ref), id);
    const missing = () => blocked.add(ref.expectedKind + " · " + ref.targetId.slice(0, 8));
    if (ref.expectedKind === "dataset") {
      const data = from.datasets?.find((item) => item.id === ref.targetId);
      if (!data) {
        missing();
        continue;
      }
      const duplicate = { ...clone(data), id };
      required.add("dataset · " + data.name);
      additions.push(() => {
        (to.datasets ??= []).push(duplicate);
      });
    } else if (ref.expectedKind === "model") {
      const model = from.models.find((item) => item.id === ref.targetId);
      if (!model) {
        missing();
        continue;
      }
      const duplicate = { ...clone(model), id };
      required.add("model · " + model.name);
      const edges = referencesFromModelAsset(model);
      bindings.push([duplicate, edges]);
      queue.push(...edges);
      additions.push(() => to.models.push(duplicate));
    } else {
      const part = from.components.find((item) => item.id === ref.targetId && item.kind === ref.expectedKind);
      if (!part) {
        missing();
        continue;
      }
      const duplicate = { ...clone(part), id };
      required.add(part.kind + " · " + part.name);
      const edges = referencesFromComponentAsset(part);
      bindings.push([duplicate, edges]);
      queue.push(...edges);
      if (part.kind === "auth") inspect.auth(part.definition);
      additions.push(() => to.components.push(duplicate));
    }
  }
  // Only graph edges are writable. Arbitrary examples, defaults and datasets may
  // themselves contain {kind: "componentRef"} as ordinary customer data.
  function remap(root: unknown, refs: AssetReference[]) {
    for (const ref of refs) {
      const next = ids.get(key(ref));
      const parts: string[] = [];
      let consumed = 0;
      for (const match of ref.path.matchAll(/(?:^|\.)(\w+)|\[(\d+|"(?:[^"\\]|\\.)*")\]/g)) {
        if (match.index !== consumed) throw Error("directory-dependency");
        consumed += match[0].length;
        parts.push(match[1] ?? String(JSON.parse(match[2]!)));
      }
      if (!next || consumed !== ref.path.length || !parts.length) throw Error("directory-dependency");
      let target = root;
      for (const part of parts.slice(0, -1)) {
        if (!target || typeof target !== "object" || !Object.hasOwn(target, part)) throw Error("directory-dependency");
        target = (target as Record<string, unknown>)[part];
      }
      const field = parts.at(-1)!;
      if (
        !target ||
        typeof target !== "object" ||
        !Object.hasOwn(target, field) ||
        (target as Record<string, unknown>)[field] !== ref.targetId
      )
        throw Error("directory-dependency");
      (target as Record<string, unknown>)[field] = next;
    }
  }
  if (!preview) {
    inspect.complete();
    if (blocked.size || (required.size && !allow)) throw Error("directory-dependency");
    for (const asset of assets) remap(asset, referencesFromApiAsset(asset));
    for (const [root, edges] of bindings) remap(root, edges);
    for (const append of additions) append();
  }
  return { required: [...required], blocked: [...blocked],
    ...(inspect.choices.size ? { choices: [...inspect.choices.values()] } : {}),
    ...(inspect.runtimeInputs.size ? { caseInputs: [...inspect.runtimeInputs] } : {}) };
}
export function subtreeAssets(node: Pick<ContractFolder, "apis" | "folders">): ApiAsset[] {
  return [...node.apis, ...node.folders.flatMap(subtreeAssets)];
}

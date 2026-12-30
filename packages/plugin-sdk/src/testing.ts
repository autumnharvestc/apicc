import { createRequire } from "node:module";
import { isDeepStrictEqual } from "node:util";
import { validatePluginConfig, validatePluginContribution, validatePluginManifest, type PluginProblemV1 } from "./manifest.js";
import type { PluginContributionV1, PluginDefinitionV1, PluginManifestV1, ReadonlyJsonObject } from "./types.js";

const semver=createRequire(import.meta.url)("semver") as {
  valid(version:string):string|null;
  validRange(range:string):string|null;
  satisfies(version:string,range:string):boolean;
};
function comparable(manifest:PluginManifestV1){
  const { apitern, apicc, ...other } = manifest.engines;
  return {...manifest,engines:{...other,apitern:apitern??apicc},capabilities:[...manifest.capabilities].sort(),
    contributions:[...manifest.contributions].sort((a,b)=>a.id.localeCompare(b.id))};
}

export interface PluginContractCheckV1 {
  ok: boolean;
  problems: PluginProblemV1[];
  contributions: PluginContributionV1[];
}

/** Run synchronous setup against a temporary collector; failed checks publish nothing. */
export function checkPluginContract(
  definition: PluginDefinitionV1,
  options: { config?: ReadonlyJsonObject; staticManifest?: unknown; hostVersion?: string } = {},
): PluginContractCheckV1 {
  const manifestCheck = validatePluginManifest(definition?.manifest);
  if (!manifestCheck.ok) return { ok: false, problems: manifestCheck.problems, contributions: [] };
  const fail=(code:PluginProblemV1["code"],path:string,reason:string):PluginContractCheckV1=>
    ({ok:false,problems:[{code,path,reason}],contributions:[]});
  if (Object.hasOwn(options,"staticManifest")) {
    const checked=validatePluginManifest(options.staticManifest);
    if(!checked.ok) return {ok:false,problems:checked.problems,contributions:[]};
    if(!isDeepStrictEqual(comparable(checked.manifest!),comparable(manifestCheck.manifest!)))
      return fail("manifest_mismatch","manifest","Static and runtime plugin declarations differ");
  }
  const {version,engines,entry}=manifestCheck.manifest!;
  if(!semver.valid(version)) return fail("manifest_invalid","manifest.version","Expected a SemVer version");
  const range = engines.apitern === undefined ? engines.apicc : engines.apitern;
  const path = engines.apitern === undefined ? "manifest.engines.apicc" : "manifest.engines.apitern";
  if(!semver.validRange(range)) return fail("manifest_invalid",path,"Expected a SemVer range");
  if(!entry.startsWith("./")&&!entry.startsWith("../")) return fail("manifest_invalid","manifest.entry","Expected a relative entry");
  const hostVersion=options.hostVersion??(createRequire(import.meta.url)("../package.json") as {version:string}).version;
  if(!semver.valid(hostVersion)||!semver.satisfies(hostVersion,range))
    return fail("host_incompatible",path,"Host "+hostVersion+" does not satisfy "+range);
  // Keep declaration identity independent of author objects mutated during setup.
  const manifest = {
    ...manifestCheck.manifest!,
    contributions: manifestCheck.manifest!.contributions.map(({ kind, id }) => ({ kind, id })),
  };
  const configCheck = validatePluginConfig(manifest, options.config === undefined ? {} : options.config);
  if (!configCheck.ok) return { ok: false, problems: configCheck.problems, contributions: [] };
  const problems: PluginProblemV1[] = [];
  const contributions: PluginContributionV1[] = [];
  const registered = new Set<string>();
  let open = true;
  try {
    if (typeof definition.setup !== "function") throw new Error("setup must be a function");
    const result: unknown = definition.setup({
      config: configCheck.config!,
      register(contribution) {
        if (!open) throw new Error("Plugin registration is closed");
        const invalid = validatePluginContribution(contribution, manifest);
        problems.push(...invalid);
        if (invalid.length) return;
        if (!manifest.contributions.some(value => value.id === contribution.id && value.kind === contribution.kind)) {
          problems.push({ code: "contribution_invalid", path: "contribution.id", reason: "Contribution is not declared in the manifest" });
        }
        if (registered.has(contribution.id)) {
          problems.push({ code: "contribution_invalid", path: "contribution.id", reason: "Contribution is registered more than once" });
        }
        registered.add(contribution.id);
        contributions.push(contribution);
      },
    });
    if (result !== null && (typeof result === "object" || typeof result === "function")
        && typeof (result as { then?: unknown }).then === "function") {
      // Observe rejection to avoid an unhandled promise; asynchronous setup never succeeds.
      void Promise.resolve(result).catch(() => {});
      problems.push({ code: "setup_failed", path: "setup", reason: "Setup must be synchronous; Promise/thenable returned" });
    }
  } catch (error) {
    problems.push({ code: "setup_failed", path: "setup", reason: error instanceof Error ? error.message : "Setup threw an error" });
  } finally {
    open = false;
  }
  // Registration holds author references; validate their final state, not stale IDs.
  const finalRegistered = new Set<string>();
  for (const contribution of contributions) {
    const invalid = validatePluginContribution(contribution, manifest);
    problems.push(...invalid);
    if (invalid.length) continue;
    if (!manifest.contributions.some(value => value.id === contribution.id && value.kind === contribution.kind)) {
      problems.push({ code: "contribution_invalid", path: "contribution.id", reason: "Final contribution is not declared in the manifest" });
    }
    if (finalRegistered.has(contribution.id)) {
      problems.push({ code: "contribution_invalid", path: "contribution.id", reason: "Final contributions contain a duplicate id" });
    }
    finalRegistered.add(contribution.id);
  }
  for (const contribution of manifest.contributions) {
    if (!finalRegistered.has(contribution.id)) {
      problems.push({ code: "contribution_invalid", path: "manifest.contributions", reason: `Declared contribution was not registered: ${contribution.id}` });
    }
  }
  return { ok: problems.length === 0, problems, contributions: problems.length ? [] : contributions };
}

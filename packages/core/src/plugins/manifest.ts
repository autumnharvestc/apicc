import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { validatePluginManifest } from "@apitern/plugin-sdk";
import type { PluginManifestV1 } from "@apitern/plugin-sdk";
import { checkRawCompatibility, checkVersions, PluginLoadError } from "./compatibility.js";

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
export const digestValue = (value: unknown): string => createHash("sha256").update(canonicalJson(value)).digest("hex");
// Keep the V1 snapshot digest stable for existing installations, including worker replay.
type NormalizedManifest = PluginManifestV1 & { engines: { apicc: string } };
export function normalizeManifest(input: unknown, hostVersion: string): NormalizedManifest {
  checkRawCompatibility(input);
  const checked = validatePluginManifest(input);
  if (!checked.ok) throw new PluginLoadError("manifest_invalid", checked.problems.map(p => `${p.path}: ${p.reason}`).join("; "));
  const m = checked.manifest!;
  const range = checkVersions(m, hostVersion);
  if (!m.entry.startsWith("./") && !m.entry.startsWith("../")) throw new PluginLoadError("manifest_invalid", "entry 须为相对静态清单目录的文件路径");
  return { manifestVersion: 1, id: m.id, name: m.name, version: m.version, apiVersion: 1,
    engines: { apicc: range }, entry: m.entry,
    capabilities: [...m.capabilities].sort(),
    contributions: m.contributions.map(c => ({ kind: c.kind, id: c.id })).sort((a, b) => a.id.localeCompare(b.id)),
    ...(m.configSchema === undefined ? {} : { configSchema: structuredClone(m.configSchema) }),
  };
}
export function readJson(file: string): unknown {
  try { return JSON.parse(readFileSync(file, "utf8")); }
  catch { throw new PluginLoadError("manifest_invalid", `无法读取合法 JSON：${file}`); }
}
export interface StaticPlugin {
  manifest: NormalizedManifest; source: string; entry: string; manifestDigest: string; entryDigest: string;
}

const manifestFiles = ["apitern-plugin.json", "apicc-plugin.json"];
function packageRoot(file: string) {
  let dir = dirname(file);
  while (!existsSync(join(dir, "package.json")) && dirname(dir) !== dir) dir = dirname(dir);
  return dir;
}

// Node caches package exports. A worker must also check the current file on
// disk before running a plugin captured earlier, even for an explicit path.
function addExportedManifests(file: string, files: Set<string>) {
  const root = packageRoot(file);
  const pkg = readJson(join(root, "package.json")) as { exports?: unknown } | null;
  const entries = pkg?.exports;
  if (!entries || typeof entries !== "object") return;
  const visit = (target: unknown, capture: string) => {
    if (target && typeof target === "object") {
      for (const choice of Object.values(target)) visit(choice, capture);
      return;
    }
    if (typeof target !== "string" || !target.startsWith("./")) return;
    const path = resolve(root, target.replaceAll("*", capture));
    const rel = relative(root, path);
    if (rel.split(/[\\/]/)[0] === ".." || isAbsolute(rel)) {
      throw new PluginLoadError("manifest_invalid", "插件清单必须在包内");
    }
    if (existsSync(path)) files.add(realpathSync(path));
  };
  for (const name of manifestFiles) {
    const key = "./" + name;
    const map = entries as Record<string, unknown>;
    if (Object.hasOwn(map, key)) { visit(map[key], ""); continue; }
    for (const [pattern, target] of Object.entries(map)) {
      const [head, tail] = pattern.split("*");
      if (tail !== undefined && head !== undefined && key.startsWith(head) && key.endsWith(tail)) {
        visit(target, key.slice(head.length, key.length - tail.length));
      }
    }
  }
}
function resolveManifest(source: string, userManifestDir: string): string {
  const normalized = source.replaceAll("\\", "/");
  const files = new Set<string>();
  function addDirectory(dir: string) {
    for (const name of manifestFiles) {
      const path = join(dir, name);
      if (existsSync(path)) files.add(realpathSync(path));
    }
  }
  try {
    if (isAbsolute(source) || normalized.startsWith("./") || normalized.startsWith("../")) {
      const local = isAbsolute(source) ? resolve(source) : resolve(userManifestDir, normalized);
      if (statSync(local).isDirectory()) addDirectory(local);
      else if (local.endsWith(".json")) files.add(realpathSync(local));
    } else {
      if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i.test(source)) throw Error("invalid package name");
      const require = createRequire(join(userManifestDir, "plugins.json"));
      for (const name of manifestFiles) {
        try { files.add(realpathSync(require.resolve(`${source}/${name}`))); }
        catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code !== "MODULE_NOT_FOUND" && code !== "ERR_PACKAGE_PATH_NOT_EXPORTED") throw error;
        }
      }
    }
    const file = files.values().next().value;
    if (!file) throw Error("missing");
    // Explicit files and worker snapshots must enforce the same single-manifest rule.
    addDirectory(dirname(file));
    addDirectory(packageRoot(file));
    addExportedManifests(file, files);
    if (files.size > 1) throw new PluginLoadError("manifest_invalid", "插件清单冲突，请仅保留一份 apitern-plugin.json 或 apicc-plugin.json");
    return file;
  } catch (error) {
    if (error instanceof PluginLoadError) throw error;
    throw new PluginLoadError("manifest_missing", "缺少可读取的静态 apitern-plugin.json 或 apicc-plugin.json，请在包 exports 中导出清单");
  }
}
export function readStaticPlugin(source: string, userManifestDir: string, hostVersion: string): StaticPlugin {
  const file = resolveManifest(source, userManifestDir);
  const manifest = normalizeManifest(readJson(file), hostVersion);
  const packageDir = packageRoot(file);
  const pkg = readJson(join(packageDir, "package.json")) as { name?: unknown; version?: unknown } | null;
  if (pkg?.name !== manifest.name || pkg?.version !== manifest.version) throw new PluginLoadError("manifest_invalid", "package.json name/version 必须与静态清单一致");
  const entry = resolve(dirname(file), manifest.entry);
  let entryDigest: string;
  try { entryDigest = createHash("sha256").update(readFileSync(entry)).digest("hex"); }
  catch { throw new PluginLoadError("manifest_invalid", `无法读取插件入口：${entry}`); }
  return { manifest, source: file, entry, manifestDigest: digestValue(manifest), entryDigest };
}

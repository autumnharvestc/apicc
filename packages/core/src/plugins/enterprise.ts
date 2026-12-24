import { createHash } from "node:crypto";
import { ProtocolManifestSchema, ProtocolReleaseSchema, type EnterpriseProtocol, type InstalledProtocol, type ProtocolRelease } from "../contract/enterprise.js";
import type { PluginRegistry } from "../plugin/registry.js";

type Resolver = (binding: EnterpriseProtocol, projectId: string, workspaceRoot?: string) => InstalledProtocol | undefined;
const resolvers = new WeakMap<PluginRegistry, Resolver>();

export function parseProtocolRelease(input: ProtocolRelease): InstalledProtocol {
  const { digest, payload } = ProtocolReleaseSchema.parse(input);
  if (Buffer.byteLength(payload) > 32768 || createHash("sha256").update(payload).digest("hex") !== digest)
    throw new Error("协议包大小或摘要不符");
  const parsed = ProtocolManifestSchema.safeParse(JSON.parse(payload));
  if (!parsed.success) throw new Error("不支持此协议包格式或声明");
  return { ...parsed.data, digest };
}

/** Each registry belongs to one prepared online invocation. Installing an empty list revokes all grants. */
export function authorizeProtocols(registry: PluginRegistry, projectId: string, releases: readonly ProtocolRelease[]): void {
  const approved = releases.map(parseProtocolRelease);
  resolvers.set(registry, (binding, project) => projectId === project ? approved.find(p => p.digest === binding.digest) : undefined);
}

export function setWorkspaceProtocolResolver(registry: PluginRegistry, resolve: Resolver): void {
  resolvers.set(registry, resolve);
}

export function resolveEnterpriseProtocol(registry: PluginRegistry, projectId: string, workspaceRoot: string | undefined, binding: EnterpriseProtocol) {
  return resolvers.get(registry)?.(binding, projectId, workspaceRoot);
}

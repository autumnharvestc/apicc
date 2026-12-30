import type { ComponentAsset, ResponseBinding, ResponseDefinition } from "@apitern/core";

export function responseDefinition(binding: ResponseBinding, components: readonly ComponentAsset[]): ResponseDefinition | undefined {
  if (binding.kind === "inline") return binding;
  const asset = components.find(c => c.kind === "response" && c.id === binding.componentId);
  if (asset?.kind !== "response") return;
  return { ...asset.definition, status: binding.status ?? asset.definition.status };
}

/** Directory and contract editor use the same binding identity and status override. */
export function responseSummary(binding: ResponseBinding, components: readonly ComponentAsset[]) {
  const value = responseDefinition(binding, components);
  return { key: binding.id, status: value?.status ?? binding.status ?? "", description: value?.description ?? "", missing: !value };
}

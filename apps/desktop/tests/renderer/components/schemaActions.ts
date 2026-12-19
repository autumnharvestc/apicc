import type { DOMWrapper } from "@vue/test-utils";

type Host = Pick<DOMWrapper<Element>, "get">;

export async function openSchema(host: Host, path = "$") {
  await host.get(`[data-testid="schema-row"][data-path="${path}"] [data-testid="schema-details"]`).trigger("click");
  return host.get('[data-testid="schema-field-details"]');
}

export async function applySchema(host: Host) {
  await host.get('[data-testid="schema-apply"]').trigger("click");
}

export async function removeVariant(host: Host, path: string) {
  await host.get(`[data-testid="schema-row"][data-path="${path}"] [data-testid="schema-variant-remove"]`).trigger("click");
  await host.get('[data-testid="schema-confirm"]').trigger("click");
}

import { validateRequestAddress } from "@apitern/core/request/address";
import type { ApiRequest, ApiTestCase, DebugResult, RequestSettingsOverride } from "@apitern/core";
import type { useEditorStore } from "./editor.js";

export type RequestSource = {
  request: ApiRequest;
  parameters: Record<string, string>;
  settings?: RequestSettingsOverride;
};

// Never turn a projected placeholder or an incomplete replay into a runnable case.
export function sentSource(result?: DebugResult | null): RequestSource | undefined {
  if (!result?.exchanges?.some(row => row.transportState === 'responded' || row.transportState === 'headers-received')) return;
  const replay = result.replay;
  if (!replay?.available || !replay.requestTemplate || replay.fields.some(field => field.needsInput)) return;
  return { request: replay.requestTemplate, parameters: replay.parameters, ...(replay.settings ? { settings: replay.settings } : {}) };
}

export async function saveNewRequestCase(editor: ReturnType<typeof useEditorStore>, name: string, source: RequestSource) {
  const session = editor.activeKey && editor.sessions[editor.activeKey];
  if (!session || validateRequestAddress(source.request) || !name.trim() || JSON.parse(session.snapshot).contract.request.protocol !== source.request.protocol)
    throw new Error("case-capture-unavailable");
  const candidate: ApiTestCase = {
    id: crypto.randomUUID(), name: name.trim(), scope: "base",
    requestOverride: JSON.parse(JSON.stringify(source.request)), parameters: { ...source.parameters },
    ...(source.settings ? { requestSettingsOverride: { ...source.settings } } : {}),
    preOperations: [], postOperations: [], assertions: [], tags: [], extractors: [],
  };
  await editor.saveCaseDraft({ caseId: candidate.id, scope: candidate.scope }, [], [], candidate);
  return candidate;
}

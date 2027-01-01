import type { AiSuggestedCase, ApiTestCase, Assertion } from "@apitern/core";
import type { AiSourceRef } from "../../../shared/ai/contract.js";
import type { ApiccApi } from "../../../shared/types.js";
import type { useEditorStore } from "../stores/editor.js";

export function nextDatasetName(label: string, existing: string[]): string {
  const used = new Set(existing.map(item => item.trim()));
  let name = label;
  for (let n = 2; used.has(name); ++n) name = label + " " + n;
  return name;
}

export type ScriptList = "preOperations" | "postOperations";
export function scriptKey(row: AiSuggestedCase, group: ScriptList, index: number) {
  const op = row[group][index]!;
  return JSON.stringify([row.id, group, index, op.id, op.content]);
}
export function reviewedCase(row: AiSuggestedCase, included: string[]): ApiTestCase {
  const scripts = (group: ScriptList) => row[group].filter((_op, index) => included.includes(scriptKey(row, group, index)));
  return JSON.parse(JSON.stringify({
    id: row.id, name: row.name, scope: row.scope, tags: ["AI"], parameters: row.parameters,
    preOperations: scripts("preOperations"), postOperations: scripts("postOperations"), assertions: row.assertions, extractors: [],
  }));
}
export async function onlineScriptAccess(api: ApiccApi, source: AiSourceRef) {
  if (source.kind !== "online") return false;
  try {
    const result = await api.onlineCollaboration({ operation: "access", context: source.context, input: {} });
    return result.stage === "access" && result.access.accountEnabled && result.access.member
      && result.access.capabilities.includes("script.edit");
  } catch { return false; }
}

type Editor = ReturnType<typeof useEditorStore>;
export interface AdoptionRow { caseId: string; scope: string; name: string; draft: string; previous?: Assertion[]; beforeCase?:ApiTestCase; saved?: string; failed?: boolean }
export type AdoptionDetail = {
  model?: string;
  reasons: string[];
  /** Reference only. User changes may have invalidated the model's explanation. */
  editedFrom?: { model?: string; reason?: string };
  assertions?: Assertion[];
  fields?: { name: string; before?: string; after: string; action?: "omit"|"optional"|"null" }[];
  scripts?: number;
  basis?: string;
};
export interface Adoption { key: string; generation: number; rows: (AdoptionRow & { detail?: AdoptionDetail })[] }
export function adoptionRow(item: ApiTestCase, saved: ApiTestCase | undefined, previous?: Assertion[]): AdoptionRow {
  return { caseId: item.id, scope: item.scope, name: item.name, draft: JSON.stringify(previous ? item.assertions : item),
    previous, saved: saved && JSON.stringify(previous ? saved.assertions : saved) };
}
export function adoptionRows(editor: Editor, receipt: Adoption | undefined) {
  if (!receipt || receipt.key !== editor.activeKey || editor.sessions[receipt.key]?.generation !== receipt.generation) return [];
  const persisted = (JSON.parse(editor.snapshot) as { cases: ApiTestCase[] }).cases;
  return receipt.rows.map(row => {
    const match = (item: ApiTestCase) => item.id === row.caseId && item.scope === row.scope;
    const current = editor.api?.cases.find(match), saved = persisted.find(match);
    const describe = (item?: ApiTestCase) => item && JSON.stringify(row.previous ? item.assertions : item);
    const state = !current ? "removed" : describe(saved) !== row.saved
      ? describe(saved) === describe(current) ? "saved" : "modified"
      : describe(current) !== row.draft ? "modified" : row.failed ? "failed" : "pending";
    return { ...row, name: current?.name ?? row.name, state };
  });
}

import { reactive } from "vue";
import type { EditorSession } from "./editor.js";
import type { EditorUnit } from "./editorDiskRefresh.js";

export interface CaseJsonOwner { session: EditorSession; unit: EditorUnit }

/** The session owns the invalid text, outside the serializable ApiAsset. The
 * physical case (including scope) owns independent assertion and extraction rows. */
export function useCaseJsonDrafts(owner: () => CaseJsonOwner | undefined, area: "assertion" | "extraction") {
  const local = reactive(new Map<string, string>());
  const key = (id: string, field: string) => JSON.stringify([area, id, field]);
  function get(id: string, field: string) {
    const target = owner();
    const values = target ? target.session.caseJsonDrafts?.get(target.unit) : local;
    return values?.get(key(id, field));
  }
  function set(id: string, field: string, text?: string) {
    const target = owner();
    const address = key(id, field);
    if (!target) {
      if (text === undefined) local.delete(address);
      else local.set(address, text);
      return;
    }
    const { session, unit } = target;
    if (text === undefined) {
      const values = session.caseJsonDrafts?.get(unit);
      values?.delete(address);
      if (values?.size === 0) session.caseJsonDrafts?.delete(unit);
    } else {
      session.caseJsonDrafts ??= new Map();
      if (!session.caseJsonDrafts.has(unit)) session.caseJsonDrafts.set(unit, new Map());
      session.caseJsonDrafts.get(unit)!.set(address, text);
    }
  }
  return { get, set, hasLocalErrors: () => !!local.size };
}

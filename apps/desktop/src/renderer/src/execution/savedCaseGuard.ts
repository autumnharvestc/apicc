import type { ApiLocator } from "../../../shared/locations.js";
import type { useEditorStore } from "../stores/editor.js";
import type { CaseIdentity, useCasesStore } from "../stores/cases.js";
import { apiSessionKey } from "../stores/localIdentity.js";
import { isPersistedCase } from "../stores/debug.js";
import { caseUnit } from "../stores/editorDiskRefresh.js";

// Unfinished form text lives outside the parsed asset and can be the only change.
export function hasCaseDraft(editor: ReturnType<typeof useEditorStore>, cases: ReturnType<typeof useCasesStore>,
  root: string, locator: ApiLocator, identity: CaseIdentity) {
  const key = apiSessionKey(root, locator), session = editor.sessions[key];
  if (!session) return false;
  const unit = caseUnit(identity);
  return !!session.diskConflicts?.[unit] || !isPersistedCase(session,identity)
    || !!cases.diskDraftUnits?.(key,session.generation).includes(unit)
    || !!cases.hasUnresolvedRestoreInput?.(key,session.generation,identity);
}

// A parked GraphQL operation (or another case) can keep the editor dirty after
// the active case was saved. Only the current contract and exact case are run.
export function canRunOnlineSavedCase(editor: ReturnType<typeof useEditorStore>, cases: ReturnType<typeof useCasesStore>,
  identity: CaseIdentity) {
  const session = editor.activeKey && editor.sessions[editor.activeKey];
  if (!session || !session.snapshot) return false;
  const saved = JSON.parse(session.snapshot) as typeof session.api;
  return JSON.stringify(saved.contract) === JSON.stringify(session.api.contract)
    && !hasCaseDraft(editor, cases, session.root, session.locator, identity);
}

import type { ApiccApi } from "../../shared/types.js";
import { IpcChannel } from "../../shared/channels.js";
import { LocalWorkspaceError, localWorkspaceError } from "../../shared/workspace-refresh.js";

const writes = new Set<string>([
  "apiSave", "apiRequestDraftSave", "apiCreateFromRequestDraft", "caseSave", "caseDraftSave", "caseDelete",
  "modelCreate", "modelSave", "componentCreate", "componentSave",
  "globalsSave", "envVarsSave", "envBaseUrlsSave", "envCreate", "wfSave", "wfSetStatus", "wfCreate", "wfDelete",
  "saveDataset", "saveSuite", "deleteTestingAsset", "nodeCreate", "nodeDelete", "nodeRename", "importApply", "importUndo",
]);

/** Keep the editing controls available during reconciliation, while draft
 * submissions still belong to the version the user saw before refresh. */
export function guardLocalDiskWrites(api: ApiccApi, pending: () => boolean, afterWrite: () => void, onCommit?: (method: string) => void | Promise<void>) {
  let count = 0;
  return {
    get writing() { return count > 0; },
    api: new Proxy(api, {
      get(target, key) {
        const method = Reflect.get(target, key) as unknown;
        if (typeof key !== "string" || !writes.has(key) || typeof method !== "function") return method;
        return async (...args: unknown[]) => {
          if (pending()) throw localWorkspaceError("busy", "A disk refresh is in progress.");
          count++;
          try { const result=await method.apply(target, args); await onCommit?.(key); return result; }
          finally { count--; afterWrite(); }
        };
      },
    }),
  };
}

const removalChannels = new Set<string>([IpcChannel.NodeDelete, IpcChannel.CaseDelete, IpcChannel.CaseDraftSave, IpcChannel.ApiSave]);

/** Only unwrap known deletion errors. The suffix is user-supplied text, including punctuation in names. */
export function removalErrorMessage(message: string, translate: (key: string) => string): string | undefined {
  const ipc = /^Error invoking remote method (['"])([^'"]+)\1:\s*/.exec(message);
  if (ipc && !removalChannels.has(ipc[2]!)) return;
  const detail = message.slice(ipc?.[0].length ?? 0).replace(/^Error: /, "");
  if (detail === "无法核对本地压测计划，请检查计划库后重试。") return translate("tree.planCheckFailed");
  const caller = /^Cannot delete referenced (?:API\/case|folder|collection); (suite|workflow) callers remain: /.exec(detail);
  const plans = "以下压测计划仍引用待删除的接口或用例，请先处理引用：";
  if (!caller && !detail.startsWith(plans)) return;
  const kind = caller?.[1] ?? "stress-plan";
  const names = detail.slice(caller?.[0].length ?? plans.length);
  const label = translate(`onlineDirectory.referenceKinds.${kind}`);
  return `${translate("onlineDirectory.errors.referenced")} ${label}${names ? " · " + names : ""}`;
}

export function diskErrorMessage(error: unknown, translate: (key: string) => string): string {
  if (error instanceof LocalWorkspaceError) return translate(`diskRefresh.error.${error.failure.reason}`);
  const message = error instanceof Error ? error.message : String(error);
  if (message === "disk-draft-blocked") return translate("diskRefresh.blocked");
  return removalErrorMessage(message, translate) ?? message;
}

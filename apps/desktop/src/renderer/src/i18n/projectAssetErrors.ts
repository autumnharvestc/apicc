import type { DesktopCredentialErrorCode } from "../../../shared/credentials.js";
import { LocalWorkspaceError } from "../../../shared/workspace-refresh.js";
import { diskErrorMessage } from "../diskRefreshPresentation.js";
import { onlineSessionErrorKey } from "./index.js";

const actions = {
  save: ["无法保存资产，请核对项目中的当前版本后再试。", "Could not save the asset. Check the current project version before retrying."],
  remove: ["无法删除资产，请刷新项目并检查引用。", "Could not delete the asset. Refresh the project and check its references."],
  usages: ["无法读取使用位置，请刷新项目后再试。", "Could not load usages. Refresh the project and try again."],
  refresh: ["无法刷新项目资产，请检查工作区。", "Could not refresh project assets. Check the workspace."],
  credentialStatus: ["无法读取凭据状态，请检查凭据存储。", "Could not read the credential status. Check the credential store."],
  credentialSave: ["无法保存凭据，请检查凭据存储和写入权限。", "Could not save the credential. Check the credential store and write permissions."],
  credentialRemove: ["无法删除凭据，请检查凭据存储和写入权限。", "Could not remove the credential. Check the credential store and write permissions."],
};
type Operation = keyof typeof actions;
const credentialErrors: Record<DesktopCredentialErrorCode, string[]> = {
  CREDENTIAL_MISSING: ["未找到凭据，请检查引用或重新保存凭据。", "Credential not found. Check the reference or save the credential again."],
  CREDENTIAL_UNAVAILABLE: ["凭据存储不可用，请检查后再试。", "The credential store is unavailable. Check it and try again."],
  CREDENTIAL_FORMAT_UNSUPPORTED: ["凭据格式不受支持。", "Unsupported credential format."],
  CREDENTIAL_POLICY_UNSUPPORTED: ["凭据策略不受支持。", "Unsupported credential policy."],
  CREDENTIAL_READ_FAILED: actions.credentialStatus,
  CREDENTIAL_SAVE_FAILED: actions.credentialSave,
  CREDENTIAL_REMOVE_FAILED: actions.credentialRemove,
  CREDENTIAL_VERSION_CONFLICT: ["凭据版本已变化，请重新核对凭据状态后再试。", "The credential version changed. Review its status before retrying."],
  CREDENTIAL_CONTEXT_INVALID: ["凭据所属项目已变化，请重新打开项目。", "The credential context changed. Reopen the project."],
  CREDENTIAL_READ_ONLY: ["凭据只读，请检查项目权限。", "This credential is read-only. Check project permissions."],
};

/** IPC errors can include private details. Only use recognized codes to select user-facing text. */
export function projectAssetError(cause: unknown, action: Operation, locale: string, t: (key: string) => string): string {
  const zh = locale === "zh-CN", language = zh ? 0 : 1;
  const message = cause instanceof Error ? cause.message : typeof cause === "string" ? cause : "";
  if (cause instanceof LocalWorkspaceError || message === "disk-draft-blocked") return diskErrorMessage(cause, t);
  const session = onlineSessionErrorKey(message);
  if (session) return t(session);
  const code = cause && typeof cause === "object" && "code" in cause && typeof cause.code === "string" ? cause.code
    : message.match(/(?:^|: |[（(])([\w-]+)[）)]?$/)?.[1];
  // Server IPC uses lower-case codes, while the desktop vault returns upper-case codes.
  if (code === "credential_unavailable") return t("onlineMaterials.serverKeyUnavailable");
  const credentialCode = code?.toUpperCase();
  if (credentialCode && Object.hasOwn(credentialErrors, credentialCode)) return credentialErrors[credentialCode as DesktopCredentialErrorCode][language]!;
  switch (code) {
    case "unauthorized": return t("online.sessionErrors.online-not-signed-in");
    case "forbidden": case "online-project-access-lost": case "online-project-read-only":
      return t("onlineDirectory.errors.forbidden");
    case "version_conflict": case "revision_conflict":
      return zh ? "项目版本已变化，请核对最新版本后再试。" : "The project version changed. Review the latest version before retrying.";
    case "model-not-found": case "component-not-found":
      return zh ? "资产已不存在，请刷新后重新选择。" : "This asset no longer exists. Refresh and select another asset.";
    case "asset-referenced":
      return zh ? "资产仍被引用，请先查看使用位置并解除引用。" : "This asset is still in use. Review usages and remove its references first.";
  }
  if (message === t("contract.assetIdentityChanged") || message === t("contract.assetsNotLoaded")) return message;
  return actions[action][language]!;
}

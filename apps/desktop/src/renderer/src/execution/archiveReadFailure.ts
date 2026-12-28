// IPC only preserves the error message. Match the complete native or Electron-wrapped code.
export function archiveReadFailureCode(error: unknown) {
  const message = typeof error === "object" && error && "message" in error ? error.message : error;
  if (typeof message === "string" &&
    /^(?:Error invoking remote method '(?:runs:list|stress-runs:list)': )?(?:Error: )?archive-list-unavailable$/.test(message)) {
    return "archive-list-unavailable" as const;
  }
}

export function archiveReadFailure(error: unknown, locale: string): string | undefined {
  if (!archiveReadFailureCode(error)) return undefined;
  return locale.startsWith("zh")
    ? "无法读取运行记录目录。请检查目录及读取权限后刷新。"
    : "Cannot read the run history folder. Check the folder and its permissions, then refresh.";
}

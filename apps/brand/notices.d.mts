/** Build-only Vite plugin. UI and preload carry the desktop's external NOTICE. */
export function bundleLicenses(role: "ADMIN" | "SHARE" | "UI" | "PRE"): {
  name: string;
  apply: "build";
};

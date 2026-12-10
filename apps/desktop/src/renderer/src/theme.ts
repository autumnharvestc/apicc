import { ref } from "vue";
import { theme as antdTheme } from "ant-design-vue";

export type Theme = "system" | "light" | "dark";
const KEY = "apicc.theme";

// 响应式偏好快照：ConfigProvider 的主题算法经它联动（savePreference 同步写）。
export const themePreference = ref<Theme>(loadPreference());

export function resolveTheme(preference: Theme, prefersDark: boolean): "light" | "dark" {
  if (preference === "system") return prefersDark ? "dark" : "light";
  return preference;
}

export function loadPreference(): Theme {
  const value = localStorage.getItem(KEY);
  return value === "dark" || value === "light" ? value : "system";
}

export function savePreference(preference: Theme): void {
  localStorage.setItem(KEY, preference);
  themePreference.value = preference;
}

export function applyTheme(preference: Theme, prefersDark: boolean): "light" | "dark" {
  const resolved = resolveTheme(preference, prefersDark);
  document.documentElement.dataset.theme = resolved;
  return resolved;
}

/**
 * Ant Design 主题令牌：与 styles/theme.css 的语义令牌同源（同一套色板与圆角），
 * 保证组件库控件和原生控件看起来是一套设计，而不是两层皮。
 */
const FONT_FAMILY = '"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';

const SHARED_TOKENS = {
  borderRadius: 6,
  controlHeight: 32,
  fontSize: 13,
  fontFamily: FONT_FAMILY,
  wireframe: false,
};

const LIGHT_TOKENS = {
  ...SHARED_TOKENS,
  colorPrimary: "#4b55e6",
  colorInfo: "#3e63dd",
  colorSuccess: "#0c8040",
  colorWarning: "#9a5f05",
  colorError: "#c9302f",
  colorTextBase: "#121821",
  colorBgBase: "#ffffff",
  colorBgLayout: "#f7f8fa",
  colorBgContainer: "#ffffff",
  colorBorder: "#e3e6ec",
  colorBorderSecondary: "#eff1f5",
  colorTextSecondary: "#4a5465",
  colorTextTertiary: "#97a0b0",
  boxShadow: "0 4px 12px -2px rgb(18 24 33 / 10%), 0 2px 4px -2px rgb(18 24 33 / 6%)",
  boxShadowSecondary: "0 16px 40px -8px rgb(18 24 33 / 18%), 0 4px 12px -4px rgb(18 24 33 / 8%)",
};

const DARK_TOKENS = {
  ...SHARED_TOKENS,
  colorPrimary: "#8290fb",
  colorInfo: "#8ea8ff",
  colorSuccess: "#4cc38a",
  colorWarning: "#f7b955",
  colorError: "#ff8b8f",
  colorTextBase: "#e8ecf3",
  colorBgBase: "#121821",
  colorBgLayout: "#0a0e15",
  colorBgContainer: "#121821",
  colorBorder: "#263041",
  colorBorderSecondary: "#1d2634",
  colorTextSecondary: "#c2c9d6",
  colorTextTertiary: "#97a0b0",
  boxShadow: "0 6px 16px -4px rgb(0 0 0 / 45%)",
  boxShadowSecondary: "0 20px 48px -12px rgb(0 0 0 / 60%)",
};

export function createAntdTheme(resolved: "light" | "dark") {
  return {
    token: resolved === "dark" ? DARK_TOKENS : LIGHT_TOKENS,
    algorithm: resolved === "dark" ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
  };
}

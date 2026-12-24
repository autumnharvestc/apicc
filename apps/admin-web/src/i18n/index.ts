import {pathsZh,pathsEn} from './paths.js';
import {governanceEn,governanceZh,teamEn,teamZh} from './governance.js';
/**
 * i18n 工厂（M4 规格 §2 D8）：zh/en 成对，扁平命名空间沿用桌面端模式；组件内零内联文案。
 * 语言偏好持久化 localStorage（键 `apicc.admin.locale`，与裁定③的 token 键同一命名空间），
 * 首访按浏览器语言判定。任务 2 起组件经 useI18n() 消费 app 装配的同一实例。
 */
import { createI18n } from "vue-i18n";
import zhCN from "./zh-CN.json";
import en from "./en.json";

export const LOCALES = ["zh-CN", "en"] as const;
export type Locale = (typeof LOCALES)[number];

const STORAGE_KEY = "apicc.admin.locale";

/** Update the installed app's locale ref and the same preference used on next startup. */
export function setAdminLocale(localeRef: { value: string }, locale: Locale): void {
  localeRef.value = locale;
  localStorage.setItem(STORAGE_KEY, locale);
  document.documentElement.lang = locale;
  document.title = (locale === "zh-CN" ? zhCN : en).app.title;
}

export function initialLocale(): Locale {
  const saved = localStorage.getItem(STORAGE_KEY) as Locale | null;
  if (saved && LOCALES.includes(saved)) return saved;
  return navigator.language.startsWith("zh") ? "zh-CN" : "en";
}

export function createAdminI18n() {
  const i18n = createI18n({
    legacy: false,
    locale: initialLocale(),
    fallbackLocale: "zh-CN",
    messages: {
      "zh-CN": { ...zhCN, team:teamZh, governance:governanceZh, scope: { context:"项目设置", checking:"正在核对权限", denied:"暂无此项权限，请联系工作区或项目管理员。", unavailable:"无法核对权限，请检查连接。", retry:"重试", mockEmpty:"尚无共享 Mock。请在客户端打开项目，进入「协作与分享」发布 Mock。", moreMock:"继续查找 Mock", impact:"保存后对后续操作生效，未单独设置的下级范围会继承本次变更。", changes:"变更", grantImpact:"保存将替换此项目的显式调度授权。", grantAdd:"新增", grantRemove:"移除", ai:"AI 外发" } },
      en: { ...en, team:teamEn, governance:governanceEn, scope: { context:"Project settings", checking:"Checking access", denied:"Request access from the workspace or project administrator.", unavailable:"Could not verify access. Check the connection.", retry:"Retry", mockEmpty:"No shared Mock. Publish one from Collaboration & sharing in the desktop project.", moreMock:"Find more Mocks", impact:"Applies to future actions and is inherited by scopes without an override.", changes:"Changes", grantImpact:"Saving replaces explicit scheduling grants in this project.", grantAdd:"Add", grantRemove:"Remove", ai:"AI outbound" } }
    },
  });
  i18n.global.mergeLocaleMessage('zh-CN',{paths:pathsZh,scope:{automation:"自动化接入"}});
  i18n.global.mergeLocaleMessage('en',{paths:pathsEn,scope:{automation:"Automation access"}});
  return {
    i18n,
    setLocale(locale: Locale) {
      setAdminLocale(i18n.global.locale, locale);
    },
  };
}

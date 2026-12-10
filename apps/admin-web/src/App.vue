<script setup lang="ts">
/**
 * 组合根（M4-A 任务 2/3）：a-config-provider（antd 内置文案随 i18n 语言联动，desktop 同款
 * 联动先例——表格空态/分页等组件内建文案不落英文死角）+ 路由出口；store 实例由 main.ts
 * 装配后经路由 props 下传视图。
 */
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { ConfigProvider as AConfigProvider } from "ant-design-vue";
import zhCN from "ant-design-vue/es/locale/zh_CN";
import enUS from "ant-design-vue/es/locale/en_US";

const { locale } = useI18n();
const antdLocale = computed(() => (locale.value === "zh-CN" ? zhCN : enUS));
const antdTheme = {
  token: {
    colorPrimary: "#4b55e6",
    colorInfo: "#2f4fc0",
    colorSuccess: "#0c8040",
    colorWarning: "#9a5f05",
    colorError: "#c9302f",
    colorText: "#121821",
    colorTextTertiary: "#97a0b0",
    colorTextSecondary: "#667085",
    colorBorder: "#e3e6ec",
    colorBorderSecondary: "#eff1f5",
    colorBgLayout: "#f7f8fa",
    colorBgContainer: "#ffffff",
    borderRadius: 6,
    borderRadiusLG: 8,
    borderRadiusSM: 4,
    controlHeightSM: 28,
    fontSizeSM: 12,
    boxShadow: "0 4px 12px -2px rgb(18 24 33 / 10%), 0 2px 4px -2px rgb(18 24 33 / 6%)",
    boxShadowSecondary: "0 16px 40px -8px rgb(18 24 33 / 18%), 0 4px 12px -4px rgb(18 24 33 / 8%)",
    controlHeight: 32,
    fontSize: 13,
    fontFamily: '"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif',
  },
};
</script>

<template>
  <a-config-provider :locale="antdLocale" :theme="antdTheme" :auto-insert-space-in-button="false">
    <router-view />
  </a-config-provider>
</template>

<style src="./styles/theme.css"></style>

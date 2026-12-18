import { useI18n } from "vue-i18n";

export function useProjectRefreshHelp() {
  const { t, locale } = useI18n();
  const say = (cn: string, en: string) => locale.value === "zh-CN" ? cn : en;
  return (online: boolean) => online
    ? say(`如有远端更新，请点「${t("onlineProjectUpdate.review")}」，再点「${t("onlineProjectUpdate.apply")}」。`,
        `If remote updates are available, select “${t("onlineProjectUpdate.review")}”, then “${t("onlineProjectUpdate.apply")}”.`)
    : say(`请在命令面板中选择「${t("diskRefresh.action")}」。`,
        `Choose “${t("diskRefresh.action")}” in the command palette.`);
}

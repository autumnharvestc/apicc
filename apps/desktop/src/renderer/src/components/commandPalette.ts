/** 命令面板条目：由组合根按当前上下文生成，组件只负责过滤、键盘导航与执行。 */
export interface PaletteCommand {
  id: string;
  label: string;
  group: string;
  hint?: string;
  shortcut?: string;
  keywords?: string;
  disabled?: boolean;
}

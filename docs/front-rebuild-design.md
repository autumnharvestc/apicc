# 前端重构设计规范（front-rebuild）

适用范围：桌面客户端渲染层（`apps/desktop/src/renderer`）、Web 管理后台（`apps/admin-web/src`）、分享查看器（`apps/share-viewer/src`）。

## 1. 目标与边界

- **目标**：重做视觉效果与交互体验。信息架构、功能集合、请求契约保持不变——用户能找到的东西都还在原来的位置，只是更好看、更好用。
- **只改渲染层**。不得修改 `packages/*`、`server/`、`apps/collaboration-runtime`、`apps/runner-agent`、`apps/desktop/src/main`、`apps/desktop/src/preload`、`apps/desktop/src/shared`。
- 需要内核/后端/主进程配合才能完成的改动，**不实施**，登记到 [内核与后端配合清单](front-rebuild-backend-requests.md)（写清：现象、需要的契约、影响面）。
- **保留可定位性与可达性**：所有 `data-testid`、`role`、`aria-*`、`tabindex`、键盘操作与焦点恢复逻辑原样保留（`docs/ui-zones.md` 的区域 ID 不变）。
- **不改变业务行为**：不改 store 的状态机、不改保存/执行/取消时序、不改错误上屏通道。可以新增纯展示层的 computed / 样式 / 交互反馈。
- **文案**：界面文字一律走 i18n。`zh-CN.json` 与 `en.json` 键集合必须一致（`tests/renderer/i18n/parity.test.ts`）。新增文案先复用既有键；确实需要新键时，在交付说明里列出「键 / 中文 / 英文」，由主会话统一写入，避免多人同时改同一份 JSON。
- **不新增依赖**。图标沿用 `@ant-design/icons-vue`。

## 2. 设计令牌（唯一事实源）

令牌定义在 `apps/desktop/src/renderer/src/styles/theme.css`（亮/暗两套），Ant Design 控件的同源令牌在 `apps/desktop/src/renderer/src/theme.ts` 的 `createAntdTheme`。

**组件只消费语义令牌，不写死颜色。** 旧变量名（`--bg`、`--panel`、`--workbench-*` 等）全部保留并已重新映射，存量组件无需改名。

| 用途 | 令牌 |
|---|---|
| 画布（页面底色） | `--workbench-background` / `--panel` |
| 卡片、面板表面 | `--bg`（白），描边 `--border`，分隔线 `--divider` |
| 次级表面（表头、代码块、只读区） | `--subtle` / `--workbench-code` |
| 正文 / 次要 / 弱化文字 | `--text` / `--text-muted` / `--text-subtle` |
| 强调（主操作、选中、链接） | `--accent`、悬停 `--accent-hover`、浅底 `--accent-weak`、描边 `--accent-border` |
| 悬停 / 按下 | `--hover` / `--active` |
| 通过 / 失败 / 警告 / 信息 | `--pass`(`-weak`) / `--fail`(`-weak`) / `--warn`(`-weak`) / `--info`(`-weak`) |
| 方法色 | `--workbench-method-get/post/put/patch/delete` |
| 圆角 | `--radius-xs` 4 / `--radius-sm` 6（控件）/ `--radius-md` 8 / `--radius-lg` 12（卡片）/ `--radius-full` |
| 阴影 | `--shadow-xs`（卡片）/ `--shadow-sm` / `--shadow-md`（菜单、气泡）/ `--shadow-lg`（对话框、抽屉） |
| 字体 | `--font-sans`（界面）/ `--font-mono`（URL、代码、键值、ID） |
| 动效 | `--dur-fast` 110ms / `--dur-base` 180ms，缓动 `--ease-std` |

### 表面层级

画布（灰）→ 卡片（白，1px 描边 + `--radius-lg` + `--shadow-xs`）→ 浮层（`--shadow-md`/`--shadow-lg`）。同一屏里最多三层，不要在卡片里再套卡片；需要分组时用分隔线或浅底（`--subtle`）。

### 排版

- 正文 13px / 1.5；辅助说明 12px；分组标签 11px；标题 15 / 18 / 22px，字重 600。
- URL、请求体、键值、ID、代码用等宽字体；数字（耗时、大小、计数）加 `font-variant-numeric: tabular-nums`。
- 长文本 `overflow-wrap: anywhere`；长表在自身区域滚动，不撑坏顶栏和导航。

### 间距与密度

4 的倍数（4 / 6 / 8 / 10 / 12 / 16 / 20 / 24）。列表行高 28–32px，表单行间距 12px，卡片内边距 16px。桌面端是密集型工具：优先让内容占满可用空间，避免大片空白。

## 3. 交互约定

- **每个可点击元素都有三种状态**：默认、悬停（`--hover` 或 `--accent-weak`）、键盘焦点（2px `--accent` 环）。禁用态 `opacity: .5` + `cursor: not-allowed`。
- **选中态**用 `--accent-weak` 底 + `--accent` 文字（必要时加左侧 3px 强调条），不要只靠加粗。
- **危险操作**用 `--fail`；破坏性动作必须二次确认（沿用既有确认对话框）。
- **过渡只做颜色/阴影/透明度**，时长 ≤ 180ms；`prefers-reduced-motion` 下关闭（全局已处理）。
- **行内动作**（重命名、删除、更多）默认隐藏，行悬停或键盘聚焦时出现；`@media (hover: none)` 下常显。
- **空态** = 图标 + 一句说明 + 一个指向当前页面真实入口的主操作。不要只放一行灰字。
- **加载/进行中**用按钮 loading 或骨架占位，不让用户对着空白页猜。
- **反馈就近**：保存成功、复制成功等轻量反馈用行内状态或 `a-message`；错误继续走既有错误通道（`role="alert"`）。
- **可访问性**：不引入 `div` 伪按钮；图标按钮必须有 `aria-label`/`title`；保留既有 `role` 与 `aria-*`。

## 4. 组件模式

- **按钮**：主操作 `a-button type="primary"`（每个区域最多一个）；次要操作用默认按钮；工具栏里的图标按钮用 30–32px 方形、透明底、悬停 `--hover`。
- **页签**：胶囊式（选中 = `--bg` 底 + `--shadow-xs` + 1px `--border`，未选中透明、悬停 `--hover`）。参考 `ProjectTabs.vue`、`RequestTabs.vue`。
- **表格**：表头 `--workbench-form-table-head` + `--text-muted` + 12px 字重 600；行悬停 `--hover`；选中行 `--accent-weak`；最后一行的下边框去掉。
- **键值编辑表**（参数/请求头/Cookie）：复选框 + 键 + 值（等宽）+ 描述 + 行尾删除；新增行用虚线「+ 添加一行」按钮。
- **表单**：标签在上、控件在下；错误信息紧贴字段；只读态用 `--subtle` 底。
- **对话框/抽屉**：沿用 `a-modal`/`a-drawer`（主题已统一）；自定义浮层用 `--radius-md` + `--shadow-md` + `--bg`。
- **状态徽标**：`--radius-full` 胶囊，浅底 + 深字（如通过 `--pass-weak`/`--pass`）。
- **方法徽标**：`GET` 绿、`POST` 琥珀、`PUT` 蓝、`PATCH` 紫、`DELETE` 红，11px 等宽字重 600。

## 5. 参考实现

外壳层已按本规范重做，直接对照它们的样式块写新样式：

- `apps/desktop/src/renderer/src/components/TopBar.vue`（顶栏、图标按钮、搜索入口）
- `.../ProjectTabs.vue`、`.../RequestTabs.vue`（胶囊页签、悬停显隐的关闭钮）
- `.../ModuleRail.vue`（导航项选中卡片 + 左侧强调条）
- `.../ProjectStatusBar.vue`、`.../ActionMenu.vue`（状态栏、菜单浮层）
- `apps/desktop/src/renderer/src/App.vue` 末尾的全局 `<style>`（画布/卡片/分割条）

## 6. 验证

- 类型：`npx pnpm -C apps/desktop typecheck && npx pnpm -C apps/desktop typecheck:vue`（admin-web 用 `npx pnpm -C apps/admin-web typecheck`）。
- 定向测试：在包目录内 `npx vitest run <测试文件>`，只跑受影响的用例。
- **不要**运行全量测试、`scripts/test-all.ps1`、`scripts/pre-push-ci.ps1`，也不要执行 `vite build` / `electron-builder`（产物目录共享，主会话统一构建与截图验收）。
- 页面验收遵循 [页面展示规范](ui-presentation-guidelines.md)：主视图面向用户可读，原始 JSON 次级可查。

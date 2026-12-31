# 讨论依据与复现记录

2026-12-31 · 基线 e740cefd · [专题索引](README.md) · [逐项条件](requirements.md) · [逐路径状态](evidence.md)

用户在 CI175 发布验收期间提出问题。普通验证包基于 `75cdd119`。本地已提交 `e740cefd` 的个人 AI 首轮改动，后续复核以该提交为准。这里的界面行为、请求次数和数据归属是诊断结果。改版目标见[设置与模型](settings-ai.md)、[导航与连接](workbench.md)及[登录策略](sessions.md)。

<a id="settings"></a>

## 应用设置和项目入口

- 用户追问应用、项目和服务三类设置是否混放。隔离 Electron 中，主页打开齿轮有通用、网络、执行与缓存、插件，另有带外跳标记的 AI 与模型。主页点网络只有一句要求打开本地项目的提示。
- 进入本地项目后同页变成可编辑表单。回主页重开仍停在网络空页。由齿轮进入 AI 再关闭，焦点回到齿轮，原抽屉没有恢复。打开应用设置还会挂载与刷新本地网络表单。
- 更早核对的顶栏定向用例中，未登录主页缓存和本地、在线、主页网络显示两项通过，另三项由名称筛选排除。在线入口依据代码和组件用例，未以远端在线登录截图代替。
- [顶栏](../../../../apps/desktop/src/renderer/src/components/TopBar.vue) · [缓存偏好](../../../../apps/desktop/src/renderer/src/stores/onlineExecutionCachePreferences.ts) · [执行上下文](../../../../apps/desktop/src/renderer/src/stores/onlineExecution.ts) · [管理台路由](../../../../apps/admin-web/src/router/index.ts)。

<a id="network"></a>

## 两个本地项目的对照

| 次序 | 实际观察 |
| --- | --- |
| A 初始 | 无网络配置，默认直连，在线执行缓存空闲保留期 30 分钟 |
| A 保存 | 新增、保存 A 专用直连配置，缓存改为 37 分钟 |
| 新建并打开 B | 看不到 A 的网络配置，缓存显示 37 分钟。输入 B 的未保存配置名 |
| 返回 A | 仅 A 的配置，未出现 B 草稿，缓存为 37 分钟 |
| 再返回 B | 草稿仍在，未出现 A 的配置，缓存为 37 分钟 |

- 网络配置的代理、TLS、证书、秘密引用和默认选择都挤在同一长页。添加到草稿、保存配置、立即写入本机是三个时点，取消配置不删除已写入的密钥。初次测量脚本误读隐藏的插件标题，改为只取可见标题后复跑通过。
- 项目网络在私有目录中按规范化工作区根路径、工作区、分组、项目限定。界面可选择项目默认或具体环境。环境中的全局变量和参数则写到项目。现场只检查归属和切换，未发业务请求，未拿到新方案的接口四证。
- [网络表单](../../../../apps/desktop/src/renderer/src/components/NetworkSettings.vue) · [宿主](../../../../packages/core/src/network/host.ts) · [本机凭据](../../../../apps/desktop/src/main/credentials.ts) · [项目全局](../../../../apps/desktop/src/main/session.ts) · [规范同步来源](../../../../apps/desktop/src/renderer/src/components/sync/SyncSourceForm.vue)。

<a id="models"></a>

## 个人模型管理复查

用户最初未能完成配置。旧版 1280 × 800 窗口中，可用高度 576 px，内容高 3052 px，有 61 个输入与选择控件。首屏空模板差异、多表联动、默认选首行及缺少明确的新增与编辑状态使任务难以完成。首轮 [AIS-1 至 AIS-21](../ai-settings-175/requirements.md) 已完成本地核对，见[既有结果和限制](../ai-settings-175/README.md)。

在首轮改动上又用两个隔离用户目录和回环服务复核。DeepSeek 仅检验离线预填，以下均未调用真实云端模型。

| 动作 | 基线结果及影响 |
| --- | --- |
| 无供应商直接点模型配置 | 提示后的「供应商」有时到新增，有时在取消后回空列表。用户不能判断下一步 |
| 连续添加两个预填模型 | 相同服务、协议与 ID 可直接重复保存。选择器使用内部 ID 尾码，缺少独立显示名 |
| 导入网关模板，发现三个模型 | 一次返回三个 ID，选中一个候选就消失。逐个添加实收三次模型发现请求，手工录入可免发现 |
| 从供应商进入模型，再从左栏返回模型配置 | 隐式沿用原服务过滤，但导航数是总数。重开变成全部，缺少明确范围、搜索和回到原列表的定位 |
| 三项用途绑定同一个模型，编辑中选另一个发现结果并保存 | 保存前只是草稿。保存后仍为一个配置，三项引用未变，指向的实际模型一并换掉。只对照保存及分配，未实际发起三类业务调用 |
| 手填上下文 8192 | 未确认能力时可存。已确认但未声明共用窗口时也可存。指定已确认且输入输出共用后，原输出预算超过窗口才被拒绝，数字和实际约束容易混淆 |

样板复审又发现维护页与供应商重复、手动只填一项且粘贴另占一页、输出窗口不够显眼、入口看似改变等问题，逐项修订见[样板说明](samples/README.md)。

[AI 对话框](../../../../apps/desktop/src/renderer/src/components/AiConfigDialog.vue) · [维护与迁移](../../../../apps/desktop/src/renderer/src/components/ai/AiMaintenance.vue) · [个人配置](../../../../apps/desktop/src/main/ai/personal.ts) · [项目来源](../../../../apps/desktop/src/main/ai/sources.ts)。

<a id="limits"></a>

## 容量、预算和限制来源

[当前解析器](../../../../packages/core/src/ai/config.ts)已区分上下文、输入上限、输出能力、单次及累计预算和保护上限。个人项目覆盖按用途参与运行时解析，现有维护页对关联引用有保护，不能据此认定已有完整项目配置入口。在线请求还受[工作区与项目策略](../../../../apps/admin-web/src/views/AiPolicyView.vue)约束。后续要从 UI 选择追到最终生效值、请求和真实用途，不能只看字段可保存。

<a id="rail"></a>

## 左栏与项目工具

1280 × 800 的本地项目中，接口页目录底部有「项目工具」，运行、工作流、测试、环境四页改在左下角且只显示省略号。缩到 814 px，接口也改在左下角。目录顶部另有「重命名」「删除」，作用对象是整个本地项目。代码还依据目录覆盖状态和工作区高度切换入口。

临时样式实验中，常规宽度下左栏由 68 px 改为 48 px，主编辑列由 948 px 增至 968 px。原窄窗栏宽 60 px。悬停实见「工作流」。工具迁移与模型快捷入口仅演示位置。三套图形及混搭在独立样板中比较，最终选择见[定稿图](samples/rail-icons.png)。未改业务导航或自动化测试期望。

[侧栏](../../../../apps/desktop/src/renderer/src/components/ModuleRail.vue) · [布局与菜单](../../../../apps/desktop/src/renderer/src/App.vue) · [接口目录](../../../../apps/desktop/src/renderer/src/components/SideTree.vue) · [项目卡片](../../../../apps/desktop/src/renderer/src/components/ProjectCard.vue)。

<a id="connections"></a>

## 连接管理和「打开」无反馈

用户提供了默认行、悬停行和「在线模式」弹窗三张现象图。隔离桌面使用一台回环模拟服务、两个可访问工作区，各有一个合成项目。未接触真实账号。

| 操作 | 实际观察 |
| --- | --- |
| 鼠标移入、移出 | 编辑、删除随悬停隐现，标题数量单独占一行。点名称或整行正文无跳转、无请求 |
| 点编辑，再输入名称后点新增 | 列表上方的表单切成空白新增，未确认便丢失编辑。代码中同址新增还可能改写别名 |
| 从「连接与账户」打开已登录弹窗 | 标题为在线模式，混有登录目标、账号、安全、设备、工作区，右上和右下都可关闭。连接编辑实际是另一个表单 |
| 再点当前工作区的打开 | 按钮禁用，文字颜色与可用项相同，未发请求，弹窗未关闭 |
| 打开另一工作区 | 收到该工作区的目录与分组请求，弹窗收起，主页面仍停在连接管理。分组桩未提供额外数据 |
| 再点浏览 | 才看到第二个工作区项目，实收两次工作区清单请求。左侧服务器与浏览按钮的激活逻辑不同，主页用「团队空间」，弹窗用「工作区」 |

[连接面板](../../../../apps/desktop/src/renderer/src/components/ConnectionPanel.vue) · [账号窗口](../../../../apps/desktop/src/renderer/src/components/OnlineLoginDialog.vue) · [主页](../../../../apps/desktop/src/renderer/src/components/HomeView.vue) · [在线状态](../../../../apps/desktop/src/renderer/src/stores/online.ts)。

<a id="servers"></a>

## 双服务器的两个独立对照

两个本机服务只接受自己签发的合成登录值，用户 ID 相同。桌面进程和用户目录隔离。只验证登录、工作区目录及激活路径，未用真实远端项目、实际代理或用户令牌。

- **不同工作区编号。** 两端均可打开。通过连接管理从 A 到 B 再切换、同一用户目录正常重启及再次选择另一台服务器，只需向目标服务请求 `/me`。模拟 A 的 401 后 B 仍可恢复。恢复登录与恢复工作区是不同步骤，回到连接时可能显示未打开工作区。
- **相同工作区编号。** A 已打开编号 1，B 登录成功且能列工作区，但打开其编号 1 时被要求先退出 A。B 的项目树请求未发出。当前保护拒绝混用，未观察到数据泄露。
- **代码核对。** [标签激活](../../../../apps/desktop/src/renderer/src/stores/tabs.ts)在服务器不一致时可标离线。[主进程会话](../../../../apps/desktop/src/main/online/session.ts)与[渲染层](../../../../apps/desktop/src/renderer/src/stores/online.ts)按工作区 ID 驻留并另查地址与归属。当前每个地址存一份凭据，运行时主要使用一个活动身份。不同档案能分别验活不足以证明直接切签可用。

<a id="storage"></a>

## Windows 凭据保存及 PIN

当前用 [Electron safeStorage](../../../../apps/desktop/src/main/online/tokenStore.ts) 在主进程保护令牌。发现加密不可用时会退回明文，未检查任何用户凭据文件，未断言真实设备已出现明文。

隔离 Windows 及 Electron 44.1.0，用无敏感意义的固定测试串。第一次立即强制结束进程后重读失败，另一次探针参数顺序错误，未进入读写。修正验证脚本并使用同一隔离档案正常退出后，带短等待和不带等待两组均由首进程加密写入、次进程解密读回一致，全程无需 PIN、Windows Hello 或管理员操作。未验证设备锁屏、域策略、异机恢复，也未实测未来的续期凭据。异常退出后的凭据不可恢复要安全回到登录，不能改存明文。

<a id="renew"></a>

## 一小时到期的验证边界

- [服务端默认](../../../../server/src/main/resources/application.yml)与常规验证包均为闲置 60 分钟、最长 30 天。验收包说明和启动逻辑中，仅 `start-online-session.cmd` 专场将本场闲置改为 1 分钟。新开整场会生成新目录和隔离的客户端档案，地址也可能变化。未核查用户单次失效日志，不能断定每次都因闲置。
- [签发](../../../../server/src/main/java/com/autumnharvestc/server/auth/AuthService.java)设绝对期限。[令牌校验](../../../../server/src/main/java/com/autumnharvestc/server/store/TokenRepo.java)同时检查撤销、闲置与到期。[认证过滤](../../../../server/src/main/java/com/autumnharvestc/server/auth/AuthFilter.java)对认证通过的非 GET、HEAD、OPTIONS 请求尝试更新活动，有写入节流。两端共用当前闲置参数，单纯调大全局值会影响 Web。
- 桌面仅在已登录且正在使用在线项目时启用[前台活动观察](../../../../packages/execution/src/client/sessionActivity.ts)。可见且有焦点时合并可信点击、输入、按键和滚轮，已有服务活动回执可被复用。主页、本地项目和另一服务器不替原项目续期。后台查询不能代替用户活动。当前可验活有效令牌，不支持用长期设备凭据换发。
- 对实际调度函数使用模拟时钟和设备响应。持续每分钟交互时，第 5 至第 70 分钟约每 5 分钟出现一次活动意图，跨 60 分钟无提醒。另一组闲置至第 55 分钟出现提醒，第 56 分钟输入未触发续期。对照组点继续使用后恢复。该行为与[现有用例](../../../../packages/execution/tests/client/sessionActivity.test.ts)的显式继续预期一致。本次调整需同步修改业务预期并保留绝对期限反例。未真实等待数天。

<a id="recover"></a>

## 重登恢复和写入安全

沿用[原位认证、逐类草稿、确认和诊断](../ci163-collaboration/requirements.md#a01)的保护要求。以新入口复验并按身份收件对账。旧的局部测试、当前用户反馈的体验改善、模拟服务及上轮结论均不能抵扣新会话链路。

<a id="devices"></a>

## 设备管理现状

[桌面账号窗口](../../../../apps/desktop/src/renderer/src/components/OnlineLoginDialog.vue)与[管理台安全页](../../../../apps/admin-web/src/views/SecurityView.vue)已有设备信息或部分撤销操作。[既有认证设计](../ci160-governance-ai/identity.md)继续约束身份来源。新增的长期登录授权、按端策略、退出其他设备和取消本机保持登录需重新取证。

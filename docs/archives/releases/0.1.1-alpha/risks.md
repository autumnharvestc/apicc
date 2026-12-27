# 代码审查发现的待证风险与交付前提

2026-12-27 · 5ca09483 · [现场问题](findings.md) · [发版结论](README.md)

下列是按代码审查提出的 18 个核对点。RA-19 已补上实机证据，RA-25 已看到具体文案问题，其他 16 项仍需按场景排除或复现。级别按一旦成立的影响预排。每项须提供反例排除、修复复测或明确的产品支持边界。即使代码可解释，也不可计入实机通过数。

## 本轮新增实证

**RA-19 的跟随设置被改写已复现。** 打包客户端本地项目使用“本机验证”。从测试页的调试回显覆盖用例点压测，未保存计划命名为“跟随项目演练”。把原来的固定环境切成“跟随项目（本机验证）”，下拉实选值为空。切回单接口用例，再从相同用例点击压测，恢复了原草稿名，但下拉变回“本机验证”，实选值重新为末尾 0004 的环境 ID。整个操作没有启动压测，收件保持原套件的 2 条，91 份 YAML 摘要前后均为 d51c18cda1b0… 。尚未在两个不同地址下验证真实错发。[切出前](evidence/env-follow.png) · [再进入](evidence/env-return.png)

**RA-25 的英文复数已复现。** 同一版两端深色模式 1024 × 720，数据集列表一列显示“1 columns”。另见 RA-13 的中文错误界面。其他本地化及无障碍项仍待验。

## 桌面编辑、执行和结果

| 编号 | 风险与代码位置 | 独立验证办法及合格结果 |
| --- | --- | --- |
| RA-19 P1 | 从同一用例再次进压测时，[入口](../../../../apps/desktop/src/renderer/src/App.vue#L2812)在[恢复草稿](../../../../apps/desktop/src/renderer/src/stores/stress.ts#L305)后仍可能把项目环境写进未保存计划。 | 使用两台合成服务 A/B，项目 A，草稿固定 B 或选跟随。切出，从用例再进，切项目环境。比较编辑器、预览、确认对象、实际收件与历史。不得悄悄将 B 改成 A，跟随和固定分别保持。 |
| RA-20 P2 | [计划展示](../../../../apps/desktop/src/renderer/src/components/StressPanel.vue#L134)依配置匹配，[历史](../../../../apps/desktop/src/main/runs.ts#L75)中的同配置 A/B 可能串最近一次运行。 | 复制完全相同的计划，先运行 B，再重命名、删除 A。按计划 ID、执行 ID 核对标题、最近记录、基线和导出，旧记录缺标识时明确无法归属。 |
| RA-21 P2 | [任务记录的 AI 入口](../../../../apps/desktop/src/renderer/src/components/LocalRunRecords.vue#L309)和[分析前提](../../../../packages/core/src/ai/analysis.ts#L185)可能对不可比基线判断不同。 | 两个不同配置的报告，从计划页和记录页分别尝试分析。不可比时禁止比较，仍可单份分析。合成供应商统计拒绝时外发为零。 |
| RA-22 P1 | 先执行工作流 W 再跑模块 M，[工作流抽屉](../../../../apps/desktop/src/renderer/src/components/WfResultDrawer.vue#L46)、[当前报告](../../../../apps/desktop/src/renderer/src/stores/ai.ts#L541)和[读取来源](../../../../apps/desktop/src/main/ai/sources.ts#L31)可能失配。 | 从 W 的历史抽屉分析，核对预览、脱敏输入摘要、定位都属于 W。W 被清理时清楚拒绝，不能取 M，不能发生外发。 |
| RA-23 P1 | 在线多个接口同时编辑时，[退出聚合](../../../../apps/desktop/src/renderer/src/App.vue#L3909)和[定位](../../../../apps/desktop/src/renderer/src/App.vue#L3947)可能漏报未聚焦的已有接口。已有通用确认，不能推断一定丢稿。 | 两个已保存接口及一个新建接口，分别改头、正文、路径。核对角标计数、逐条定位、关项目、断线和注销，先取消再选择保存或放弃。取消须全部可恢复。 |
| RA-24 P1 | [菜单退出](../../../../apps/desktop/src/main/main.ts#L36)可能在[未保存确认](../../../../apps/desktop/src/main/quitGuard.ts#L92)前关停[在线执行服务](../../../../apps/desktop/src/main/online/execution.ts#L207)。 | 在途和闲置两种状态下，用菜单退出后取消，再发一次任务。与窗口 × 对照，检查服务可用、停止权和收件数；确认退出后方可终止。 |
| RA-25 P2 | 两端英文小窗实见 `2 rows · 1 columns`，在线无效 JSON 显示英文引擎信息。其他翻译、窄屏和焦点尚未逐控件核完。 | 对 0/1/多列、输入错误、长名称、空列表、键盘退出和焦点恢复做双语与深浅色对照。错误主句本地化，解析器原文放详情。 |

## 从安装到自动化接入

| 编号 | 风险与代码位置 | 独立验证办法及合格结果 |
| --- | --- | --- |
| RA-26 P1 | [成员文档](../../../../apps/admin-web/src/views/MemberPublicationView.vue#L20)构造 `apicc://` 跳转。[桌面](../../../../apps/desktop/src/main/main.ts#L323)能处理参数，[当前打包](../../../../apps/desktop/electron-builder.yml#L49)仅目录版。 | 空机验证协议注册、首次启动、复用实例、取消和无客户端时的替代入口。打开后重新校验项目归属。命令行传参成功不能证明浏览器可唤起。 |
| RA-27 P1 | [stdio 示例](../../../../packages/cli/examples/stdio-project.mjs#L79)如果只看失败数量，在 `state=ended` 但[没有行统计](../../../../packages/cli/src/mcp/reportSections.ts#L220)的取消结果时可能以 0 退出。示例已拒绝非 ended 状态。此处限定外部示例，暂列 P1。若正式通道也误判则提升至 P0。 | 让任务失败、取消、超时、过期，记录实际进程退出码和回执。只接受明确终态通过，未知态输出回查标识，禁止自动重提。与 RA-03 分开复核。 |
| RA-28 P1 | [源宿主资源](../../../../packages/execution/scripts/build-source-host-resources.mjs#L12)有平台差异，[启动](../../../../packages/execution/src/source-host/process.ts#L41)及[工具查找](../../../../packages/execution/src/source-host/tools.ts#L72)依赖真实文件和清单。 | 在发行构建环境产出 tgz，移到全新 Windows 和 Linux 消费工程。分别执行受支持的源同步操作，检查平台资源、执行位、清单以及缺件提示。便携目录有依赖不能证明普通包完整。 |
| RA-29 P2 | 从空缓存源码安装可能没有 Electron 运行时。[依赖构建许可](../../../../pnpm-workspace.yaml#L10)、[CI 准备](../../../../scripts/ci-stage.mjs#L59)、[README](../../../../README.md#L68)之间有前提差异。 | 空缓存按文档一次构建目录版，验证运行时准备、架构、离线依赖和首启。文档明确产物路径与失败处理。 |
| RA-30 P1 | [K8s 指引](../../../../deploy/k8s/README.md#L18)提供 HTTP NodePort 健康检查，[浏览器会话](../../../../server/src/main/java/com/autumnharvestc/server/auth/WebSessions.java#L30)对远程连接有额外要求。 | 从独立终端用受信 HTTPS 访问，验证登录、会话续用、退出、Pod 重建和数据恢复。不降低会话要求。若仅提供清单样例，明确标注所缺 TLS、存储与代理步骤。 |
| RA-31 P1 | [服务说明](../../../../server/README.md#L83)包含清理旧数据的路径，管理前端打包顺序、[代理说明](../../../../deploy/runner-agent/README.md#L7)的注册先后需要从零核对。 | 空机照文档准备 Web 产物、激活管理员、注册及绑定节点，提交任务并重连。旧库先备份和试恢复，升级失败从副本回滚。不得把清库作为常规升级。 |

## 在线部署和权限

| 编号 | 风险与代码位置 | 独立验证办法及合格结果 |
| --- | --- | --- |
| RA-32 P1 | 默认[配置](../../../../server/src/main/resources/application.yml#L78)未给执行材料提供独立主密钥，[加密组件](../../../../server/src/main/java/com/autumnharvestc/server/execution/crypto/DeploymentCipher.java#L17)有启用前提。 | 分别在未配置、已配置及恢复环境验证上传、同名新版本、引用、下载、过期和删除。不可用时入口解释缺失条件。冷备数据与密钥分别保管并实测恢复。 |
| RA-33 P1 | [批量编辑角色](../../../../server/src/main/java/com/autumnharvestc/server/access/TeamDirectory.java#L111)可能没有脚本编辑权限。[分类服务关闭](../../../../server/src/main/java/com/autumnharvestc/server/access/AssetMutationGuard.java#L42)时普通改名也可能被拒。 | 用真实普通编辑者分别修改纯名称和脚本，开关分类服务，比较按钮和响应。无法分类时保持拒绝并指出前提，不能直接扩大授权。 |
| RA-34 P1 | 任务已结束、报告待上传的窗口可能不在[授权影响预览](../../../../server/src/main/java/com/autumnharvestc/server/execution/agent/AgentImpact.java#L25)的活动计数中。另查[任务查询](../../../../server/src/main/java/com/autumnharvestc/server/execution/jobs/JobRepo.java#L151)和[撤权](../../../../server/src/main/java/com/autumnharvestc/server/execution/agent/AgentService.java#L96)。 | 用测试代理延后归档，先预览，再撤销或轮换，观察终态和报告交接。不得挂死、重复执行、绕过权限。覆盖已结束未归档、正在执行和未提交三种。 |
| RA-35 P2 | [运营面板](../../../../apps/admin-web/src/api/operations.ts#L45)遇到一条 403 即放弃整区。[授权查询](../../../../server/src/main/java/com/autumnharvestc/server/collaboration/grants/GrantService.java#L183)对文档与 Mock 的许可可能不同。 | 同一项目放两类发布，账号只能管理其中一类，逐类切换。无权项不得泄露，允许项可达，权限整体失效时清空旧内容并显示原因。 |
| RA-36 P2 | [管理台时间](../../../../apps/admin-web/src/views/OperationsView.vue#L121)与[客户端版本时间](../../../../apps/desktop/src/renderer/src/components/ProjectRevisions.vue#L67)精度和时区提示可能不足。 | 两个时区、跨午夜、同一分钟两次变更，核对执行、通知、审计和版本。显示应有可判别的时间基准，详情中能核对毫秒、时区、原时间戳和事件 ID。 |

另需按[全流程清单](cases.md)完成真实身份提供方、真实模型质量和第三方宿主集成。没有环境或未获外发授权时保持待验，不推定产品有缺陷。

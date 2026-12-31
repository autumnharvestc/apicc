# CI163 后的协作、登录、版本、规范同步与项目资料

2026-12-31 后续决定见[多服务器与保持登录](../settings-and-sessions/sessions.md)和[新增验收条件](../settings-and-sessions/requirements.md#iso)。下文的 30 天绝对期限和 60 分钟闲置是前轮保留的基线行为。新分端策略待实施，A01–A05 已有归属、草稿和诊断保护仍需回归。

2026-12-22 · feature/improve-261213 · 基线 2b341a2275211153745db6c830e973c34282571e · 2026-12-24 已实施并核对 295 条路径。增量、实机和未执行的门禁分别见[实施记录](progress.md)

[审查问题与基线证据](review.md) · [协作入口与用户路径](collaboration.md) · [验收及会话诊断](acceptance.md) · [逐项需求](requirements.md) · [分模式进度](evidence.md) · [实施记录](progress.md) · [后续评估](../../../backlog.md#ci163-collaboration-low)

原审查 35 组，含 7 组 P1、24 组 P2 和 4 组 P3。复核增加 A01–A05 与 C12–C14，共 43 组。前五批纳入 39 组，拆为 191 个编号、295 条分模式路径。四组后置方向另存需求池。编号用于核对独立操作，不等同于发现了 191 个缺陷。CI163 通过是用户反馈的基线状态。诊断复现和基线通过用例均不抵扣改进后的验证。

## 决策与替代关系

1. 本次五批顺序取代原审查第六节的四批顺序。保留原编号、事实、限制及优先级。先保护会话和已输入的内容，再集中处理会覆盖他人数据、错误扩大范围或阻断执行的七组问题。
2. 日常协作从客户端当前内容发起。项目成员通过有身份验证的 Web 阅读页接收，外部接收者使用隔离公开页。管理台集中治理。作者可就地撤回，收件人不必进入管理菜单。详见[各端职责](collaboration.md)。
3. 登录暂保留绝对 30 天、闲置 60 分钟的默认策略。优先修正活动识别、恢复期间误清凭据、项目页错误分类和原位重登。后续按实际数据再判断是否区分桌面与 Web 默认值。旧有网络失败直接清档的预期需同步修订。沿用[企业身份与设备管理](../ci160-governance-ai/identity.md)已有的撤销和身份边界。
4. 区分项目材料、复用资产、设计文档、接入资料。执行凭据与附件不自动进入公开资料。保留[外部规范同步](../../../f7g-external-sync.md)的单文件只读来源、人工应用和在线定时检查边界。项目版本历史独立于同步回滚、执行快照和分享副本。
5. 本轮没有新增确认样板。两张[会话复现图](acceptance.md#session)说明当前缺陷。实施与审核遵循[页面展示规范](../../../ui-presentation-guidelines.md)，保留已有导航、未保存项及本地与在线同义操作的一致性。

## 五批安排

| 批次 | 组数 | 编号 | 分模式路径 | 验收重点与依赖 |
| --- | --- | --- | --- | --- |
| 1 | 6 | 27 | 37 | 会话失效、活动续期、原位重登、草稿隔离和未决操作。同期确定 V01、V02 的变更来源、操作者、对象身份、版本与回执关联，供后续写入点接入 |
| 2 | 7 | 41 | 58 | 原七组 P1。同步先接 S07，附件先接 M03，发布范围先接 M07、C03、C06。先保护写入和接收范围，其他批仍需完成相关入口 |
| 3 | 10 | 27 | 40 | 来源、差异、检查计划、策略和材料维护。复测 S01–S03、M01–M02。两种执行位置分验，服务端定时执行走代理 |
| 4 | 11 | 64 | 98 | 客户端分享、成员阅读、外链、报告、Mock、治理及导出。复测 C01、C02、C13，跨端处置必须由真实接收者复查 |
| 5 | 5 | 32 | 62 | 历史、对比、影响、恢复和并发。核对前四批的写入点和跨端定位，先保证记录可靠，再开放恢复 |

## 来源与记录索引

每组标题指向验收清单，编号范围指向对应进度。原文、补充条件和分入口要求共同生效。前置或复测不重复计数。

| 主验批次 | 来源组与需求 | 分类 | 分模式记录 | 编号数 | 路径数 |
| --- | --- | --- | --- | --- | --- |
| 1 | [A01 · 会话识别与重连](requirements.md#a01) | P1 | [A01-1 至 A01-9](evidence.md#a01) | 9 | 12 |
| 1 | [A02 · 原位认证与逐类草稿](requirements.md#a02) | P1 | [A02-1 至 A02-9](evidence.md#a02) | 9 | 9 |
| 1 | [A03 · 有效活动与闲置](requirements.md#a03) | P1 | [A03-1 至 A03-2](evidence.md#a03) | 2 | 3 |
| 1 | [A04 · 设备期限与到期提醒](requirements.md#a04) | P2 | [A04-1 至 A04-2](evidence.md#a04) | 2 | 4 |
| 1 | [A05 · 受控诊断](requirements.md#a05) | P2 | [A05-1 至 A05-2](evidence.md#a05) | 2 | 4 |
| 1 | [C13 · 发布与授权查证](requirements.md#c13) | 补充 | [C13-1 至 C13-3](evidence.md#c13) | 3 | 5 |
| 2 | [S01 · 应用后立即回滚](requirements.md#s01) | P1 | [S01-1 至 S01-3](evidence.md#s01) | 3 | 3 |
| 2 | [S02 · 隐藏变更和过期确认](requirements.md#s02) | P1 | [S02-1 至 S02-3](evidence.md#s02) | 3 | 6 |
| 2 | [S03 · 来源编辑与决策保护](requirements.md#s03) | P1 | [S03-1 至 S03-6](evidence.md#s03) | 6 | 12 |
| 2 | [M01 · 凭据并发保护](requirements.md#m01) | P1 | [M01-1 至 M01-7](evidence.md#m01) | 7 | 7 |
| 2 | [M02 · 按执行目标解析材料](requirements.md#m02) | P1 | [M02-1 至 M02-7](evidence.md#m02) | 7 | 13 |
| 2 | [C01 · 发布范围与读者实见内容](requirements.md#c01) | P1 | [C01-1 至 C01-10](evidence.md#c01) | 10 | 11 |
| 2 | [C02 · 项目成员定位与阅读](requirements.md#c02) | P1 | [C02-1 至 C02-5](evidence.md#c02) | 5 | 6 |
| 3 | [S04 · 来源生命周期](requirements.md#s04) | P2 | [S04-1 至 S04-3](evidence.md#s04) | 3 | 6 |
| 3 | [S05 · 差异分组与安全批量操作](requirements.md#s05) | P2 | [S05-1 至 S05-3](evidence.md#s05) | 3 | 6 |
| 3 | [S06 · 搜索与映射](requirements.md#s06) | P2 | [S06-1 至 S06-4](evidence.md#s06) | 4 | 8 |
| 3 | [S07 · 业务回滚预览](requirements.md#s07) | P2 | [S07-1](evidence.md#s07) | 1 | 2 |
| 3 | [S08 · 定时检查](requirements.md#s08) | P2 | [S08-1 至 S08-3](evidence.md#s08) | 3 | 3 |
| 3 | [S09 · 同步策略](requirements.md#s09) | P2 | [S09-1 至 S09-2](evidence.md#s09) | 2 | 2 |
| 3 | [M03 · 附件维护](requirements.md#m03) | P2 | [M03-1 至 M03-5](evidence.md#m03) | 5 | 5 |
| 3 | [M04 · 材料布局](requirements.md#m04) | P2 | [M04-1](evidence.md#m04) | 1 | 1 |
| 3 | [M05 · 绑定范围](requirements.md#m05) | P2 | [M05-1 至 M05-3](evidence.md#m05) | 3 | 4 |
| 3 | [M06 · 材料分权](requirements.md#m06) | P2 | [M06-1 至 M06-2](evidence.md#m06) | 2 | 3 |
| 4 | [C03 · 有效权限与动作](requirements.md#c03) | P2 | [C03-1 至 C03-5](evidence.md#c03) | 5 | 7 |
| 4 | [C04 · 目录与授权状态](requirements.md#c04) | P2 | [C04-1 至 C04-2](evidence.md#c04) | 2 | 4 |
| 4 | [C05 · 目标、受众与时间](requirements.md#c05) | P2 | [C05-1 至 C05-3](evidence.md#c05) | 3 | 6 |
| 4 | [C06 · 发放、复制和撤回](requirements.md#c06) | P2 | [C06-1 至 C06-7](evidence.md#c06) | 7 | 12 |
| 4 | [C07 · 翻页与对象一致性](requirements.md#c07) | P2 | [C07-1 至 C07-2](evidence.md#c07) | 2 | 4 |
| 4 | [C08 · 历史与定位](requirements.md#c08) | P2 | [C08-1 至 C08-4](evidence.md#c08) | 4 | 5 |
| 4 | [C09 · 共享 Mock](requirements.md#c09) | P2 | [C09-1 至 C09-7](evidence.md#c09) | 7 | 10 |
| 4 | [C10 · 工具退出与返回](requirements.md#c10) | P2 | [C10-1 至 C10-5](evidence.md#c10) | 5 | 6 |
| 4 | [C12 · 报告就地分享](requirements.md#c12) | 补充 | [C12-1 至 C12-14](evidence.md#c12) | 14 | 21 |
| 4 | [C14 · 跨端治理与已有记录](requirements.md#c14) | 补充 | [C14-1 至 C14-10](evidence.md#c14) | 10 | 12 |
| 4 | [M07 · 资料和设计导出](requirements.md#m07) | P2 | [M07-1 至 M07-5](evidence.md#m07) | 5 | 11 |
| 5 | [V01 · 历史记录与检查点](requirements.md#v01) | P2 | [V01-1 至 V01-18](evidence.md#v01) | 18 | 34 |
| 5 | [V02 · 各类版本追溯](requirements.md#v02) | P2 | [V02-1 至 V02-5](evidence.md#v02) | 5 | 10 |
| 5 | [V03 · 语义差异与影响](requirements.md#v03) | P2 | [V03-1 至 V03-2](evidence.md#v03) | 2 | 4 |
| 5 | [V04 · 历史恢复](requirements.md#v04) | P2 | [V04-1 至 V04-4](evidence.md#v04) | 4 | 8 |
| 5 | [V05 · 并发合并与冲突](requirements.md#v05) | P2 | [V05-1 至 V05-3](evidence.md#v05) | 3 | 6 |

V06 版本规范与并行版本、S10 上游扩展、M08 轻量项目资料、C11 讨论与审阅均保留在[低优先级需求池](../../../backlog.md#ci163-collaboration-low)，按独立能力记录现有路径和恢复条件。

## 证据要求

对每个入口记录版本、模式、前提、操作、预期、实测和限制。正常、取消、拒绝、并发、响应丢失、换账号项目、重启恢复按适用条件分别核对。真实零和未观察到分开。界面要能看清对象、状态与下一步，失败时能退出或恢复。检查长名称、窄屏、中文和英文、键盘操作与焦点。

| 对象 | 同一场景中必须能相互核对的证据 |
| --- | --- |
| 登录 | 服务端会话状态、客户端身份、原操作位置、各类草稿、重登后的有效权限 |
| 版本 | 原定义、修改后定义、记录、语义差异、恢复后的实际定义和新修订 |
| 同步 | 来源原文、用户决策、写入结果、同步历史与回滚后的真实文件 |
| 材料 | 材料版本、绑定和使用位置、实际任务输入、服务收件与运行历史 |
| 协作 | 作者选择、最终预览、固定副本、接收者所见和撤销后实际访问 |

遵循[追踪说明](../../../requirements-tracking.md)、[接口四项证据](../../../api-workbench-verification.md)和[增量验证约定](../../../affected-verification.md)。原始会话和日志仅在本机存放。各入口的版本、定向验证与实机记录在[分模式进度](evidence.md)，独立审核结果见[实施记录](progress.md)。仅结构检查通过不能代表开发完成。

```powershell
node scripts/check-requirements.mjs docs/archives/2026-12-workbench/ci163-collaboration
node scripts/check-requirements.mjs docs/archives/2026-12-workbench/ci163-collaboration --close
```

初始范围摘要保存在 [scope.sha256](scope.sha256)。初始 295 条路径均未关闭。最终仍使用这一范围和同一基线检查，详见[实施记录](progress.md)。

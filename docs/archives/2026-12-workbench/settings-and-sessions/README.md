# ApiTern 应用设置、项目导航、连接与登录

2026-12-31 · `feature/improve-261213` · 基线 `e740cefd18e177c2ee964028370cf76d106e72dc` · **本轮实施及分模式验收已完成**

2027-01-01 后续复查见 [AI 配置、生成、审阅和采用](../ai-review-and-adoption/README.md)。手动发现、批量行、用途和业务回程新增[补充清单](../ai-review-and-adoption/requirements.md)，未改本轮冻结记录。[V7 导航图标](samples/README.md#v7)仍为定版。

[工作台总索引](../README.md) · [七批实施与验收](rollout.md) · [8 张样板及修订](samples/README.md) · [原问题与复现](review.md) · [验收清单](requirements.md) · [分模式进度](evidence.md) · [冻结摘要](scope.sha256)

## 实施核对

2027-01-01 · 代码至 `3b148df1`。按冻结范围检查 231 项、292 条路径，`--close` 未关闭 0 条。开发增量实跑 60 组，10,642 例通过、0 失败、2 例按条件跳过。跳过原因、分批提交、实机范围和远端验证边界见[实施与验收](rollout.md#集成验证)。

- [桌面与实机图](client-implementation.md)包括目录、模型、连接、同名项目、同号服务器、网络和同步草稿的核对。图中数据均来自隔离环境。
- [供应商、用途与限制](model-implementation.md)涵盖新增、批量、发现、显示名与实际请求标识、预算、策略和业务返回。
- [登录及设备策略](service-implementation.md)包含分端时限、管理员配置、设备撤销、跨进程和多标签恢复。选择保持登录才适用个人设备周期，未勾选时仍为临时登录。
- [分模式记录](evidence.md)列明每项实测与限制。功能取证与[集成验证](rollout.md)分开记录。

## 最终决定

| 去哪里 | 管理什么 | 细节 |
| --- | --- | --- |
| 顶栏齿轮 | 统一应用设置。通用、AI 与模型、在线执行缓存、插件 | [归属、保存与退出](settings-ai.md) |
| 供应商详情和全部模型 | 共用列表、批量发现、手动多行与粘贴、上下文及输出、用途和个人覆盖 | [模型管理](settings-ai.md#ai-与模型) |
| 左侧项目导航 | 48 px 纯图标。接口沿用原版，其余五项第一版。工具箱固定左下 | [定稿](samples/README.md#v7) |
| 项目工具、接口目录及底栏 | 项目网络离开齿轮。模型与组件保留两个入口。Mock 运行时可从底栏管理 | [入口迁移](workbench.md) |
| 主页连接管理 | 连接编辑、账号与安全、工作区浏览分开。卡片主体可进入，操作常驻 | [交互与退出](workbench.md#connections) |
| 登录与设备 | 记住账号和登录方式，不留密码。个人设备可保持登录。服务分端设策略，切签按身份恢复 | [期限、隔离及 P1／P2](sessions.md) |

优先解决两台服务器的同编号工作区无法并存、登录活跃判断、明文凭据回退及过期后的恢复风险。建议期限单列在[登录方案](sessions.md)内，归档时未改动服务配置。新策略和旧客户端行为见[服务与管理台记录](service-implementation.md)。改造不能降低已有的权限隔离、设备撤销和草稿保护。

## 讨论回查

| 原问题或补充 | 归档落点 |
| --- | --- |
| 首次配置未能完成。长页、预填、关联表、隐晦字段、缺少供应商清单，新增编辑难以分辨 | [前轮 21 项](../ai-settings-175/requirements.md)保留。[复查](review.md#models)及 SUP 补充 |
| 无供应商进入模型、一次加多项、使用显示名和默认值、按需详细编辑、上下文快捷配置 | SUP、MOD、LIM 与[五个模型视图](samples/README.md#v1) |
| 「配置维护」是否重复、手工多行和粘贴是否分开、能否设输出窗口、其他设置是否迁移 | SUP-8 至 SUP-10、MOD-12 至 MOD-17、MOD-28、LIM-1 至 LIM-6、SET。旧图差异逐项标明 |
| 哪些是应用、项目、服务级。网络长表单、密钥即时写、取消、缓存命名、环境全局、项目模型覆盖 | SET、NET、LIM-8 和 LIM-9。见[两项目对照](review.md#network) |
| 项目工具位置、独立快捷入口、目录项目菜单、计划库及 Mock | NAV、TOOL、NET-1 至 NET-3。见[工具菜单](workbench.md) |
| 去掉文字、悬停名称、窄栏、三套比较后混搭 | NAV-1 至 NAV-9。以[最后一次组合](samples/README.md#v7)为准，几何路径随图保留 |
| 连接卡片不响应、四个动作、悬停隐藏、编辑与账号混淆、重复关闭、工作区打开无反馈 | CON、BROW。包括[复现出的双请求、编辑丢失与重复地址](review.md#connections) |
| 一个小时要重登、长期使用、记住账号密码、多台服务器切换 | ISO、AUTH、TTL、REC、DEV。包括[同号冲突及 A 过期后 B 仍可恢复](review.md#servers) |
| Windows 系统加密会否要求 PIN、原明文退路 | AUTH-4 至 AUTH-8。保留[隔离试验的成功与限制](review.md#storage) |

## 追踪清单

每个编号对应可独立复核的动作或条件，路径数按模式展开。数量包含现有行为的必要回归，不能解读为缺陷数。点击组号查看验收条件，点击路径数进入进度表。

| 组 | 来源 | 确认范围 | 编号数 | 路径数 |
| --- | --- | --- | ---: | ---: |
| [SET](requirements.md#set) | [设置归属复核](review.md#settings) | 应用设置与返回路径 | 20 | [24](evidence.md#set) |
| [NET](requirements.md#net) | [项目与本机配置分界](review.md#network) | 本机项目网络和环境 | 21 | [27](evidence.md#net) |
| [SUP](requirements.md#sup) | [AI 首配复查、维护去重](review.md#models) | 供应商和首次使用 | 11 | [11](evidence.md#sup) |
| [MOD](requirements.md#mod) | [多个模型和同名目标复核](review.md#models) | 模型列表、批量添加与替换 | 28 | [28](evidence.md#mod) |
| [LIM](requirements.md#lim) | [上下文与输出窗口复查](review.md#limits) | 容量、用途预算与安全边界 | 12 | [18](evidence.md#lim) |
| [NAV](requirements.md#nav) | [导航样板定稿](review.md#rail) | 侧栏及项目工具入口 | 15 | [30](evidence.md#nav) |
| [TOOL](requirements.md#tool) | [项目工具逐项归属](review.md#rail) | 原入口迁移与上下文快捷操作 | 19 | [27](evidence.md#tool) |
| [CON](requirements.md#con) | [连接管理三张截图与实操](review.md#connections) | 连接管理卡片和表单 | 18 | [18](evidence.md#con) |
| [BROW](requirements.md#brow) | [工作区打开无响应复核](review.md#connections) | 服务器、工作区与账号落点 | 16 | [16](evidence.md#brow) |
| [ISO](requirements.md#iso) | [双服务器实测 P1](review.md#servers) | 多服务器和账号隔离 | 13 | [16](evidence.md#iso) |
| [AUTH](requirements.md#auth) | [保持登录与 PIN 确认 P1](review.md#storage) | 登录偏好及本机凭据 | 10 | [10](evidence.md#auth) |
| [TTL](requirements.md#ttl) | [登录期限与恢复 P1](review.md#renew) | 会话期限与按需续期 | 20 | [29](evidence.md#ttl) |
| [REC](requirements.md#rec) | [认证恢复约束 P1](review.md#recover) | 原位恢复及禁止重复执行 | 20 | [26](evidence.md#rec) |
| [DEV](requirements.md#dev) | [账号与设备管理 P2](review.md#devices) | 设备控制与策略配置 | 8 | [12](evidence.md#dev) |
| **合计** | 全部讨论 | **14 组** | **231** | **292** |

以下为冻结时的起始状态，最新结果见[分模式记录](evidence.md)。待实施 133 条，已有部分实现 75 条，保留行为待复验 84 条。模式为工具 59、本地 59、在线 135、管理端 23、在线本机 8、在线代理 8。原前序结论与样板不能抵扣。没有把 P2 设备管理、策略或其他附带建议移出本轮。编号和模式只随明确的范围变更调整，按[追踪说明](../../../requirements-tracking.md)保留替代关系。

## 旧结论与替代关系

- [CI175 后个人 AI 首轮](../ai-settings-175/README.md)基于 `75cdd119`，本地 `e740cefd` 已提交。保留预填、用途、保护、依赖检查、凭据边界及原实测。新设计更新原长页后的二次导航、供应商和模型关系、维护入口。原清单与摘要不改。
- [环境、设置及主页的原验收](../testing-implementation.md)与[双端布局](../../../f8-project-workbench-parity-design.md)继续约束同义操作、功能差异、环境及执行位置。仅替换明确列出的导航、命名和工具位置，既有前进后退、未保存项与原位编辑应保持。
- [协作与会话](../ci163-collaboration/README.md)中 A01 至 A05 的身份隔离、重登恢复、撤销与脱敏继续有效。本轮更新桌面和 Web 共用默认策略、提醒后只能显式继续、切换时只认当前服务器等行为。沿用[身份源约束](../ci160-governance-ai/identity.md)及[组织 AI 策略](../../../ai-organization-policy.md)。
- 使用[品牌和命名整改后的兼容策略](../../releases/0.1.1-alpha/brand/renaming/README.md)。产品名 ApiTern，既有用户数据、私有目录、历史标识及协议兼容不能因重排入口失效。本轮选择的是业务导航图形，未更换 D 版品牌标记或许可。
- 取舍已明确的旧方案留在变更说明。独立「配置维护」、独立「批量粘贴」、左栏常驻文字、两个一级历史菜单、账号弹窗里的工作区选择均由新交互取代。保留它们原本承载的有效能力。没有新增明文记密码、无限保活、自动重放业务或多窗口需求。

## 后续验收方法

1. 核对[页面展示规范](../../../ui-presentation-guidelines.md)和[样板修订表](samples/README.md)。每次重构对照原图、最终取舍、实机及异常状态。用足够的真实条目检查长名称、关联数据、滚动及焦点。只测可达性不能代替交互和视觉验收。
2. 逐入口记录实际版本、操作、边界、结果与限制。接口相关变更按[四证](../../../api-workbench-verification.md)核对选择、收件、定义、历史。区分本地、在线本机、代理、Web、真实服务与替身。敏感材料仅保留脱敏摘要。
3. 依[开发与交付双基线](../../../affected-verification.md#开发与交付双基线)做定向和增量核对，独审复核原需求、样板与实际交付。远端 CI 与完整门禁分记。归档本身不触发开发、提交、合并或推送。
4. 在仓库根运行 `node scripts/check-requirements.mjs docs/archives/2026-12-workbench/settings-and-sessions` 只检查结构与范围。产品交付前加 `--close`，任何未验路径均阻止闭项。

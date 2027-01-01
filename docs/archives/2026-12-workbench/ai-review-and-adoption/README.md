# ApiTern · AI 配置、生成、审阅和采用

2027-01-01 · `feature/improve-261213` · 基线 52c1461b8639677f32fba331ddd391b2e910cba8 · [实施与分模式复验](implementation.md) · [真实模型复验](real-model.md)

[工作台总索引](../README.md) · [问题与依据](review.md) · [34 张样板和 12 张操作补图](samples/README.md) · [逐项清单](requirements.md) · [分模式进度](evidence.md) · [冻结摘要](scope.sha256) · [验收方法](acceptance.md)

用户需要在自己的业务页面回答三个问题。**本次会交给谁、发送什么？建议具体改了什么、为什么值得采用？看过证据或采用后，怎么回到刚才的位置？** 供应商设置只在需要时进入。业务入口可以选择本次模型，生成后直接审阅，核对后只写草稿。报告分析只读。

## 讨论与决策索引

| 原问题 | 采用的方案及关键边界 | 样板与逐项范围 |
| --- | --- | --- |
| [R1 手动供应商不能发现](review.md#r1) | [按真实协议能力发现](settings.md#discovery)，分开测试连接、查目录和测试模型 | [A2、A4](samples/README.md#a) · [DISC](requirements.md#disc) |
| [R2 首行特例和删除后设置串行](review.md#r2) | [发现和手填共用清单](settings.md#add)。每行独立，新增继承供应商默认协议，按选中项批改，支持上下文和输出上限 | [A1、A3、X01](samples/README.md#a1) · [MODEL](requirements.md#model) |
| [R3 已有模型仍被拦在设置](review.md#r3) | [应用默认与当前项目](settings.md#assignment)，六类用途、五层来源。切项目不铺标签，[兼容旧绑定](settings.md#upgrade) | [B1 至 B3](samples/README.md#b) · [USE](requirements.md#use) |
| [R4 业务入口分散、阶段与按钮错位](review.md#r4) | [就近发起](navigation.md#entries)，明确外发、停止、重试、设置往返和观察来源 | [C1 至 C9](samples/README.md#c) · [START](requirements.md#start) · [SEND](requirements.md#send) · [OBS](requirements.md#obs) |
| [R5 不能判断是否采用](review.md#r5) | [用例和断言](adoption.md#cases)、[请求和数据](adoption.md#data)、[工作流](adoption.md#workflow)按各自对象展示输入、依据、风险和差异 | [D 组](samples/README.md#d) · [E 组](samples/README.md#e) · [CASE](requirements.md#case) · [DATA](requirements.md#data) · [FLOW](requirements.md#flow) |
| [R6 报告遗漏关键证据](review.md#r6) | [逐入口核对](reports.md#entry)，[补齐真实场景与接口聚合](reports.md#stress)，结论可追到同一次记录。保留基线、限制、定位与导出 | [G 组](samples/README.md#g) · [FROM](requirements.md#from) · [FACT](requirements.md#fact) · [STAT](requirements.md#stat) |
| [R7 压测疑似退回比例分配](review.md#r7) | [共享和独立负载](plans.md#load)均可编辑，保留起始速率、阶段、限额、手动计划、差异、撤销、独立授权和实跑 | [F 组](samples/README.md#f) · [LOAD](requirements.md#load) |
| [R8 图标和返回](review.md#r8) | [图标以 V7 为准](navigation.md#icons)，[返回按来路处理](navigation.md#return)。关闭审阅、后退、撤销采用各自独立 | [X 组](samples/README.md#x) · [BACK](requirements.md#back) · [VIS](requirements.md#vis) |
| 保留能力与质量 | [现场验收与四证](acceptance.md)，按独立入口留存对照 | [KEEP](requirements.md#keep) · [QA](requirements.md#qa) |

## 样板和旧决定的适用顺序

- 应用入口、设置层级、设备凭据、用途预算、个人项目隔离、登录、项目工具、右下未保存项与顶栏历史沿用[设置和会话](../settings-and-sessions/README.md)及[项目导航](../navigation-followup.md)。[首次 AI 配置](../ai-settings-175/README.md)和[旧版设置样板](../settings-and-sessions/samples/README.md)未涉及的决定仍有效。
- A、B 更新本次涉及的配置区域。前一套 C 中 C1、C2、C4、C8、C9 保留。后一套 D1、D2、G、F 分别替代 C3、C5、C6、C7 的结果审阅。D3 至 D6 和 E 补充原先没画全的任务。X 是点击状态，不扩大确认范围。原型外层、混用图标和固定返回文案不具有替换产品外壳的效力。
- 当前程序保护、[原 AI 入口与能力](../ci160-governance-ai/desktop-ai.md)、[生成质量与实跑](../ci160-governance-ai/follow-up/quality/README.md)提供防退化依据。视觉冲突遵循用户最后确认和各页标注。样板少画了某个字段或步骤，必须在合理的层级继续提供。超出当前能力的展示须补真实数据或明确限制，不能拿示例冒充事实。
- 旧 21 项、原设置与会话 231 项以及此前的真实生成记录保持原结论。本轮是新增追踪，旧编号不改、不冲销。没有要求扩大到其他设置迁移、重画侧栏、让分析自动改判、自动执行建议或更改未涉及的服务端功能。

## 实施进度

2027-01-02 按原范围核对 301 个编号、587 条路径。`5fbac71a` 的 584 条已验路径继续有效。`5a60f4aa` 修正实测问题后，补齐了 QA-4 本地、在线本机和在线代理的[真实生成质量复核](real-model.md)。共 85 组，含命令行 4 组。查看[实施与增量记录](implementation.md)和[分模式核对](evidence.md#qa)。

## 归档时的建议次序

17 组共 **301 个核对项、587 条适用路径**，含回归约束和反例。范围按 `aa7d7910` 冻结。[进度表](evidence.md)逐个记录入口、执行位置及观察结果。以下六组按依赖安排，功能开发与独立复核可以并行，最后合在同一桌面客户端验证。

| 次序 | 主要范围 | 验收时特别核对 |
| --- | --- | --- |
| 1 | DISC 及供应商相关 KEEP | 手动和两类模板的发现等价。目录读取与收费生成分开 |
| 2 | MODEL | 删除首行、切换协议、混合输入、逐行限制和失败恢复 |
| 3 | USE 及配置兼容 | 六类实际路由、旧三类绑定、预算和跨项目隔离 |
| 4 | START、SEND、BACK、OBS | 实际入口、生成阶段、审阅内返回、采用后跨栏与历史保护 |
| 5 | CASE、DATA、FLOW、LOAD、FROM、FACT、STAT | 先对照来源和约束再改展示。压测与报告分别复核，按各自文件走到可操作结果 |
| 6 | KEEP、VIS、QA 及全组复核 | 各组实施时即核对相应既有能力和有效样板，最终核对整窗、模式、实际质量与剩余缺口 |

## 初次归档核查（aa7d7910）

2027-01-01 从原型逐组核对 4 + 3 + 9 和 6 + 2 + 5 + 5 个页面，附 12 个操作状态。46 张图片均可读取，互不重复。核对了图片引用、仓库相对链接与锚点。除四张明确被替代的旧结果图外，所有画面均有清单对照。

清单结构与冻结摘要检查通过。按路径计，207 条待实施、139 条部分实现、241 条待验。关闭检查按预期返回 2，587 条均未关闭。原设置与会话、个人 AI 首配、管理台与 AI 补项、真实生成质量四份旧清单分别仍为 292、21、89、34 条路径，原关闭检查均通过。

上述数字只对应归档提交。后续的客户端实测、模型回环、自动化验证、已知限制和独立审核见[实施记录](implementation.md)。按[验收方法](acceptance.md)保留所有开放路径。

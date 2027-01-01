# AI 配置、生成和审阅逐项清单

2027-01-01 · 基线 52c1461b · [专题](README.md) · [八组原问题](review.md) · [样板索引](samples/README.md) · [逐模式进度](evidence.md) · [验收方法](acceptance.md)

本轮冻结的是讨论范围和回归要求。包含新交互、原有能力约束、风险反例和取证条件。一个编号对应一项可核对的动作或边界，数量不等于缺陷数。来源列左侧指向复盘，右侧为最近的样板情境，图外能力以本组规则为准。C3、C5、C6、C7 只作历史参照。保留的功能与新增功能同样须复核。调整后重新核对范围摘要，不用历史验收抵扣本轮路径。

工具表示设备级设置或工具兼容。本地与在线表示两种项目形态。按执行位置取证时，本机表示在线本机，代理表示在线代理。涉及接口的路径同时受[四证约束](../../../api-workbench-verification.md)约束，包括不得执行的操作。

[DISC 供应商、发现和测试](#disc) · [MODEL 同一份待添加清单与存量编辑](#model) · [USE 用途、生效来源与兼容](#use) · [START 业务入口及带入的对象](#start) · [SEND 预览、发送与异常恢复](#send) · [BACK 设置往返、审阅和采用后的导航](#back) · [OBS 选择响应作为断言依据](#obs) · [CASE 用例与断言审阅](#case) · [DATA 请求、提取、数据集及列绑定](#data) · [FLOW 工作流编排与实际运行](#flow) · [LOAD 压测编排范围与负载计算](#load) · [FROM 从每类来源打开分析](#from) · [FACT 报告阅读、引用、回程和导出](#fact) · [STAT 压测实际分布与可比基线](#stat) · [KEEP 随样板核对的既有保护](#keep) · [VIS 定版图标与界面一致性](#vis) · [QA 验收证据与可信度](#qa)

<a id="disc"></a>
## DISC　供应商、发现和测试

[详细约束](settings.md#discovery) · [逐模式证据](evidence.md#disc)

| 编号 | 来源 | 模式 | 入口 | 能力边界 | 验收条件 |
| --- | --- | --- | --- | --- | --- |
| DISC-1 | [R1](review.md#r1) · [A4](samples/README.md#a4) | 工具 | 设置首次进入 | 无供应商 | 首屏添加供应商，取消后仍可再进，零联网 |
| DISC-2 | [R1](review.md#r1) · [A1](samples/README.md#a1) | 工具 | 全部模型空态 | 按是否具备供应商分流 | 直达新增供应商或添加模型，无不可用长表 |
| DISC-3 | [R1](review.md#r1) · [A4](samples/README.md#a4) | 工具 | 供应商清单 | 已配置与模板分开 | 按名称或地址搜索，显示凭据状态和模型数，零结果可复位 |
| DISC-4 | [R1](review.md#r1) · [A4](samples/README.md#a4) | 工具 | 新增供应商 | 手动和预设 | 可改预填信息，取消不落盘，与编辑标题区分 |
| DISC-5 | [R1](review.md#r1) · [A4](samples/README.md#a4) | 工具 | 编辑供应商 | 凭据与地址绑定 | 变更目标重核凭据与授权，保存冲突可修复 |
| DISC-6 | [R1](review.md#r1) · [A4](samples/README.md#a4) | 工具 | 保存并添加模型 | 独立凭据写入 | 成功到所属清单，失败能复办且不重复创建 |
| DISC-7 | [R1](review.md#r1) · [A4](samples/README.md#a4) | 工具 | 供应商详情移除 | 迁移或取消 | 先列模型、用途和预算依赖，处理后重开无悬挂 |
| DISC-8 | [R1](review.md#r1) · [A4](samples/README.md#a4) | 工具 | 模板管理 | 导入与刷新 | 预览差异后显式应用，不重建重复维护页 |
| DISC-9 | [R1](review.md#r1) · [A4](samples/README.md#a4) | 工具 | 手建供应商详情的发现 | 无模板身份但协议支持 | 无模型也可主动读取，渲染层与主进程均允许 |
| DISC-10 | [R1](review.md#r1) · [A2](samples/README.md#a2) | 工具 | 手动连接添加页的发现 | 实际地址与鉴权 | 与供应商详情同一合法请求，同一组可选模型 |
| DISC-11 | [R1](review.md#r1) · [A2](samples/README.md#a2) | 工具 | 内置预设发现 | 服务配置有效 | 既有发现无需再次导入，不静默跟随模板换地址 |
| DISC-12 | [R1](review.md#r1) · [A2](samples/README.md#a2) | 工具 | 导入模板发现 | 模板刷新与自定义覆盖 | 保留手改，能力依保存后的连接判定 |
| DISC-13 | [R1](review.md#r1) · [A4](samples/README.md#a4) | 工具 | 供应商测试连接 | 零模型与多模型 | 仅轻量读取，明确验证范围，不偷调首模型或消耗生成额度 |
| DISC-14 | [R1](review.md#r1) · [A4](samples/README.md#a4) | 工具 | 供应商模型行测试 | 仅所点的模型 | 预示费用、ID 与目的地，确认短生成，能取消，分开显示连接和输出异常 |
| DISC-15 | [R1](review.md#r1) · [A4](samples/README.md#a4) | 工具 | 全部模型行测试 | 跨供应商同名项 | 实际收件仅命中所选的模型和协议，没有项目正文 |
| DISC-16 | [R1](review.md#r1) · [A2](samples/README.md#a2) | 工具 | 按兼容协议取目录 | 根地址有无版本段和尾斜杠 | 保留根路径只追加一次 models，禁止猜地址、跨站重定向或泄露凭据 |
| DISC-17 | [R1](review.md#r1) · [A2](samples/README.md#a2) | 工具 | 不支持发现的协议 | 适配器无目录能力 | 说明原因，可直接手填完成，测试模型仍独立 |
| DISC-18 | [R1](review.md#r1) · [A2](samples/README.md#a2) | 工具 | 打开添加页和切换页签 | 用户没有发起发现 | 零目录请求、零推理，切换不清已有输入 |
| DISC-19 | [R1](review.md#r1) · [A2](samples/README.md#a2) | 工具 | 发现失败后的处理 | 缺密钥、401、403、404/405 | 分别说明认证、权限或能力，保留输入并能修正或改手填 |
| DISC-20 | [R1](review.md#r1) · [A2](samples/README.md#a2) | 工具 | 发现异常重试 | 网络、超时、限流、结构错误、空目录、无匹配 | 区分错误和空态，保留焦点，仅主动重试 |
| DISC-21 | [R1](review.md#r1) · [A2](samples/README.md#a2) | 工具 | 刷新或取消发现 | 切换目标、身份、协议和修订 | 迟到结果不回填，不越过原超时、并发和体积限制 |
| DISC-22 | [R1](review.md#r1) · [A2](samples/README.md#a2) | 工具 | 多页目录 | 受限同源续页 | 去重，能看是否读完和被截原因，目标消失需复核 |
| DISC-23 | [R1](review.md#r1) · [A2](samples/README.md#a2) | 工具 | 发现结果筛选 | 名称、ID、已添加和勾选 | 可隐藏已添加，仅全选当前可见有效项，过滤不丢选择 |
| DISC-24 | [R1](review.md#r1) · [A2](samples/README.md#a2) | 工具 | 目录能力建议 | 服务仅回 ID 或返回扩展字段 | 区分来源、未知和个人设置，不能保证生成可用或覆盖上限 |

<a id="model"></a>
## MODEL　同一份待添加清单与存量编辑

[详细约束](settings.md#add) · [逐模式证据](evidence.md#model)

| 编号 | 来源 | 模式 | 入口 | 能力边界 | 验收条件 |
| --- | --- | --- | --- | --- | --- |
| MODEL-1 | [R2](review.md#r2) · [A4](samples/README.md#a4) | 工具 | 供应商所属模型列表 | 当前连接 | 搜索和编辑只影响当前供应商，ID、显示名、容量和用途同时可辨 |
| MODEL-2 | [R2](review.md#r2) · [A4](samples/README.md#a4) | 工具 | 全部模型列表 | 跨供应商 | 组合过滤与同名消歧，和供应商详情共用同一份记录 |
| MODEL-3 | [R2](review.md#r2) · [A1](samples/README.md#a1) | 工具 | 供应商内添加 | 固定当前供应商 | 来源与默认协议可见且不可错投 |
| MODEL-4 | [R2](review.md#r2) · [A1](samples/README.md#a1) | 工具 | 全部模型内添加 | 先选目标供应商 | 切换前保护输入，重新核对默认协议和发现结果 |
| MODEL-5 | [R2](review.md#r2) · [A1](samples/README.md#a1) | 工具 | 手动添加一行 | 仅 ID 必填 | 显示名可省略，发送 ID 正确，显示名编辑不改真实目标 |
| MODEL-6 | [R2](review.md#r2) · [A1](samples/README.md#a1) | 工具 | 手动连续添加 | 所有行完全平等 | 逐行保留协议、能力、参数、限制与错误，保存后重开一致 |
| MODEL-7 | [R2](review.md#r2) · [A1](samples/README.md#a1) | 工具 | 手动清单多行粘贴 | 包含空行、重复、前后空格 | 按行拆入同一表格，可继续编辑，不增独立粘贴页 |
| MODEL-8 | [R2](review.md#r2) · [A2](samples/README.md#a2) | 工具 | 发现项加入清单 | 既有手动输入 | 去重合并，切回手动仍可逐行改，取消不落盘 |
| MODEL-9 | [R2](review.md#r2) · [A3](samples/README.md#a3) | 工具 | 高级配置 | 按稳定行标识定位 | 任意行可改协议、结构化输出、流式、温度及推理选项，互不覆盖 |
| MODEL-10 | [R2](review.md#r2) · [A3](samples/README.md#a3) | 工具 | 删除第一行 | A 为 128K 且流式关，B 保持默认 | 删除 A 再存，B 的限制与流式都保持自己的值 |
| MODEL-11 | [R2](review.md#r2) · [A1](samples/README.md#a1) | 工具 | 插入、重排与删除中间行 | 首项无效或已存在 | 配置、错误与默认选项跟随各自行，无继承串行 |
| MODEL-12 | [R2](review.md#r2) · [X01](samples/README.md#x01) | 工具 | 批量设置 | 仅选中行和指定字段 | 混合值可辨，应用或取消可预期，不改变其他属性与添加范围 |
| MODEL-13 | [R2](review.md#r2) · [A1](samples/README.md#a1) | 工具 | 行校验 | 新空行、失焦和提交 | 初始无红字，空行忽略，非法字符和超长提示只指向目标字段 |
| MODEL-14 | [R2](review.md#r2) · [A1](samples/README.md#a1) | 工具 | 重复检查 | 供应商、协议与规范化 ID | 已有项、批内重复、无效和可加分别可识别，数量准确 |
| MODEL-15 | [R2](review.md#r2) · [A1](samples/README.md#a1) | 工具 | 已有项转编辑 | 从重复行发起 | 打开正确模型，返回仍保留其余待添加内容 |
| MODEL-16 | [R2](review.md#r2) · [A1](samples/README.md#a1) | 工具 | 添加确认 | 一条有效混合无效或已存在 | 确认前显示实际范围，零项禁用，只处理有效项时保留未处理行 |
| MODEL-17 | [R2](review.md#r2) · [A1](samples/README.md#a1) | 工具 | 批量保存重试 | 写入失败或版本冲突 | 保留纠错现场，重试无覆盖或重复，主操作用简短动词 |
| MODEL-18 | [R2](review.md#r2) · [A1](samples/README.md#a1) | 工具 | 添加时设应用默认 | 手填一条、多条及只发现一条 | 可从有效新增项中选，取消不改旧默认，移除选中目标重新选择 |
| MODEL-19 | [R2](review.md#r2) · [A3](samples/README.md#a3) | 工具 | 调用协议初始值 | 多协议供应商 | 手填、粘贴、发现和批量均继承首选，改动仅用已启用协议 |
| MODEL-20 | [R2](review.md#r2) · [A3](samples/README.md#a3) | 工具 | 供应商更改首选 | 存量模型已保存具体协议 | 只改变新增默认，已引用协议移除前阻止并列影响 |
| MODEL-21 | [R2](review.md#r2) · [A3](samples/README.md#a3) | 工具 | 能力组合校验 | 协议、结构化、流式和推理限制 | 互斥值不可保存，修正后只影响本行 |
| MODEL-22 | [R2](review.md#r2) · [A1](samples/README.md#a1) | 工具 | 上下文快捷设置 | 每行可独立调整 | 自动、32K 至 256K、自定义和恢复均有效，128K 为 131072 Token |
| MODEL-23 | [R2](review.md#r2) · [A1](samples/README.md#a1) | 工具 | 输出上限快捷设置 | 服务及个人配置 | 可单独设、批量改、自定义并恢复继承 |
| MODEL-24 | [R2](review.md#r2) · [A3](samples/README.md#a3) | 工具 | 模型有效上限 | 输入输出共享或独立，含推理用量 | 能力、个人限制与预算区分，执行不越界，无可靠计数不报精确余量 |
| MODEL-25 | [R2](review.md#r2) · [A4](samples/README.md#a4) | 工具 | 复制模型 | 同目标不同参数 | 保留原配置，副本身份独立 |
| MODEL-26 | [R2](review.md#r2) · [A4](samples/README.md#a4) | 工具 | 另存模型 | 变更 ID、协议或供应商 | 旧项和原用途仍可用，旧凭据、能力、测试状态不串给新目标 |
| MODEL-27 | [R2](review.md#r2) · [A4](samples/README.md#a4) | 工具 | 替换模型 | 存量引用与修订 | 展示受影响用途和限制，确认后按新目标复核 |
| MODEL-28 | [R2](review.md#r2) · [A4](samples/README.md#a4) | 工具 | 移除模型 | 含应用及项目引用 | 先迁移或解除，取消不留半成品，不能静默改成其他供应商 |
| MODEL-29 | [R2](review.md#r2) · [A4](samples/README.md#a4) | 工具 | 编辑或新增后回列表 | 全部模型和当前供应商 | 恢复来源搜索、滚动和焦点，新条目可定位 |

<a id="use"></a>
## USE　用途、生效来源与兼容

[详细约束](settings.md#assignment) · [逐模式证据](evidence.md#use)

| 编号 | 来源 | 模式 | 入口 | 能力边界 | 验收条件 |
| --- | --- | --- | --- | --- | --- |
| USE-1 | [R3](review.md#r3) · [B1](samples/README.md#b1) | 工具 | 主页进入用途分配 | 无活动项目 | 只显示应用，不借用上次项目 |
| USE-2 | [R3](review.md#r3) · [B2](samples/README.md#b2) | 本地、在线 | 项目中进入用途分配 | 二十个标签、同名项目、长名 | 始终只在应用默认和当前项目间切换，项目全名、工作区与模式可辨 |
| USE-3 | [R3](review.md#r3) · [B1](samples/README.md#b1) | 本地、在线 | 设置应用默认 | 个人设备配置 | 无逐项指定时生效，不要求先填全六项 |
| USE-4 | [R3](review.md#r3) · [B2](samples/README.md#b2) | 本地、在线 | 设置项目默认 | 当前项目的个人配置 | 项目文件和团队配置零增量，不影响别的项目 |
| USE-5 | [R3](review.md#r3) · [B2](samples/README.md#b2) | 本地、在线 | 按用途覆盖 | 五级配置均可区分 | 本次、项目用途、项目默认、应用用途、应用默认依次解析，实际发往所示模型 |
| USE-6 | [R3](review.md#r3) · [B2](samples/README.md#b2) | 本地、在线 | 单项恢复继承 | 逐行显示来源 | 应用逐项差异仍保留，禁用的用途不复活 |
| USE-7 | [R3](review.md#r3) · [B2](samples/README.md#b2) | 本地、在线 | 全部继承 | 项目存在多项覆盖 | 明确影响，取消维持原值，保存重开后逐项核对 |
| USE-8 | [R3](review.md#r3) · [B3](samples/README.md#b3) | 工具 | 无默认模型时选择 | 已有有效模型 | 可选应用默认或仅本次用，不要求逐个目的配置 |
| USE-9 | [R3](review.md#r3) · [A4](samples/README.md#a4) | 本地、在线 | 模型行进入用途分配 | 预选当前模型 | 只修改明确选定用途，返回原行 |
| USE-10 | [R3](review.md#r3) · [B1](samples/README.md#b1) | 本地、在线 | 用途分配进入管理模型 | 含未保存分配 | 取消或保存后恢复来源及有效选择 |
| USE-11 | [R3](review.md#r3) · [B1](samples/README.md#b1) | 本地、在线 | 接口与用例生成路由 | 含契约补充、请求覆盖 | 单独指定和实际收件一致，四证 |
| USE-12 | [R3](review.md#r3) · [B1](samples/README.md#b1) | 本地、在线 | 断言与响应提取路由 | 含契约、观察、提取 | 旧用途冲突需解决，核对授权和实际模型，四证 |
| USE-13 | [R3](review.md#r3) · [B1](samples/README.md#b1) | 本地、在线 | 测试数据生成路由 | 生成及绑定 | 不借用其他用途预算，四证 |
| USE-14 | [R3](review.md#r3) · [B1](samples/README.md#b1) | 本地、在线 | 工作流编排路由 | 独立模型 | 本次选择优先，调用目的、保护和审计一致 |
| USE-15 | [R3](review.md#r3) · [B1](samples/README.md#b1) | 本地、在线 | 压测编排路由 | 独立模型 | 只发送本次批准的编排材料，保留执行保护 |
| USE-16 | [R3](review.md#r3) · [B1](samples/README.md#b1) | 本地、在线 | 报告分析路由 | 所有报告类型 | 选择与实际分析目标一致，无权不能降级绕过 |
| USE-17 | [R3](review.md#r3) · [B2](samples/README.md#b2) | 本地 | 切换本地项目 | 真实根、工作区、分组与项目 | 同名、复制和不同根不串个人设置 |
| USE-18 | [R3](review.md#r3) · [B2](samples/README.md#b2) | 在线 | 切换在线项目 | 服务器、账号、工作区、分组与项目 | 相同数字 ID 不串配置，重登和锁定不误用旧成员 |
| USE-19 | [R3](review.md#r3) · [B2](samples/README.md#b2) | 本地、在线 | 旧三类映射到新六类 | 绑定不同供应商及显式停用 | 逐任务保留生效目标和限制，无法无损映射时展示差异，显式复核 |
| USE-20 | [R3](review.md#r3) · [B1](samples/README.md#b1) | 本地、在线 | 使用预算 | 用途、模型与累计 | 保留跳转、余量和超限处理，不能自动改选绕过 |
| USE-21 | [R3](review.md#r3) · [B1](samples/README.md#b1) | 本地、在线 | 应用保护 | 设备密钥、会话凭据与组织策略 | 凭据不可用、停用、拒绝和未配置分开，未知授权不发送 |
| USE-22 | [R3](review.md#r3) · [B1](samples/README.md#b1) | 工具 | 原工具调用契约 | 旧客户端、CLI、SDK 和 MCP 既有边界 | 旧数据可读，六类显示不破坏既有用途、审计、权限与预算 |

<a id="start"></a>
## START　业务入口及带入的对象

[详细约束](navigation.md#entries) · [逐模式证据](evidence.md#start)

| 编号 | 来源 | 模式 | 入口 | 能力边界 | 验收条件 |
| --- | --- | --- | --- | --- | --- |
| START-1 | [R4](review.md#r4) · [C9](samples/README.md#c9) | 本地、在线 | 接口调试主操作 | 有归属接口，含临时编辑 | 显示当前草稿或定义，调用一次，关闭回原调试标签，四证 |
| START-2 | [R4](review.md#r4) · [C9](samples/README.md#c9) | 本地、在线 | 接口窄屏更多 | 主入口收起 | 相同生成路径，返回焦点可见，四证 |
| START-3 | [R4](review.md#r4) · [C9](samples/README.md#c9) | 本地、在线 | 接口设计页生成 | 有改动的契约草稿 | 来源准确，返回同一契约节点，四证 |
| START-4 | [R4](review.md#r4) · [C9](samples/README.md#c9) | 本地、在线 | 自由请求发起 | 缺少项目归属 | 可离开或建立合法归属，不暗选项目，无外发，四证 |
| START-5 | [R4](review.md#r4) · [D1](samples/README.md#d1) | 本地、在线 | 单接口用例空态 | 尚无用例 | 生成入口明显，取消恢复空态，四证 |
| START-6 | [R4](review.md#r4) · [D1](samples/README.md#d1) | 本地、在线 | 已有用例列表标题栏 | 原用例有未保存修改 | 生成始终可达，回列表保留原选择及编辑，四证 |
| START-7 | [R4](review.md#r4) · [D1](samples/README.md#d1) | 本地、在线 | 契约生成计划中补充 | 原规则与已选候选 | 区分缺口、假设、重叠与冲突，退出恢复规则选择，四证 |
| START-8 | [R4](review.md#r4) · [D3](samples/README.md#d3) | 本地、在线 | 本用例请求区 | 就近生成请求数据 | 当前用例与覆盖范围明确，关闭回同一字段，四证 |
| START-9 | [R4](review.md#r4) · [D2](samples/README.md#d2) | 本地、在线 | 断言区按契约生成 | 当前契约与选择范围 | 断言依据直达，不依赖省略号，四证 |
| START-10 | [R4](review.md#r4) · [D2](samples/README.md#d2) | 本地、本机、代理 | 断言区按观察生成 | 来自同一用例的可用证据 | 逐位置核对响应来源，缺失或不符可解释，四证 |
| START-11 | [R4](review.md#r4) · [D4](samples/README.md#d4) | 本地、在线 | 响应提取区 | 来源响应可辨 | 直接生成提取建议，返回对应行，四证 |
| START-12 | [R4](review.md#r4) · [D5](samples/README.md#d5) | 本地、在线 | 数据集列表生成 | 原列表、筛选与选中项 | 可选合法依据，创建后定位，取消回原列表，四证 |
| START-13 | [R4](review.md#r4) · [D5](samples/README.md#d5) | 本地、在线 | 数据集编辑区生成 | 原数据集有修改 | 新建不覆盖已有内容，返回原行，四证 |
| START-14 | [R4](review.md#r4) · [D5](samples/README.md#d5) | 本地、在线 | 用例数据区发起生成 | 从用例新建数据集 | 新建和绑定分别决定，可返回发起用例，四证 |
| START-15 | [R4](review.md#r4) · [D6](samples/README.md#d6) | 本地、在线 | 用例绑定区发起建议 | 已有或新数据集 | 直达映射，取消保留旧绑定，四证 |
| START-16 | [R4](review.md#r4) · [E1](samples/README.md#e1) | 本地、在线 | 工作流画布发起 | 含手动组合入口 | AI 与手动可区分，退出恢复选择、视口、属性区 |
| START-17 | [R4](review.md#r4) · [F1](samples/README.md#f1) | 本地、在线 | 新压测计划发起 | 单接口用例转压测及新草稿 | 可补选合格目标，不丢原配置，四证 |
| START-18 | [R4](review.md#r4) · [F1](samples/README.md#f1) | 本地、在线 | 既有压测计划发起 | 草稿已有场景与阶段 | 原位发起保留手动工具，取消恢复场景和阶段 |
| START-19 | [R4](review.md#r4) · [C9](samples/README.md#c9) | 本地、在线 | 只读和失权入口 | 本地只读或在线无操作权 | 阻止越权发送与写入，原因和可用退路明确 |

<a id="send"></a>
## SEND　预览、发送与异常恢复

[详细约束](navigation.md#stages) · [逐模式证据](evidence.md#send)

| 编号 | 来源 | 模式 | 入口 | 能力边界 | 验收条件 |
| --- | --- | --- | --- | --- | --- |
| SEND-1 | [R4](review.md#r4) · [C1](samples/README.md#c1) | 本地、在线 | 准备生成 | 对象和业务要求 | 送出前聚焦业务内容，不出现已生成或零项采用 |
| SEND-2 | [R4](review.md#r4) · [C1](samples/README.md#c1) | 本地、在线 | 本次模型选择 | 可用但未绑定 | 就地任选仅本次生效，无可用项才直达缺项 |
| SEND-3 | [R4](review.md#r4) · [C1](samples/README.md#c1) | 本地、在线 | 换模型重建预览 | 有有效模型和旧授权 | 新建预览不误报配置缺失，原确认失效，未确认零请求 |
| SEND-4 | [R4](review.md#r4) · [C1](samples/README.md#c1) | 本地、在线 | 补充要求 | 用例、断言、分析可选，编排必填 | 保留手填输入，展示实际发送内容和限制 |
| SEND-5 | [R4](review.md#r4) · [C1](samples/README.md#c1) | 本地、在线 | 内容选择 | 按任务能力提供 | 正向勾选、必需锁定、正文默认关，头和示例可辨，四证 |
| SEND-6 | [R4](review.md#r4) · [X02](samples/README.md#x02) | 本地、在线 | 查看发送预览 | 脱敏项目与用户要求 | 实际请求与预览一致，凭据、认证、Cookie、排除项均不外发，四证 |
| SEND-7 | [R4](review.md#r4) · [X02](samples/README.md#x02) | 本地、在线 | 长预览和局部排除 | 单项及多页证据 | 单项无冗余分页，保留字节、Token、截断、遗漏、定位和局部选择 |
| SEND-8 | [R4](review.md#r4) · [C1](samples/README.md#c1) | 本地、在线 | 确认发送 | 地址、模型、策略和预算 | 确认前零调用，重复点击不重复提交，变化重新确认，区分模型和业务收件，四证 |
| SEND-9 | [R4](review.md#r4) · [C2](samples/README.md#c2) | 本地、在线 | 生成中 | 可获得的尝试、阶段及计时 | 保留停止，无虚假进度、已生成文案或提前采用 |
| SEND-10 | [R4](review.md#r4) · [C2](samples/README.md#c2) | 本地、在线 | 停止或生成中关闭 | 含 Esc 和在途响应 | 停止后无隐式重试，保留输入，迟到结果不接管下一任务 |
| SEND-11 | [R4](review.md#r4) · [C8](samples/README.md#c8) | 本地、在线 | 失败或无结果 | 网络、超时、限流、结构、策略、预算、过期 | 说明具体原因，能改模型或要求、重试、取消，无伪成功 |
| SEND-12 | [R4](review.md#r4) · [C8](samples/README.md#c8) | 本地、在线 | 重新生成或重试 | 旧结果有勾选与编辑 | 回准备保留对象与输入，明确处理手改，再确认才调，不混合结果 |
| SEND-13 | [R4](review.md#r4) · [D1](samples/README.md#d1) | 本地、在线 | 生成详情 | 查看模型、来源、发送与限制 | 详情可读，关闭恢复审阅行，标识和原始数据次级展开 |
| SEND-14 | [R4](review.md#r4) · [C2](samples/README.md#c2) | 本地、在线 | 后台完成 | 生成期间切换项目或工作区 | 只通知原任务，回到来源校验身份、版本和权限，无强跳 |

<a id="back"></a>
## BACK　设置往返、审阅和采用后的导航

[详细约束](navigation.md#return) · [逐模式证据](evidence.md#back)

| 编号 | 来源 | 模式 | 入口 | 能力边界 | 验收条件 |
| --- | --- | --- | --- | --- | --- |
| BACK-1 | [R8](review.md#r8) · [C1](samples/README.md#c1) | 本地、在线 | 用例生成去设置 | 有手填要求、内容勾选和本次选择 | 保存或退出回原任务，重建预览，零重发，四证 |
| BACK-2 | [R8](review.md#r8) · [D2](samples/README.md#d2) | 本地、在线 | 断言生成去设置 | 已选契约或观察 | 恢复依据与来源，不因设置回跳丢失选择，四证 |
| BACK-3 | [R8](review.md#r8) · [D3](samples/README.md#d3) | 本地、在线 | 请求覆盖去设置 | 有当前覆盖 | 回原用例准备页，保留修改，四证 |
| BACK-4 | [R8](review.md#r8) · [D4](samples/README.md#d4) | 本地、在线 | 提取建议去设置 | 选中的响应 | 复核响应仍可用，不换成最新一条，四证 |
| BACK-5 | [R8](review.md#r8) · [D5](samples/README.md#d5) | 本地、在线 | 数据生成去设置 | 原数据上下文 | 恢复列、要求与目标，四证 |
| BACK-6 | [R8](review.md#r8) · [D6](samples/README.md#d6) | 本地、在线 | 数据绑定去设置 | 源数据集和用例 | 重验版本，失效时保留可修正输入，四证 |
| BACK-7 | [R8](review.md#r8) · [E1](samples/README.md#e1) | 本地、在线 | 工作流编排去设置 | 目标和原画布 | 恢复业务要求及有效选择，不新增节点 |
| BACK-8 | [R8](review.md#r8) · [F1](samples/README.md#f1) | 本地、在线 | 压测编排去设置 | 目标及限制 | 保留有效选择与原限额，不启动任务 |
| BACK-9 | [R8](review.md#r8) · [G1](samples/README.md#g1) | 本地、本机、代理 | 报告分析去设置 | 报告及基线 | 回原次分析，重核身份，不能换记录或重跑，四证 |
| BACK-10 | [R8](review.md#r8) · [C2](samples/README.md#c2) | 本地、在线 | 生成结束转入审阅 | 来源仍在前台 | 同一任务进度替换为可决策详情，不叠抢焦层，不丢原编辑器 |
| BACK-11 | [R8](review.md#r8) · [D1](samples/README.md#d1) | 本地、在线 | 审阅时查看依据 | 契约、响应或原图 | 最内层先退，恢复候选、编辑、视口和焦点，不堆顶栏历史，四证 |
| BACK-12 | [R8](review.md#r8) · [X04](samples/README.md#x04) | 本地、在线 | 核对变更后继续编辑 | 手改、选择或风险未完成 | 回到原列表同一项，保留未提交修改 |
| BACK-13 | [R8](review.md#r8) · [X04](samples/README.md#x04) | 本地、在线 | 取消采用或关闭审阅 | 含键盘、关闭窗口及手改 | 离开有保护，可留下，放弃本轮后来源草稿不变，四证 |
| BACK-14 | [R8](review.md#r8) · [C4](samples/README.md#c4) | 本地、在线 | 跨栏目采用 | 接口到测试及用例到数据集 | 目标可达且离开保护通过才写一次，后退回原位置，前进不重复采用，四证 |
| BACK-15 | [R8](review.md#r8) · [X05](samples/README.md#x05) | 本地、在线 | 原位采用 | 同一业务对象 | 不制造多余历史，查看变更可回对应草稿，四证 |
| BACK-16 | [R8](review.md#r8) · [C4](samples/README.md#c4) | 本地、在线 | 采用后继续浏览 | 换其他对象、栏目和项目 | 不残留常驻返回按钮，保留每项目历史上限和独立前进后退 |
| BACK-17 | [R8](review.md#r8) · [X06](samples/README.md#x06) | 本地、在线 | 撤销尚未保存的内容 | 仅本次且未再次改动 | 先核对实际范围，再撤销，不影响其他编辑，四证 |
| BACK-18 | [R8](review.md#r8) · [X06](samples/README.md#x06) | 本地、在线 | 撤销遇二次编辑或已保存 | 保存、移除与冲突并存 | 明确拒绝或安全子集，不覆盖后续改动，四证 |
| BACK-19 | [R8](review.md#r8) · [C4](samples/README.md#c4) | 本地、在线 | 保存单项 | 同时存在其他草稿 | 仅当前对象落盘，重开一致，四证 |
| BACK-20 | [R8](review.md#r8) · [C4](samples/README.md#c4) | 本地、在线 | 批量保存本次采用 | 混有其他未保存项 | 限定本批，逐项显示成功和失败，重试不重复，四证 |
| BACK-21 | [R8](review.md#r8) · [C4](samples/README.md#c4) | 本地、在线 | 右下未保存项及关闭项目 | 切工作区、退出或原目标消失 | 能定位、取消退出、处理失效及恢复可用草稿，四证 |
| BACK-22 | [R8](review.md#r8) · [X05](samples/README.md#x05) | 在线 | 采用后在线保存冲突 | 并发换版本、成员退出、连接变化 | 保留允许的个人草稿，不覆盖远端，复核权限，不泄露旧材料，四证 |

<a id="obs"></a>
## OBS　选择响应作为断言依据

[详细约束](navigation.md#entries) · [逐模式证据](evidence.md#obs)

| 编号 | 来源 | 模式 | 入口 | 能力边界 | 验收条件 |
| --- | --- | --- | --- | --- | --- |
| OBS-1 | [R4](review.md#r4) · [D2](samples/README.md#d2) | 本地 | 本地模块当前结果选择观察 | 可证明归属的同一用例行 | 选中行带入断言，结果更新后重验，返回原结果，四证 |
| OBS-2 | [R4](review.md#r4) · [D2](samples/README.md#d2) | 本地 | 本地任务记录选择观察 | 可信模块归档 | 同名用例不串行，不可用时说明原因，返回原记录，四证 |
| OBS-3 | [R4](review.md#r4) · [D2](samples/README.md#d2) | 本机、代理 | 在线执行结果选择观察 | 有证据及已采集响应 | 本机与代理各自核对任务和位置，回原数据行，四证 |

<a id="case"></a>
## CASE　用例与断言审阅

[详细约束](adoption.md#cases) · [逐模式证据](evidence.md#case)

| 编号 | 来源 | 模式 | 入口 | 能力边界 | 验收条件 |
| --- | --- | --- | --- | --- | --- |
| CASE-1 | [R5](review.md#r5) · [D1](samples/README.md#d1) | 本地、在线 | 用例候选列表 | 重复、可用、待准备、冲突、不可执行 | 首屏展开有判断价值的详情，点击不勾选，忽略项能查原因，四证 |
| CASE-2 | [R5](review.md#r5) · [D1](samples/README.md#d1) | 本地、在线 | 用例请求详情 | 方法、路径、环境、前置条件 | 可比默认、草稿、建议、继承关系与来源，示例数据不能称已就绪，四证 |
| CASE-3 | [R5](review.md#r5) · [D1](samples/README.md#d1) | 本地、在线 | 用例预期详情 | 同状态码不同业务含义 | 区分已发货和重复取消，显示状态、业务码、消息、理由与依据，四证 |
| CASE-4 | [R5](review.md#r5) · [D1](samples/README.md#d1) | 本地、在线 | 候选编辑 | 手改参数或预期 | 同步重算可用性、冲突、依据和待写入范围，四证 |
| CASE-5 | [R5](review.md#r5) · [X03](samples/README.md#x03) | 本地、在线 | 候选脚本审阅 | 前置、后置与副作用 | 默认不批量接受，可看全文、逐条选择或拒绝，无运行或代批，四证 |
| CASE-6 | [R5](review.md#r5) · [X03](samples/README.md#x03) | 本地、本机、代理 | 显式运行含脚本用例 | 权限、信任与在线审批 | 草稿采纳不代替批准，三路分别核对限制和运行，四证 |
| CASE-7 | [R5](review.md#r5) · [X04](samples/README.md#x04) | 本地、在线 | 用例变更清单 | 两项选中一项未选 | 落点、实际输入、新增替换保留移除明确，未选零写入，四证 |
| CASE-8 | [R5](review.md#r5) · [X05](samples/README.md#x05) | 本地、在线 | 采用前变更校验 | 模型返回后改来源、目标、权限或修订 | 过期不可写，能复核或取消，重复确认不重复新增，四证 |
| CASE-9 | [R5](review.md#r5) · [D1](samples/README.md#d1) | 本地、本机、代理 | 手动运行采用后的用例 | 已保存与草稿分离 | 区分 404 和两种 409，核对实际请求和断言结果，四证 |
| CASE-10 | [R5](review.md#r5) · [D2](samples/README.md#d2) | 本地、在线 | 断言详情 | 当前规则、候选和证据并列 | 显示路径、操作符、类型、期望、观察和适用响应，推测单列，四证 |
| CASE-11 | [R5](review.md#r5) · [D2](samples/README.md#d2) | 本地、在线 | 断言关系判别 | 重复、包含、互斥、可共存与不兼容 | 依据不足的性能阈值和覆盖冲突不预选，无静默替换，四证 |
| CASE-12 | [R5](review.md#r5) · [X07](samples/README.md#x07) | 本地、在线 | 冲突断言二次核对 | 现有 200 与观察 409 | 可保留原规则或显式替换，未选不动，四证 |
| CASE-13 | [R5](review.md#r5) · [D2](samples/README.md#d2) | 本地、本机、代理 | 实际运行采用的断言 | 契约和观察分开 | 历史中通过或失败符合所选业务预期，四证 |

<a id="data"></a>
## DATA　请求、提取、数据集及列绑定

[详细约束](adoption.md#data) · [逐模式证据](evidence.md#data)

| 编号 | 来源 | 模式 | 入口 | 能力边界 | 验收条件 |
| --- | --- | --- | --- | --- | --- |
| DATA-1 | [R5](review.md#r5) · [D3](samples/README.md#d3) | 本地、在线 | 请求差异逐项选择 | 当前值、建议值和最终请求 | 只改 orderId 与移除 reason 时 notify 保持原值，四证 |
| DATA-2 | [R5](review.md#r5) · [D3](samples/README.md#d3) | 本地、在线 | 编辑请求字段 | 继承、删除、缺失、禁用、空串及空值 | 类型正确，依赖变动可核对，不改接口默认或调试草稿，四证 |
| DATA-3 | [R5](review.md#r5) · [D3](samples/README.md#d3) | 本地、本机、代理 | 执行路径覆盖 | 同名路径占位与变量 | 真实路径、编码和定义一致，四证 |
| DATA-4 | [R5](review.md#r5) · [D3](samples/README.md#d3) | 本地、本机、代理 | 执行查询覆盖 | 同名及禁用项 | 保留未选择的字段，四证 |
| DATA-5 | [R5](review.md#r5) · [D3](samples/README.md#d3) | 本地、本机、代理 | 执行头部覆盖 | 大小写、引用与敏感项 | 目标唯一、无凭据外送，四证 |
| DATA-6 | [R5](review.md#r5) · [D3](samples/README.md#d3) | 本地、本机、代理 | 执行嵌套 JSON 覆盖 | 布尔、数字、字符串和删除 | 无隐式字符串化、重名或覆盖无关字段，四证 |
| DATA-7 | [R5](review.md#r5) · [D3](samples/README.md#d3) | 本地、本机、代理 | 执行表单覆盖 | URL 编码 | 仅选中且可用文本按预期编码，四证 |
| DATA-8 | [R5](review.md#r5) · [D3](samples/README.md#d3) | 本地、本机、代理 | 执行多部分覆盖 | 文本和文件并存 | 只改合法文本，文件不被模型替换或外发，四证 |
| DATA-9 | [R5](review.md#r5) · [D4](samples/README.md#d4) | 本地、在线 | 提取建议预览 | 允许查看的响应 | 路径、示例、变量、必需性、下游用途和失败行为清楚，四证 |
| DATA-10 | [R5](review.md#r5) · [D4](samples/README.md#d4) | 本地、在线 | 修改提取映射 | 同名、非法名、敏感及无法命中 | 可改名或解除，不静默覆盖，不修改环境，四证 |
| DATA-11 | [R5](review.md#r5) · [D4](samples/README.md#d4) | 本地、本机、代理 | 提取并传至下游 | 同次执行 | orderId 一致，缺失、类型错误和可选处理按定义，四证 |
| DATA-12 | [R5](review.md#r5) · [D5](samples/README.md#d5) | 本地、在线 | 选择数据集行 | 正例、异常、边界及故意违规 | 选三行只保留三行，示例未核实清楚，四证 |
| DATA-13 | [R5](review.md#r5) · [D5](samples/README.md#d5) | 本地、在线 | 选择保留列和编辑 | 字段类型、空值、枚举、范围、重名和上限 | 行列数、体积与有效性重算，可定位修改，四证 |
| DATA-14 | [R5](review.md#r5) · [D5](samples/README.md#d5) | 本地、在线 | 采用新数据集 | 已有同名项 | 只建新草稿，不隐式绑定或覆盖，四证 |
| DATA-15 | [R5](review.md#r5) · [D6](samples/README.md#d6) | 本地、在线 | 绑定已有数据集 | 稳定身份与版本 | 类型、目标、理由、未用列和歧义可见，四证 |
| DATA-16 | [R5](review.md#r5) · [D6](samples/README.md#d6) | 本地、在线 | 绑定新建数据集 | 仅用户选定的数据集 | 显式确认，未保存依赖可处理，返回原用例，四证 |
| DATA-17 | [R5](review.md#r5) · [D6](samples/README.md#d6) | 本地、在线 | 修改映射及逐行代入 | 指定目标、选择行或保留原值 | 显示不同代入值，允许纠正、取消和解绑，四证 |
| DATA-18 | [R5](review.md#r5) · [D6](samples/README.md#d6) | 本地、本机、代理 | 逐行执行绑定 | 两行不同值及显式一列多目标 | 匹配每行收件和行号，普通数据驱动不受影响，四证 |
| DATA-19 | [R5](review.md#r5) · [D6](samples/README.md#d6) | 本地、本机、代理 | 绑定失效后执行 | 删列、空行、占位消失、停用、遮蔽、改名或换类型 | 按用例校验，失效先拒绝，不静默重复原请求，四证 |

<a id="flow"></a>
## FLOW　工作流编排与实际运行

[详细约束](adoption.md#workflow) · [逐模式证据](evidence.md#flow)

| 编号 | 来源 | 模式 | 入口 | 能力边界 | 验收条件 |
| --- | --- | --- | --- | --- | --- |
| FLOW-1 | [R5](review.md#r5) · [E1](samples/README.md#e1) | 本地、在线 | 手动组合 | 不请求模型 | 仍可独立编辑、撤销、保存和运行 |
| FLOW-2 | [R5](review.md#r5) · [E1](samples/README.md#e1) | 本地、在线 | 选择工作流编排目标 | 本项目已保存 2 至 16 项 | 同名消歧、环境定义一致、归属可证，不增删或重复 |
| FLOW-3 | [R5](review.md#r5) · [E1](samples/README.md#e1) | 本地、在线 | 工作流发送预览 | 公开依赖与脱敏摘要 | 临时编号、方法、变量名和要求可核对，敏感值及原始请求不发送，四证 |
| FLOW-4 | [R5](review.md#r5) · [E1](samples/README.md#e1) | 本地、在线 | 追加工作流 | 空画布或唯一非条件末端 | 原节点和边保留，多末端有修复路径 |
| FLOW-5 | [R5](review.md#r5) · [E1](samples/README.md#e1) | 本地、在线 | 原图与建议图切换 | 新增与保留明确 | 节点详情显示理由、方法和变量走向，返回保持选择 |
| FLOW-6 | [R5](review.md#r5) · [E1](samples/README.md#e1) | 本地、在线 | 复用已有上游 | 已有创建订单节点 | 验证有效输出覆盖所有到达路径，只追加查询、条件、物流和所选清理，禁止重复创建，四证 |
| FLOW-7 | [R5](review.md#r5) · [E1](samples/README.md#e1) | 本地、在线 | 编排变量传递 | 直接引用或改名赋值 | 来源是最后有效写入，合法单一输入与非敏感提取匹配 |
| FLOW-8 | [R5](review.md#r5) · [E1](samples/README.md#e1) | 本地、在线 | 编排条件 | 始终、存在、相等 | 可选变量受保护，未命中跳过，后续可重新汇合 |
| FLOW-9 | [R5](review.md#r5) · [E2](samples/README.md#e2) | 本地、在线 | 修正缺失依赖 | 缺少 orderId 或输出已改名 | 定位步骤，可选合法来源并重验，不自动取同名环境变量 |
| FLOW-10 | [R5](review.md#r5) · [E2](samples/README.md#e2) | 本地、在线 | 拒绝不支持的依赖 | 多义、多变量、敏感、正文或来源缺证 | 阻止采用，允许修订要求、手动处理或取消，四证 |
| FLOW-11 | [R5](review.md#r5) · [X08](samples/README.md#x08) | 本地、在线 | 清理步骤确认 | 删除或有副作用的末尾步骤 | 列目标与条件，可拒绝或修改，说明非兜底，不擅自执行 |
| FLOW-12 | [R5](review.md#r5) · [E1](samples/README.md#e1) | 本地、在线 | 应用到工作流草稿 | 完整图、确认前后改变原流程 | 校验后聚焦新增部分，手改不被撤销覆盖，发布和运行独立 |
| FLOW-13 | [R5](review.md#r5) · [E1](samples/README.md#e1) | 本地、本机、代理 | 工作流正常路径 | 有物流号 | 核对 orderId 与 trackingNo、查询和清理各自收件及轨迹，四证 |
| FLOW-14 | [R5](review.md#r5) · [E1](samples/README.md#e1) | 本地、本机、代理 | 工作流条件未命中 | 无物流号 | 物流零请求且正常汇合，清理只在选中时执行，四证 |
| FLOW-15 | [R5](review.md#r5) · [E2](samples/README.md#e2) | 本地、本机、代理 | 工作流提取失败 | 必需字段缺失 | 首个提取错误可见，后续零发件，四证 |
| FLOW-16 | [R5](review.md#r5) · [X08](samples/README.md#x08) | 本地、本机、代理 | 工作流中止与重试 | 在途取消或重试成功 | 清理不擅自补跑，区分重试与最终结果，四证 |

<a id="load"></a>
## LOAD　压测编排范围与负载计算

[详细约束](plans.md#source) · [逐模式证据](evidence.md#load)

| 编号 | 来源 | 模式 | 入口 | 能力边界 | 验收条件 |
| --- | --- | --- | --- | --- | --- |
| LOAD-1 | [R7](review.md#r7) · [F2](samples/README.md#f2) | 本地、在线 | 手动比例工具 | 共享权重 | 保留本地规则入口，独立于模型配置和付费 |
| LOAD-2 | [R7](review.md#r7) · [F1](samples/README.md#f1) | 本地、在线 | 原计划编辑器 | 单目标、固定并发、固定到达和阶段负载 | 可手动配置和退出，转换到其他模式不静默丢字段 |
| LOAD-3 | [R7](review.md#r7) · [F1](samples/README.md#f1) | 本地、在线 | AI 选择目标 | 2 至 16 个唯一目标 | 一个时可补选，超过上限能改，保留主目标和已有目标 |
| LOAD-4 | [R7](review.md#r7) · [F1](samples/README.md#f1) | 本地、在线 | 选择用例目标 | 项目内已保存 HTTP 用例 | 同名、不同环境定义、跨项目、非支持协议和失效版本拒绝错配，四证 |
| LOAD-5 | [R7](review.md#r7) · [F5](samples/README.md#f5) | 本地、在线 | 选择工作流目标 | 合格非草稿工作流及原输入 | 身份唯一，保留参数与场景名，输入值不送模型 |
| LOAD-6 | [R7](review.md#r7) · [F1](samples/README.md#f1) | 本地、在线 | 编排范围与发送预览 | 明确要求、临时编号、脱敏摘要和限制 | 内容可核对，只有授权范围，模型不能自行换目标或位置 |
| LOAD-7 | [R7](review.md#r7) · [F1](samples/README.md#f1) | 本地、在线 | 默认编排限制 | 受计划及执行位置约束 | 默认至多 5 请求每秒、60 秒、100 次迭代，VU 取更严值 |
| LOAD-8 | [R7](review.md#r7) · [F1](samples/README.md#f1) | 本地、在线 | 修改本次允许限制 | 速率、VU、时长和迭代上限 | 显示单位与限制来源，变更要求重核，不能超原计划和位置硬限制 |
| LOAD-9 | [R7](review.md#r7) · [F1](samples/README.md#f1) | 本地、在线 | 按 Key 计划 | 发布、借用和消耗 | 保留互斥与顺序，明确 AI 边界，可继续手动处理 |
| LOAD-10 | [R7](review.md#r7) · [F1](samples/README.md#f1) | 本地、在线 | 分区计划 | 已有分区配置 | 提前识别，禁止自动清除配置或降级 |
| LOAD-11 | [R7](review.md#r7) · [F1](samples/README.md#f1) | 本地、在线 | 计划数据策略 | 原有数据来源与耗尽策略 | 不能为生成移除已有策略，手动入口保留 |
| LOAD-12 | [R7](review.md#r7) · [F1](samples/README.md#f1) | 本地、在线 | 生命周期输出映射 | 全局或每 VU 准备 | 明确不适用原因，手动维护与清理路径不变 |
| LOAD-13 | [R7](review.md#r7) · [F1](samples/README.md#f1) | 本地、在线 | 负载模式切换 | 独立和共享 | 先说明变化，返回可恢复，重算不混用模式参数 |
| LOAD-14 | [R7](review.md#r7) · [F1](samples/README.md#f1) | 本地、在线 | 编排结果编译 | 模型返回非法目标或不确定 | 拒绝遗漏、越权、重复、顺序错位与不确定结果，允许修订 |
| LOAD-15 | [R7](review.md#r7) · [F1](samples/README.md#f1) | 本地、在线 | 独立场景表和曲线 | 每目标独立调度，权重 1 | 单路起点、延迟、峰值、并发、迭代和总曲线一致 |
| LOAD-16 | [R7](review.md#r7) · [X09](samples/README.md#x09) | 本地、在线 | 单场景阶段编辑 | 起始非零、延迟、VU、迭代上限 | 非零起始速率可改，保存或回列表保持场景与错误位置 |
| LOAD-17 | [R7](review.md#r7) · [F2](samples/README.md#f2) | 本地、在线 | 共享权重表 | 共享一份调度，延迟为零 | 权重 1 至 100 整数，3 比 1 显示 75% 和 25%，不保证精确命中 |
| LOAD-18 | [R7](review.md#r7) · [F2](samples/README.md#f2) | 本地、在线 | 编辑共享负载 | 共享起点、并发与上限 | 60 峰值样例合计 14400 次，不重复累计总负载 |
| LOAD-19 | [R7](review.md#r7) · [X09](samples/README.md#x09) | 本地、在线 | 编辑阶段 | 每路 1 至 8 段线性调度 | 时长、速率、趋势可改，图表与差异同步，禁止空段、负值或不足一次迭代 |
| LOAD-20 | [R7](review.md#r7) · [F1](samples/README.md#f1) | 本地、在线 | 时轴与合计曲线 | 错峰与延迟 | 各时刻求和，区分保守峰值与实际曲线峰值，单位为迭代每秒 |
| LOAD-21 | [R7](review.md#r7) · [F1](samples/README.md#f1) | 本地、在线 | 计算迭代量 | 逐路积分、四舍五入和封顶 | 9600 加 4200 为 13800，合计上限 18000，不混同预计量 |
| LOAD-22 | [R7](review.md#r7) · [F1](samples/README.md#f1) | 本地、在线 | 预估单请求场景 | 全部目标每次仅一请求 | 标明测量口径和重试假设，不宣称实测 |
| LOAD-23 | [R7](review.md#r7) · [F5](samples/README.md#f5) | 本地、在线 | 预估多请求场景 | 工作流分支、循环、重试、数据驱动 | 显示迭代量和不确定性，不将其当作固定请求数或各节点独立速率 |
| LOAD-24 | [R7](review.md#r7) · [F3](samples/README.md#f3) | 本地、在线 | 速率超限 | 各路峰值含起点保守求和 | 40 加 55 超过 80 被阻止，指出位置，修正重算才放行 |
| LOAD-25 | [R7](review.md#r7) · [F3](samples/README.md#f3) | 本地、在线 | 总并发超限 | 共享或独立 | 独立合计、共享只计一次，不自动提升允许 VU |
| LOAD-26 | [R7](review.md#r7) · [F3](samples/README.md#f3) | 本地、在线 | 总迭代上限超限 | 预计量未必超限 | 核对配置上限之和，禁止用较小预计量绕过 |
| LOAD-27 | [R7](review.md#r7) · [F3](samples/README.md#f3) | 本地、在线 | 时长超限 | 含每路启动延迟 | 按最长一路计算，300 秒对 360 秒可过，超限阻止 |
| LOAD-28 | [R7](review.md#r7) · [F4](samples/README.md#f4) | 本地、在线 | 核对压测变更 | 原计划与实际编译稿并列 | 模式、目标、阶段、上限、保留字段齐全，继续编辑回原行 |
| LOAD-29 | [R7](review.md#r7) · [F4](samples/README.md#f4) | 本地、在线 | 压测二次校验 | 来源、草稿、权限、策略和位置变化 | 重新编译和验证，过期结果不可直接采用 |
| LOAD-30 | [R7](review.md#r7) · [F4](samples/README.md#f4) | 本地、在线 | 更新压测草稿 | 目标和非编排配置保留 | 只更新一次，零保存、零授权、零任务、零业务收件，四证 |
| LOAD-31 | [R7](review.md#r7) · [F4](samples/README.md#f4) | 本地、在线 | 撤销压测编排 | 编辑前后指纹 | 原样恢复，已手改不被覆盖，不产生运行历史，四证 |
| LOAD-32 | [R7](review.md#r7) · [F4](samples/README.md#f4) | 本地、在线 | 保存后重开 | 场景和所有非编排配置 | 持久定义保持环境、工作流输入、阈值、停止及生命周期，四证 |
| LOAD-33 | [R7](review.md#r7) · [F4](samples/README.md#f4) | 本地、本机、代理 | 显式启动压测 | 编辑后或切换环境、目标与位置 | 重新核对授权，返回历史不复活旧确认，四证 |
| LOAD-34 | [R7](review.md#r7) · [F1](samples/README.md#f1) | 本地、本机、代理 | 独立负载小流量实跑 | 两路各最多 4 次 | 核对 4 加 4 收件、报告和保存计划，四证 |
| LOAD-35 | [R7](review.md#r7) · [F2](samples/README.md#f2) | 本地、本机、代理 | 共享负载小流量实跑 | 显式允许的隔离终点 | 对照实际份额、总请求保护、历史和定义，四证 |
| LOAD-36 | [R7](review.md#r7) · [F5](samples/README.md#f5) | 本地、本机、代理 | 含工作流的实跑 | 分支命中与跳过 | 迭代、实际请求及节点统计可对照，四证 |
| LOAD-37 | [R7](review.md#r7) · [F3](samples/README.md#f3) | 本地、本机、代理 | 停止压测 | 刚提交、运行中和在途 | 停止后核对无继续派发，历史区分停止和不确定，四证 |

<a id="from"></a>
## FROM　从每类来源打开分析

[详细约束](reports.md#entry) · [逐模式证据](evidence.md#from)

| 编号 | 来源 | 模式 | 入口 | 能力边界 | 验收条件 |
| --- | --- | --- | --- | --- | --- |
| FROM-1 | [R6](review.md#r6) · [G3](samples/README.md#g3) | 本地 | 本地调试历史分析 | 选中已归属记录 | 核对历史与显示摘要，切行不串证据，四证 |
| FROM-2 | [R6](review.md#r6) · [G3](samples/README.md#g3) | 本机、代理 | 在线项目调试历史分析 | 项目记录或对应会话 | 区分本机与归档代理任务，进行中或无权限不误取，四证 |
| FROM-3 | [R6](review.md#r6) · [G3](samples/README.md#g3) | 本地 | 本地任务记录单用例分析 | 依据 historyId 到调试记录 | 有历史才跳转，无记录不可假定位，能回任务，四证 |
| FROM-4 | [R6](review.md#r6) · [G4](samples/README.md#g4) | 本地 | 模块用例当前运行分析 | 当前项目与结果摘要 | 逐行定位，不替换为最近归档，四证 |
| FROM-5 | [R6](review.md#r6) · [G4](samples/README.md#g4) | 本地 | 本地任务记录模块分析 | 归档文件和摘要匹配 | 打开历史结果而非当前同名模块，四证 |
| FROM-6 | [R6](review.md#r6) · [G4](samples/README.md#g4) | 本地 | 本地测试套件当前结果分析 | 套件条目与数据行 | 嵌入的外部任务走所属入口，不重叠，四证 |
| FROM-7 | [R6](review.md#r6) · [G4](samples/README.md#g4) | 本地 | 本地任务记录套件分析 | 所选套件归档 | 定位同一失败行并恢复列表，四证 |
| FROM-8 | [R6](review.md#r6) · [G5](samples/README.md#g5) | 本地、本机、代理 | 工作流结果抽屉分析 | 具体工作流和运行 | 区分子调用、访问及尝试，回原节点，四证 |
| FROM-9 | [R6](review.md#r6) · [G5](samples/README.md#g5) | 本地 | 本地任务记录工作流分析 | 选中归档和调用 | 旧定义和当前定义区分，回原历史，四证 |
| FROM-10 | [R6](review.md#r6) · [G1](samples/README.md#g1) | 本地 | 本地快速压测分析 | 单独压测结果 | 选中报告可回，零重跑，四证 |
| FROM-11 | [R6](review.md#r6) · [G1](samples/README.md#g1) | 本地 | 本地计划当前压测分析 | 当前计划的报告 | 核对当前运行和实测来源，四证 |
| FROM-12 | [R6](review.md#r6) · [G1](samples/README.md#g1) | 本地 | 本地任务记录压测分析 | 选中历史报告 | 同名不同次不串，返回原选中位置，四证 |
| FROM-13 | [R6](review.md#r6) · [G2](samples/README.md#g2) | 本地 | 本地计划基线比较分析 | 两份可信报告 | 切换基线后重新核对，定位两侧证据，四证 |
| FROM-14 | [R6](review.md#r6) · [G2](samples/README.md#g2) | 本地 | 本地任务记录基线比较分析 | 选取历史两份报告 | 无可比样本不生成对比，单份仍可读，四证 |
| FROM-15 | [R6](review.md#r6) · [G3](samples/README.md#g3) | 本机、代理 | 在线任务记录调试分析 | 任务、位置、账号及归档 | 只读本次调试证据，不跳同名新请求，四证 |
| FROM-16 | [R6](review.md#r6) · [G4](samples/README.md#g4) | 本机、代理 | 在线任务记录用例分析 | 用例执行结果 | 可回数据行，旧结果不可误选，四证 |
| FROM-17 | [R6](review.md#r6) · [G4](samples/README.md#g4) | 本机、代理 | 在线任务记录套件分析 | 套件执行结果 | 逐条目核对预期、实际和证据，四证 |
| FROM-18 | [R6](review.md#r6) · [G5](samples/README.md#g5) | 本机、代理 | 在线任务记录工作流分析 | 已取得该次报告 | 无报告给原始错误而非生成结论，四证 |
| FROM-19 | [R6](review.md#r6) · [G1](samples/README.md#g1) | 本机、代理 | 在线任务记录压测分析 | 本机或代理真实报告 | 启动失败无报告时只看原错，不构造统计，四证 |
| FROM-20 | [R6](review.md#r6) · [G2](samples/README.md#g2) | 本机、代理 | 在线任务记录基线比较分析 | 两侧任务、位置、执行条件与权限 | 不具备可比性时拒绝比较，允许单份查看，四证 |

<a id="fact"></a>
## FACT　报告阅读、引用、回程和导出

[详细约束](reports.md#facts) · [逐模式证据](evidence.md#fact)

| 编号 | 来源 | 模式 | 入口 | 能力边界 | 验收条件 |
| --- | --- | --- | --- | --- | --- |
| FACT-1 | [R6](review.md#r6) · [G1](samples/README.md#g1) | 本地、本机、代理 | 分析绑定 | 当前报告身份、修订、显示摘要与权限 | 错版、切位置、失权中止，旧预览不可用，四证 |
| FACT-2 | [R6](review.md#r6) · [X10](samples/README.md#x10) | 本地、本机、代理 | 选择分析证据 | 正文默认关闭，逐项选择 | 可看实际输入、脱敏、分页和未纳入项，四证 |
| FACT-3 | [R6](review.md#r6) · [G1](samples/README.md#g1) | 本地、本机、代理 | 阅读分析结论 | 原判定、实际数字与模型解释 | 区分事实、可能原因、检查和限制，全部通过、无数据或不完整亦准确 |
| FACT-4 | [R6](review.md#r6) · [X10](samples/README.md#x10) | 本地、本机、代理 | 校验模型引用 | 当前允许且已送出的证据集合 | 拒绝虚构、越权、未启用或已裁掉引用 |
| FACT-5 | [R6](review.md#r6) · [X10](samples/README.md#x10) | 本地、本机、代理 | 引用内容交叉核对 | 真实 ID 配错误结论 | 对调对象、单位、方向或数值不作已证实事实 |
| FACT-6 | [R6](review.md#r6) · [G1](samples/README.md#g1) | 本地、本机、代理 | 点击摘要关联行 | 场景、指标、节点或用例 | 定位本次原记录并突出目标，不借用新执行，四证 |
| FACT-7 | [R6](review.md#r6) · [X10](samples/README.md#x10) | 本地、本机、代理 | 从结论引用定位 | 原报告支持的事实 | 定位正确对象及索引，不可定位时可解释、有退路 |
| FACT-8 | [R6](review.md#r6) · [X10](samples/README.md#x10) | 本地、本机、代理 | 从证据列表定位 | 长列表、多次尝试、多侧基线 | 定位所选单条而非第一条，已关闭不乱跳 |
| FACT-9 | [R6](review.md#r6) · [G1](samples/README.md#g1) | 本地、本机、代理 | 查看原报告 | 仅查看当前快照 | 保留下层状态，原记录丢失或无权不改跳同名 |
| FACT-10 | [R6](review.md#r6) · [X11](samples/README.md#x11) | 本地、本机、代理 | 临时返回分析 | 原报告证据查看期间 | 单一入口，回到原页签、证据、焦点和滚动，离开后消失，无重发，四证 |
| FACT-11 | [R6](review.md#r6) · [X12](samples/README.md#x12) | 本地、本机、代理 | 分析限制 | 涵盖未采集、排除、裁剪、旧版和证据不足 | 说明影响，未知与零值区分，重要限制摘要可见 |
| FACT-12 | [R6](review.md#r6) · [G1](samples/README.md#g1) | 本地、本机、代理 | 导出分析副本 | 含可核对内容、口径和限制 | 核对实际文件脱敏，取消和失败可恢复，不改原件，四证 |
| FACT-13 | [R6](review.md#r6) · [G1](samples/README.md#g1) | 本地、本机、代理 | 重新分析 | 改要求或发送选择 | 新确认前不重发，不触发重跑或写判定，四证 |
| FACT-14 | [R6](review.md#r6) · [G1](samples/README.md#g1) | 本地、本机、代理 | 关闭分析 | 由报告原位置发起 | 回原任务和展开项，无采用、发流、历史新增，四证 |
| FACT-15 | [R6](review.md#r6) · [G3](samples/README.md#g3) | 本地、本机、代理 | 调试分析详情 | 交换、阶段、传输、状态和断言 | 409 服务响应与网络失败分开，连接成功不标失败，证据缺失不填零，四证 |
| FACT-16 | [R6](review.md#r6) · [G4](samples/README.md#g4) | 本地、本机、代理 | 单接口用例行分析 | 多行、预期负例和跳过 | 不将多数据行计作多个逻辑用例，四证 |
| FACT-17 | [R6](review.md#r6) · [G4](samples/README.md#g4) | 本地、本机、代理 | 套件分析详情 | 24 项中两条失败 | 核对行号、预期 200、实际 409 和不同错误码，不能自动改断言，四证 |
| FACT-18 | [R6](review.md#r6) · [G5](samples/README.md#g5) | 本地、本机、代理 | 工作流分析详情 | 超时重试、201 后提取失败 | 定位真正阻断点与未清理后果，避免建议盲目重放，四证 |
| FACT-19 | [R6](review.md#r6) · [G5](samples/README.md#g5) | 本地、本机、代理 | 恢复与尝试归因 | 成功事件在选片之外 | 先判恢复再裁剪，不把已恢复尝试报为最终失败 |
| FACT-20 | [R6](review.md#r6) · [G5](samples/README.md#g5) | 本地、本机、代理 | 失败提取证据 | 首个失败提取及截断轨迹 | 保留序号和安全错误，敏感名值不可见，四证 |
| FACT-21 | [R6](review.md#r6) · [G5](samples/README.md#g5) | 本地、本机、代理 | 复杂调用定位 | 循环、并行、重复节点和子调用 | 按调用与访问定位，区分逻辑单位、真实行和交换 |

<a id="stat"></a>
## STAT　压测实际分布与可比基线

[详细约束](reports.md#stress) · [逐模式证据](evidence.md#stat)

| 编号 | 来源 | 模式 | 入口 | 能力边界 | 验收条件 |
| --- | --- | --- | --- | --- | --- |
| STAT-1 | [R6](review.md#r6) · [G1](samples/README.md#g1) | 本地、本机、代理 | 压测判定及完整度 | 通过、失败、不完整、中止、无数据 | 阈值与触发值、原因、采样和缺失分别可读 |
| STAT-2 | [R6](review.md#r6) · [G1](samples/README.md#g1) | 本地、本机、代理 | 压测总体和负载 | 各类执行量与有效分母 | 区分迭代、行、请求、HTTP 交换、吞吐、丢弃和并发 |
| STAT-3 | [R6](review.md#r6) · [G1](samples/README.md#g1) | 本地、本机、代理 | 压测时延和统计 | 请求、脚本和迭代 | 保留分位数、口径、不可用原因与单位，四证 |
| STAT-4 | [R6](review.md#r6) · [X10](samples/README.md#x10) | 本地、本机、代理 | 阶段和时间桶 | 预热、测量、时窗及对齐误差 | 只对有据时段归因，78 次不扩大为全部 84 次 |
| STAT-5 | [R6](review.md#r6) · [X10](samples/README.md#x10) | 本地、本机、代理 | 节点和生命周期 | 准备、节点、清理、停止和失败样本 | 保留各层证据，抽样不能外推全部 |
| STAT-6 | [R6](review.md#r6) · [G1](samples/README.md#g1) | 本地、本机、代理 | 实际场景投影 | 有明确分母的观测、启动、并发与时窗 | 固定总量仅对调场景分布，预览、收件、引用及定位随真实观测变化，四证 |
| STAT-7 | [R6](review.md#r6) · [G1](samples/README.md#g1) | 本地、本机、代理 | 实际接口聚合 | 同名、同路不同方法和多对多关系 | 固定总量仅换接口分布，预览、收件、引用及定位可区分，四证 |
| STAT-8 | [R6](review.md#r6) · [X11](samples/README.md#x11) | 本地、本机、代理 | 状态及错误分布 | 实际测量与错误类别 | 仅改分布可发现，72 次超时与 12 次 503 可追溯，四证 |
| STAT-9 | [R6](review.md#r6) · [X11](samples/README.md#x11) | 本地、本机、代理 | 阈值与实测对照 | 仅改变规则 | 显示口径匹配的 860 ms 对 500 ms，不能伪造关联 |
| STAT-10 | [R6](review.md#r6) · [G1](samples/README.md#g1) | 本地、本机、代理 | 分组与总量计算 | 独立请求和迭代计数 | 84 除 4200 为 2.00%，总体约 0.61%，不能以计划权重或迭代数替代，四证 |
| STAT-11 | [R6](review.md#r6) · [X10](samples/README.md#x10) | 本地、本机、代理 | 证据重排与预算裁剪 | 保持数值换顺序，再排除对应分组 | 不发生错引、强制推断或遗漏限制，四证 |
| STAT-12 | [R6](review.md#r6) · [X12](samples/README.md#x12) | 本地、本机、代理 | 旧版与部分 V2 报告 | 缺少实际聚合 | 保留可用数字，指出限制，无场景或接口推断 |
| STAT-13 | [R6](review.md#r6) · [G2](samples/README.md#g2) | 本地、本机、代理 | 比较资格重算 | 基线和本次归属、条件、执行位置和统计范围 | 同时通过执行侧与 Core 判定，任一失败不得生成可比结论 |
| STAT-14 | [R6](review.md#r6) · [G2](samples/README.md#g2) | 本地、本机、代理 | 两侧分项比较 | 两份可对齐场景或接口 | 程序核对绝对变化 440 ms、相对约 104.8% 和 1.50 个百分点，分母为零不算比例 |
| STAT-15 | [R6](review.md#r6) · [G2](samples/README.md#g2) | 本地、本机、代理 | 对比证据定位与返回 | 基线与当前双向 | 指向正确一侧，口径不明不推断原因，回到同一比较，四证 |

<a id="keep"></a>
## KEEP　随样板核对的既有保护

[详细约束](acceptance.md) · [逐模式证据](evidence.md#keep)

| 编号 | 来源 | 模式 | 入口 | 能力边界 | 验收条件 |
| --- | --- | --- | --- | --- | --- |
| KEEP-1 | [R5](review.md#r5) · [A4](samples/README.md#a4) | 工具 | 单独移除设备凭据 | 供应商记录和服务端密钥 | 只解除本机可用性，不能声称已向供应商吊销，取消原样保留 |
| KEEP-2 | [R5](review.md#r5) · [B1](samples/README.md#b1) | 工具 | 应用保护设置 | 并发、排队、超时及单位 | 保存取消明确，切换模型保留草稿，执行遵守保护 |
| KEEP-3 | [R5](review.md#r5) · [B2](samples/README.md#b2) | 在线 | 在线项目策略 | 组织许可、额度、可外发范围 | 可定位限制来源，无权用户不能编辑或通过切模型绕过 |
| KEEP-4 | [R5](review.md#r5) · [X03](samples/README.md#x03) | 在线 | 脚本采用权限 | 无编辑权或权限读取失败 | 仍可处理合规内容，不写入未经许可的脚本，四证 |
| KEEP-5 | [R5](review.md#r5) · [D1](samples/README.md#d1) | 本地、在线 | 契约补充候选中的鉴权变化 | 涉及鉴权的差异 | 确认前单独选择，不向模型发送凭据，原鉴权未选不改，四证 |
| KEEP-6 | [R5](review.md#r5) · [D6](samples/README.md#d6) | 本地、在线 | 绑定后的请求编辑 | 已有列映射 | 字段明确标来源且不能静默覆盖，四证 |
| KEEP-7 | [R5](review.md#r5) · [D6](samples/README.md#d6) | 本地、在线 | 解除已有绑定 | 恢复接口默认请求并影响原覆盖 | 确认前列明影响，取消不损失覆盖，确认后清除悬空模板，四证 |
| KEEP-8 | [R5](review.md#r5) · [D5](samples/README.md#d5) | 本地、在线 | 故意违规数据用于正常绑定 | 负例数据已单独保存 | 提示具体行列和修正方法，取消不改用例，四证 |
| KEEP-9 | [R5](review.md#r5) · [D1](samples/README.md#d1) | 本地、在线 | 候选前后操作 | 脚本和非脚本操作 | 可辨实际执行顺序、可知写入与未采集范围，四证 |
| KEEP-10 | [R5](review.md#r5) · [C4](samples/README.md#c4) | 本地、在线 | 查看采用后的变更 | 本批草稿和发起对象 | 可查明细再回到编辑器，数量按实际对象与未保存项分别计算，四证 |
| KEEP-11 | [R5](review.md#r5) · [F4](samples/README.md#f4) | 本地、在线 | 编排生成详情 | 共享和独立两种负载 | 目标、允许值、模型假设和依据保持可读，关闭回原阶段 |
| KEEP-12 | [R5](review.md#r5) · [G1](samples/README.md#g1) | 本地、本机、代理 | 分析生成详情 | 已发送范围、模型和执行来源 | 返回恢复所选证据，执行位置不等于模型调用位置，四证 |

<a id="vis"></a>
## VIS　定版图标与界面一致性

[详细约束](navigation.md#icons) · [逐模式证据](evidence.md#vis)

| 编号 | 来源 | 模式 | 入口 | 能力边界 | 验收条件 |
| --- | --- | --- | --- | --- | --- |
| VIS-1 | [R8](review.md#r8) · [C9](samples/README.md#c9) | 本地、在线 | 接口栏图标 | 正式组件 | 保留 ApiOutlined 和 20 px 光学校正，禁止照抄样板插头 |
| VIS-2 | [R8](review.md#r8) · [G1](samples/README.md#g1) | 本地、在线 | 运行栏图标 | V7 圆形播放 | 保持定版图形和选中反馈 |
| VIS-3 | [R8](review.md#r8) · [E1](samples/README.md#e1) | 本地、在线 | 工作流栏图标 | V7 水平分支 | 保持横向分支，不套用样板纵向组织树 |
| VIS-4 | [R8](review.md#r8) · [D1](samples/README.md#d1) | 本地、在线 | 测试栏图标 | V7 锥形瓶 | 不随 AI 功能变成其他图标 |
| VIS-5 | [R8](review.md#r8) · [C1](samples/README.md#c1) | 本地、在线 | 环境栏图标 | V7 三层叠放 | 侧栏不换为地球 |
| VIS-6 | [R8](review.md#r8) · [F1](samples/README.md#f1) | 本地、在线 | 项目工具图标 | V7 工具箱 | 位置、形状和打开操作不改 |
| VIS-7 | [R8](review.md#r8) · [C9](samples/README.md#c9) | 本地、在线 | 工作台全窗 | 品牌、窄栏、标题栏、底栏与导航 | 48 px 窄栏，命中区、焦点、提示与原行为一致，完整窗口对照 |
| VIS-8 | [R8](review.md#r8) · [D1](samples/README.md#d1) | 本地、在线 | AI 实际入口 | 常用与更多菜单 | 动词简短、语义一致，图标有可访问名称，说明与风险就近出现 |
| VIS-9 | [R8](review.md#r8) · [D1](samples/README.md#d1) | 本地、在线 | 审阅的窄窗和常规布局 | 长名称、长表格、高缩放、键盘和语言切换 | 不遮挡决策字段及操作，无双重滚动陷阱，避免技术对象直接展示 |
| VIS-10 | [R8](review.md#r8) · [G3](samples/README.md#g3) | 本地、在线 | 状态与单位 | 成功、告警、冲突、禁用及失败 | 不要把已连接标红，含文字反馈，单位和键盘焦点可核对 |

<a id="qa"></a>
## QA　验收证据与可信度

[详细约束](acceptance.md) · [逐模式证据](evidence.md#qa)

| 编号 | 来源 | 模式 | 入口 | 能力边界 | 验收条件 |
| --- | --- | --- | --- | --- | --- |
| QA-1 | [R8](review.md#r8) · [A1](samples/README.md#a1) | 工具 | 全新配置与旧档迁移 | 隔离新旧数据、服务替身 | 留存设置、调用目标、取消、失败、实际保存和重开对照 |
| QA-2 | [R8](review.md#r8) · [C1](samples/README.md#c1) | 本地、本机、代理 | 业务追踪验证 | 按入口留存相同场景 | 分别对照模型收件、业务四证和零增量，调用总数有据 |
| QA-3 | [R8](review.md#r8) · [C2](samples/README.md#c2) | 本地、在线 | 外发阻断验证 | 脱敏、撤权、取消、过期、预算 | 无确认或已失效不外发，迟到不写入，已发出的请求据实记录 |
| QA-4 | [R8](review.md#r8) · [G1](samples/README.md#g1) | 本地、本机、代理 | 生成质量复核 | 各受影响生成及分析入口分别验证 | 真实与替身分列，授权范围内按入口留首轮和修正结果，无条件时标明缺证 |
| QA-5 | [R8](review.md#r8) · [X11](samples/README.md#x11) | 本地、在线 | 实机对图及独立审核 | 各页和关键状态 | 按适用组核对整窗、往返、错误与退出，证据与原图分开 |

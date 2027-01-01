# AI 配置、生成与审阅样板索引

2027-01-01 · 基线 52c1461b · [专题](../README.md) · [定版图标约束](../navigation.md#icons) · [前序 V1 至 V8](../../settings-and-sessions/samples/README.md)

第一轮 A 至 C 共 16 张，第二轮 D 至 G 共 18 张。由两轮确认的七组交互样板逐页渲染，保留原有内容区，去掉外层评审翻页控件。另从同一原型的点击过程留存 X 组 12 张，用于说明操作的中间状态。补图没有新增独立定稿，也不代表产品已实测。每组可点图名看原尺寸，或展开整组预览。

[A 模型清单与供应商](#a) · [B 用途分配](#b) · [C 生成流程与初版结果](#c) · [D 接口用例、断言与数据](#d) · [E 工作流编排](#e) · [F 压测编排](#f) · [G 报告分析](#g) · [X 原型内操作补图](#x)

- **适用顺序**　D1、D2、G 组、F 组分别接替 C3、C5、C6、C7 的结果区。C1、C2、C4、C8、C9 的准备、生成、采用后、失败和入口仍有效。D3 至 D6、E1 与 E2 补充其余类型。
- **保留原图，不照搬错项**　沿用 [V7](../../settings-and-sessions/samples/README.md#v7) 和正式品牌、标题栏、底栏、图标。设置范围、返回行为和临时操作按文字规则。示意中的项目名标签、固定返回按钮、红色「已连接」、缺少的起始速率输入、硬编码的数值和服务能力均不构成验收要求。脚本或清理的勾选不能替代确认。
- **验收看实际能力**　分组数字、标签和证据应来自程序。合成订单和模型名仅用于排版与复核。[压测计算](../plans.md#examples)和[报告口径](../reports.md#stress)另有反例。多次尝试、旧数据、受限状态、窄屏和在线路径按[验收说明](../acceptance.md)补验。

<a id="a"></a>
## A　模型清单与供应商

[对应规则](../settings.md#add)

| 样板 | 核对重点 |
| --- | --- |
| <a id="a1"></a>[A1 批量添加](A1-add.png) | 每行完整配置，空行中性，添加与批量设置作用范围分开 |
| <a id="a2"></a>[A2 发现模型](A2-discover.png) | 同一兼容供应商手动或模板创建均可按能力发现 |
| <a id="a3"></a>[A3 单项高级配置](A3-advanced.png) | 编辑当前行，协议初始继承供应商，修改不波及其他行 |
| <a id="a4"></a>[A4 供应商详情](A4-provider.png) | 供应商下管理模型，连接检查与模型生成测试分开 |

<details>
<summary>展开 A 组 4 张样板</summary>

**A1 批量添加**

![A1 批量添加](A1-add.png)

**A2 发现模型**

![A2 发现模型](A2-discover.png)

**A3 单项高级配置**

![A3 单项高级配置](A3-advanced.png)

**A4 供应商详情**

![A4 供应商详情](A4-provider.png)

</details>

<a id="b"></a>
## B　用途分配

[对应规则](../settings.md#assignment)

| 样板 | 核对重点 |
| --- | --- |
| <a id="b1"></a>[B1 应用默认](B1-map.png) | 应用默认和六类用途分别显示生效来源 |
| <a id="b2"></a>[B2 项目覆盖](B2-workspace.png) | 当前项目的个人覆盖，项目名在内容区展示，不增加平铺标签 |
| <a id="b3"></a>[B3 未选择默认模型](B3-choose.png) | 无默认模型可就地选择，不能强制先绑定 |

<details>
<summary>展开 B 组 3 张样板</summary>

**B1 应用默认**

![B1 应用默认](B1-map.png)

**B2 项目覆盖**

![B2 项目覆盖](B2-workspace.png)

**B3 未选择默认模型**

![B3 未选择默认模型](B3-choose.png)

</details>

<a id="c"></a>
## C　生成流程与初版结果

[对应规则](../navigation.md#stages)

| 样板 | 核对重点 |
| --- | --- |
| <a id="c1"></a>[C1 生成前](C1-prepare.png) | 对象、要求、本次模型、外发选择与确认 |
| <a id="c2"></a>[C2 生成中](C2-loading.png) | 进度、已用时间和停止 |
| <a id="c3"></a>[C3 审阅建议](C3-results.png) | 保留演进过程。用例审阅以后续 D1 为准 |
| <a id="c4"></a>[C4 采用后](C4-applied.png) | 采用到草稿、定位、保存和撤销。跨页用项目历史返回 |
| <a id="c5"></a>[C5 断言冲突](C5-assertion.png) | 保留演进过程。断言审阅以 D2、X07 为准 |
| <a id="c6"></a>[C6 报告分析](C6-analysis.png) | 保留演进过程。按 G1 至 G5 复核各类报告 |
| <a id="c7"></a>[C7 压测编排](C7-plan.png) | 保留演进过程。按 F1 至 F5 复核负载与限制 |
| <a id="c8"></a>[C8 生成失败](C8-failed.png) | 失败原因、重新选择、重试与退出 |
| <a id="c9"></a>[C9 接口入口](C9-entry.png) | 接口就近发起，窄屏和设计页另验 |

<details>
<summary>展开 C 组 9 张样板</summary>

**C1 生成前**

![C1 生成前](C1-prepare.png)

**C2 生成中**

![C2 生成中](C2-loading.png)

**C3 审阅建议**

![C3 审阅建议](C3-results.png)

**C4 采用后**

![C4 采用后](C4-applied.png)

**C5 断言冲突**

![C5 断言冲突](C5-assertion.png)

**C6 报告分析**

![C6 报告分析](C6-analysis.png)

**C7 压测编排**

![C7 压测编排](C7-plan.png)

**C8 生成失败**

![C8 生成失败](C8-failed.png)

**C9 接口入口**

![C9 接口入口](C9-entry.png)

</details>

<a id="d"></a>
## D　接口用例、断言与数据

[对应规则](../adoption.md#cases)

| 样板 | 核对重点 |
| --- | --- |
| <a id="d1"></a>[D1 接口用例](D1-cases.png) | 参数变化、断言、依据、前置数据与已排除项 |
| <a id="d2"></a>[D2 断言与冲突](D2-assert.png) | 现有与新增规则、冲突处理、契约与观察 |
| <a id="d3"></a>[D3 请求覆盖](D3-override.png) | 请求的继承、覆盖范围及实际值 |
| <a id="d4"></a>[D4 响应提取](D4-extract.png) | 提取来源、变量、用途和冲突 |
| <a id="d5"></a>[D5 数据集](D5-dataset.png) | 测试数据、行列类型及适用场景 |
| <a id="d6"></a>[D6 数据列绑定](D6-bind.png) | 列与目标对应、实际代入及歧义 |

<details>
<summary>展开 D 组 6 张样板</summary>

**D1 接口用例**

![D1 接口用例](D1-cases.png)

**D2 断言与冲突**

![D2 断言与冲突](D2-assert.png)

**D3 请求覆盖**

![D3 请求覆盖](D3-override.png)

**D4 响应提取**

![D4 响应提取](D4-extract.png)

**D5 数据集**

![D5 数据集](D5-dataset.png)

**D6 数据列绑定**

![D6 数据列绑定](D6-bind.png)

</details>

<a id="e"></a>
## E　工作流编排

[对应规则](../adoption.md#workflow)

| 样板 | 核对重点 |
| --- | --- |
| <a id="e1"></a>[E1 节点与变量传递](E1-flow.png) | 既有与新增节点、变量、条件、清理 |
| <a id="e2"></a>[E2 依赖未解决](E2-missing.png) | 缺少依赖时定位并阻止错误采用 |

<details>
<summary>展开 E 组 2 张样板</summary>

**E1 节点与变量传递**

![E1 节点与变量传递](E1-flow.png)

**E2 依赖未解决**

![E2 依赖未解决](E2-missing.png)

</details>

<a id="f"></a>
## F　压测编排

[对应规则](../plans.md)

| 样板 | 核对重点 |
| --- | --- |
| <a id="f1"></a>[F1 独立负载](F1-load.png) | 逐场景的速率、延迟、并发与合计 |
| <a id="f2"></a>[F2 权重分配](F2-shared.png) | 分配比例和共享调度 |
| <a id="f3"></a>[F3 超限校验](F3-limits.png) | 输入超限时允许修改，禁止采用 |
| <a id="f4"></a>[F4 核对计划变更](F4-change.png) | 列出保留和改变的计划内容，写入范围仅为草稿 |
| <a id="f5"></a>[F5 含工作流的负载](F5-multi.png) | 含工作流时明确迭代和请求的区别 |

<details>
<summary>展开 F 组 5 张样板</summary>

**F1 独立负载**

![F1 独立负载](F1-load.png)

**F2 权重分配**

![F2 权重分配](F2-shared.png)

**F3 超限校验**

![F3 超限校验](F3-limits.png)

**F4 核对计划变更**

![F4 核对计划变更](F4-change.png)

**F5 含工作流的负载**

![F5 含工作流的负载](F5-multi.png)

</details>

<a id="g"></a>
## G　报告分析

[对应规则](../reports.md)

| 样板 | 核对重点 |
| --- | --- |
| <a id="g1"></a>[G1 压测报告](G1-stress.png) | 实测分布、失败贡献、指标和依据 |
| <a id="g2"></a>[G2 基线对比](G2-compare.png) | 两侧记录、可比性和单位 |
| <a id="g3"></a>[G3 接口调试](G3-debug.png) | 调试阶段及业务错误，状态颜色以实际语义为准 |
| <a id="g4"></a>[G4 测试套件](G4-suite.png) | 失败条目、数据行、预期与实际 |
| <a id="g5"></a>[G5 工作流运行](G5-wfReport.png) | 节点尝试、提取失败和未执行的清理 |

<details>
<summary>展开 G 组 5 张样板</summary>

**G1 压测报告**

![G1 压测报告](G1-stress.png)

**G2 基线对比**

![G2 基线对比](G2-compare.png)

**G3 接口调试**

![G3 接口调试](G3-debug.png)

**G4 测试套件**

![G4 测试套件](G4-suite.png)

**G5 工作流运行**

![G5 工作流运行](G5-wfReport.png)

</details>

<a id="x"></a>
## X　原型内操作补图

[对应规则](../navigation.md#return)

| 样板 | 核对重点 |
| --- | --- |
| <a id="x01"></a>[X01 展开批量设置](X01-add.png) | 来自 [A1](#a1) |
| <a id="x02"></a>[X02 核对外发预览](X02-prepare.png) | 来自 [C1](#c1) |
| <a id="x03"></a>[X03 第三项的脚本审阅](X03-cases.png) | 来自 [D1](#d1) |
| <a id="x04"></a>[X04 核对两条变更](X04-cases.png) | 来自 [D1](#d1) |
| <a id="x05"></a>[X05 采用到草稿](X05-cases.png) | 来自 [D1](#d1) |
| <a id="x06"></a>[X06 撤销前确认](X06-cases.png) | 来自 [D1](#d1) |
| <a id="x07"></a>[X07 选中冲突后再核对](X07-assert.png) | 来自 [D2](#d2) |
| <a id="x08"></a>[X08 清理步骤确认](X08-flow.png) | 来自 [E1](#e1) |
| <a id="x09"></a>[X09 编辑创建订单的阶段](X09-load.png) | 来自 [F1](#f1) |
| <a id="x10"></a>[X10 打开五条证据](X10-stress.png) | 来自 [G1](#g1) |
| <a id="x11"></a>[X11 定位 POST /orders 及临时返回分析](X11-stress.png) | 来自 [G1](#g1) |
| <a id="x12"></a>[X12 核对分析限制](X12-stress.png) | 来自 [G1](#g1) |

<details>
<summary>展开 X 组 12 张样板</summary>

**X01 展开批量设置**

![X01 展开批量设置](X01-add.png)

**X02 核对外发预览**

![X02 核对外发预览](X02-prepare.png)

**X03 第三项的脚本审阅**

![X03 第三项的脚本审阅](X03-cases.png)

**X04 核对两条变更**

![X04 核对两条变更](X04-cases.png)

**X05 采用到草稿**

![X05 采用到草稿](X05-cases.png)

**X06 撤销前确认**

![X06 撤销前确认](X06-cases.png)

**X07 选中冲突后再核对**

![X07 选中冲突后再核对](X07-assert.png)

**X08 清理步骤确认**

![X08 清理步骤确认](X08-flow.png)

**X09 编辑创建订单的阶段**

![X09 编辑创建订单的阶段](X09-load.png)

**X10 打开五条证据**

![X10 打开五条证据](X10-stress.png)

**X11 定位 POST /orders 及临时返回分析**

![X11 定位 POST /orders 及临时返回分析](X11-stress.png)

**X12 核对分析限制**

![X12 核对分析限制](X12-stress.png)

</details>

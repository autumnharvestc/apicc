# OpenAPI 契约与自动生成测试分模式验收记录

2026-12-18 · 基线 d334fa7 · [方案与基线复核](README.md) · [逐项需求](requirements.md) · [追踪规则](../../../requirements-tracking.md)

当前为 d334fa7 加 2026-12-18 工作区。五个方向已有实现，原方案的两次样例复核保留为历史基线。下表「待验」表示尚缺同一场景的实机四证，「部分」还包括已知实现限制。相同定向结果在多种模式行中出现，只说明共享代码经过核对。

后续填写每项的实际版本、定向检查、操作和观察结果，注明适用的样例与脱敏证据位置。按[接口四项证据](../../../api-workbench-verification.md)为同一隔离场景记录 `选择=…；收件=…；定义=…；历史=…`，分别标识已保存默认请求、未保存草稿和用例覆盖。真实发出时按执行标识核对收件内容、次数、定义重读与历史回看。

预览和仅保存时被测服务收件与运行历史增量均为零。取消或执行前拦截还须核对零写入。实际执行失败保留真实失败记录。规范来源请求和模型调用分别核对，不能计作被测服务收件。原始证据脱敏后留在 `local/`，定向验证、实机与远端 CI 分开记录。

## 工作区定向核对

- Core 的 typecheck、build 以及 16 个定向测试文件共 393 项通过。覆盖导入、导出、文档与投影、复制、规则、断言、规范化、比较、应用、执行、AI 投影和依赖变更。可从[导入与往返](../../../../packages/core/tests/import/contractConstraints.test.ts)、[规则与追加保护](../../../../packages/core/tests/testing/contractPlan.test.ts)、[响应分支](../../../../packages/core/tests/assert/schemaValue.test.ts)、[固定候选应用](../../../../packages/core/tests/sync/resolve.test.ts)和[真实 HTTP 请求](../../../../packages/core/tests/runner/caseExecutor.test.ts)核对。
- 桌面组件与存储层的[预览、取消及保存](../../../../apps/desktop/tests/renderer/components/CasePanel.test.ts)、[只读及过期写入](../../../../apps/desktop/tests/renderer/stores/cases.test.ts)、[在线追加](../../../../apps/desktop/tests/renderer/stores/onlineAssetBaselines.test.ts)、[同步勾选](../../../../apps/desktop/tests/renderer/components/sync/SyncPanel.test.ts)和 [AI 去重](../../../../apps/desktop/tests/renderer/stores/ai.test.ts)已有相应定向结果。在线适配器使用隔离模拟传输，读取实际编码的文件变更，不等同于真实在线项目。首次测试暴露在线通用保存拒绝用例列表变更，修复后独立标记只允许追加，常规保存仍拒绝改写用例。
- 桌面 21:12 开始的六文件合跑 163/166，另三项为同期目录移动后的请求页签定位。该批修复后于 21:15 重跑同六个文件，计入新增项为 168/168，通过 typecheck:vue。
- 本地命令使用 pnpm 执行，Node 版本探测为 v24.21.0。全量门禁及远端 CI 未在本专题执行，统一增量选测、跨语言生成物和实机证据分开记录。

### 创建订单的真实本地 HTTP 核对

使用 Core 的文件编码、解码和设置在回环地址上的真实 HTTP 服务。读取已保存的十个请求覆盖，默认正文保持空串。生成和编解码阶段收件 0 次。顺序执行后收到 10 次 POST /orders，其他字段均为 productId=P-001、paymentMethod=wechat。明确为这十条选择 200 与 application/json 回显结构断言，目标服务均返回 200。没有经过 Electron、在线任务或历史写入链路。

实际收件中的 quantity 和回显正文契约断言如下。

- Q01 收到整数 50，断言通过。
- Q02 收到整数 1，断言通过。
- Q03 收到整数 100，断言通过。
- Q04 收到整数 0，断言失败，低于下界。
- Q05 收到整数 101，断言失败，高于上界。
- Q06 收到整数 -1，断言失败，低于下界。
- Q07 收到小数 1.5，断言失败，非整数。
- Q08 收到字符串 abc，断言失败，类型不符。
- Q09 收到显式 null，断言失败，不允许空值。
- Q10 收到省略 quantity 的对象，断言失败，缺少必需属性。

## P1 · 约束读写与导入同步

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| CON-1 | 本地 | 待验 | d334fa7 工作区 request.ts、contractOpenapi.ts | 参数、对象与正文必需性重读 | — | 待实机核对路径、请求头、Cookie 与嵌套必需属性，缺本地实机四证 |
| CON-1 | 在线 | 待验 | d334fa7 工作区 request.ts、contractOpenapi.ts | 参数、对象与正文必需性重读 | — | 待实机核对路径、请求头、Cookie 与嵌套必需属性，缺在线实机四证 |
| CON-2 | 本地 | 待验 | d334fa7 工作区 schemaMapping.ts、SchemaEditor.vue | 3.1 类型联合与 3.0 可空数值双向导出 | — | 待逐项手验空串、零、false 与 null，缺本地实机四证 |
| CON-2 | 在线 | 待验 | d334fa7 工作区 schemaMapping.ts、SchemaEditor.vue | 3.1 类型联合与 3.0 可空数值双向导出 | — | 待逐项手验空串、零、false 与 null，缺在线实机四证 |
| CON-3 | 本地 | 待验 | d334fa7 工作区 schemaNode.ts、openapi.ts | 枚举 0.1、同形字符串、false、null 保留类型 | — | 待核对设计器重开及文档，缺本地实机四证 |
| CON-3 | 在线 | 待验 | d334fa7 工作区 schemaNode.ts、openapi.ts | 枚举 0.1、同形字符串、false、null 保留类型 | — | 待核对设计器重开及文档，缺在线实机四证 |
| CON-4 | 本地 | 待验 | d334fa7 工作区 schemaMapping.ts、schemaValue.ts | 排他零下界、倍数 0.1、0.3 合法与 0.05 非法 | — | 待核对在线或磁盘重读后的开闭边界，缺本地实机四证 |
| CON-4 | 在线 | 待验 | d334fa7 工作区 schemaMapping.ts、schemaValue.ts | 排他零下界、倍数 0.1、0.3 合法与 0.05 非法 | — | 待核对在线或磁盘重读后的开闭边界，缺在线实机四证 |
| CON-5 | 本地 | 待验 | d334fa7 工作区 schemaValue.ts、SchemaEditor.vue | 非 BMP 字符按一个字符，RE2 模式与长度同时检查 | — | 非 RE2 模式提示限制，待实机核对，缺本地实机四证 |
| CON-5 | 在线 | 待验 | d334fa7 工作区 schemaValue.ts、SchemaEditor.vue | 非 BMP 字符按一个字符，RE2 模式与长度同时检查 | — | 非 RE2 模式提示限制，待实机核对，缺在线实机四证 |
| CON-6 | 本地 | 待验 | d334fa7 工作区 schemaValue.ts、contractPlan.ts | 数组数量、重复、元素范围分项校验 | — | 生成取首项变异，待核对嵌套保存，缺本地实机四证 |
| CON-6 | 在线 | 待验 | d334fa7 工作区 schemaValue.ts、contractPlan.ts | 数组数量、重复、元素范围分项校验 | — | 生成取首项变异，待核对嵌套保存，缺在线实机四证 |
| CON-7 | 本地 | 部分 | d334fa7 工作区 contractOpenapi.ts、openapi.ts | 参数小大样例、媒体显式 null、组件别名导出 | — | 请求示例为导入快照，组件后续改动需重导，缺本地实机四证 |
| CON-7 | 在线 | 部分 | d334fa7 工作区 contractOpenapi.ts、openapi.ts | 参数小大样例、媒体显式 null、组件别名导出 | — | 请求示例为导入快照，组件后续改动需重导，缺在线实机四证 |
| CON-8 | 本地 | 待验 | d334fa7 工作区 graph.ts、clone.ts、schemaValue.ts | 表单模型引用复制后重映射，递归检查有界 | — | 待核对数组、响应组件与递归诊断显示，缺本地实机四证 |
| CON-8 | 在线 | 待验 | d334fa7 工作区 graph.ts、clone.ts、schemaValue.ts | 表单模型引用复制后重映射，递归检查有界 | — | 待核对数组、响应组件与递归诊断显示，缺在线实机四证 |
| CON-9 | 本地 | 待验 | d334fa7 工作区 contractOpenapi.ts | Swagger 2、OAS 3.0 与 3.1 样例，原五项限制保留，无自动用例 | — | 待实机普通导入与版本重读，缺本地实机四证 |
| CON-9 | 在线 | 待验 | d334fa7 工作区 contractOpenapi.ts | Swagger 2、OAS 3.0 与 3.1 样例，原五项限制保留，无自动用例 | — | 待实机普通导入与版本重读，缺在线实机四证 |
| CON-10 | 本地 | 待验 | d334fa7 工作区 sync/normalize.ts、schemaMapping.ts | 归档样例规范化并解码，五项与两个具名示例均保留 | — | 待实机检查、应用、取消及失败零增量，缺本地实机四证 |
| CON-10 | 在线 | 待验 | d334fa7 工作区 sync/normalize.ts、schemaMapping.ts | 归档样例规范化并解码，五项与两个具名示例均保留 | — | 待实机检查、应用、取消及失败零增量，缺在线实机四证 |
| CON-11 | 本地 | 待验 | d334fa7 工作区 SchemaEditor.vue、document.ts、openapi.ts | 倍数与可空表单、HTML 和 Markdown 的必填与脱敏示例、两版导出重导 | — | 待实机设计、重开和查看离线文档，缺本地实机四证 |
| CON-11 | 在线 | 待验 | d334fa7 工作区 SchemaEditor.vue、document.ts、openapi.ts | 倍数与可空表单、HTML 和 Markdown 的必填与脱敏示例、两版导出重导 | — | 待实机设计、重开和查看离线文档，缺在线实机四证 |
| CON-12 | 本地 | 部分 | d334fa7 工作区 schemaMapping.ts、sync/normalize.ts | 矛盾边界、复杂模式与内外引用均有路径诊断 | — | 未覆盖完整 JSON Schema 方言，待手验诊断可读性，缺本地实机四证 |
| CON-12 | 在线 | 部分 | d334fa7 工作区 schemaMapping.ts、sync/normalize.ts | 矛盾边界、复杂模式与内外引用均有路径诊断 | — | 未覆盖完整 JSON Schema 方言，待手验诊断可读性，缺在线实机四证 |

## P1 · 规则生成单接口用例

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| CASE-1 | 本地 | 待验 | d334fa7 工作区 contractPlan.ts | 离线基准稳定，冲突种子与模板值被拦截 | — | 不能自动求解任意模式，需补合法示例，缺本地实机四证 |
| CASE-1 | 在线 | 待验 | d334fa7 工作区 contractPlan.ts | 离线基准稳定，冲突种子与模板值被拦截 | — | 不能自动求解任意模式，需补合法示例，缺在线实机四证 |
| CASE-2 | 本地 | 待验 | d334fa7 工作区 contractPlan.ts | 十种 quantity 输入保持 productId 和 paymentMethod 不变 | — | 待核对其他字段、非法枚举与多层引用，缺本地实机四证 |
| CASE-2 | 在线 | 待验 | d334fa7 工作区 contractPlan.ts | 十种 quantity 输入保持 productId 和 paymentMethod 不变 | — | 待核对其他字段、非法枚举与多层引用，缺在线实机四证 |
| CASE-3 | 本地 | 部分 | d334fa7 工作区 contractPlan.ts | 小数倍数、开区间、长度、模式、数量、重复和元素变异 | — | 数组与字符串构造有上限，待实机核对限制提示，缺本地实机四证 |
| CASE-3 | 在线 | 部分 | d334fa7 工作区 contractPlan.ts | 小数倍数、开区间、长度、模式、数量、重复和元素变异 | — | 数组与字符串构造有上限，待实机核对限制提示，缺在线实机四证 |
| CASE-4 | 本地 | 待验 | d334fa7 工作区 ContractTestPlan.vue | 按字段筛选、已有输入去重、重复生成稳定 | — | 待实机核对生成期间没有被测请求或模型调用，缺本地实机四证 |
| CASE-4 | 在线 | 待验 | d334fa7 工作区 ContractTestPlan.vue | 按字段筛选、已有输入去重、重复生成稳定 | — | 待实机核对生成期间没有被测请求或模型调用，缺在线实机四证 |
| CASE-5 | 本地 | 待验 | d334fa7 工作区 editor.ts、projectSave.ts | 取消、只读、过期与批量追加，保留其他用例草稿 | 本地重读只新增 2 条 | 待实机版本冲突、未知结果恢复与零历史增量，缺本地实机四证 |
| CASE-5 | 在线 | 待验 | d334fa7 工作区 editor.ts、projectSave.ts | 取消、只读、过期与批量追加，保留其他用例草稿 | 模拟传输 1 次 PUT 新增 2 条 | 待实机版本冲突、未知结果恢复与零历史增量，缺在线实机四证 |
| CASE-6 | 本地 | 已验 | d334fa7 工作区 · D 包 · ContractTestPlan 与 caseExecutor | 生成、回读及 HTTP 回显断言，详见 Q01–Q10 | 选择=50、1、100，勾选 200 JSON；收件=本地 POST /echo/contract，3 个整数；定义=独立覆盖重启重读，默认数量 50 不变；历史=调试历史中3 条均通过 | 仅限订单样例实测范围 |
| CASE-6 | 本机 | 已验 | d334fa7 工作区 · D 包 · ContractTestPlan 与 caseExecutor | 生成、回读及 HTTP 回显断言，详见 Q01–Q10 | 选择=50、1、100，勾选 200 JSON；收件=本机 POST /echo/contract，3 个整数；定义=独立覆盖重启重读，默认数量 50 不变；历史=任务记录中3 条均通过 | 仅限订单样例实测范围 |
| CASE-6 | 代理 | 已验 | d334fa7 工作区 · D 包 · ContractTestPlan 与 caseExecutor | 生成、回读及 HTTP 回显断言，详见 Q01–Q10 | 选择=50、1、100，勾选 200 JSON；收件=代理 POST /echo/contract，3 个整数；定义=独立覆盖重启重读，默认数量 50 不变；历史=任务记录中3 条均通过 | 仅限订单样例实测范围 |
| CASE-7 | 本地 | 已验 | d334fa7 工作区 · D 包 · ContractTestPlan 与 caseExecutor | 生成、回读及 HTTP 回显断言，详见 Q01–Q10 | 选择=0、101、-1，勾选 200 JSON；收件=本地 POST /echo/contract，3 个越界整数；定义=独立覆盖重启重读，默认数量 50 不变；历史=调试历史中3 条均判结构失败 | 仅限订单样例实测范围 |
| CASE-7 | 本机 | 已验 | d334fa7 工作区 · D 包 · ContractTestPlan 与 caseExecutor | 生成、回读及 HTTP 回显断言，详见 Q01–Q10 | 选择=0、101、-1，勾选 200 JSON；收件=本机 POST /echo/contract，3 个越界整数；定义=独立覆盖重启重读，默认数量 50 不变；历史=任务记录中3 条均判结构失败 | 仅限订单样例实测范围 |
| CASE-7 | 代理 | 已验 | d334fa7 工作区 · D 包 · ContractTestPlan 与 caseExecutor | 生成、回读及 HTTP 回显断言，详见 Q01–Q10 | 选择=0、101、-1，勾选 200 JSON；收件=代理 POST /echo/contract，3 个越界整数；定义=独立覆盖重启重读，默认数量 50 不变；历史=任务记录中3 条均判结构失败 | 仅限订单样例实测范围 |
| CASE-8 | 本地 | 已验 | d334fa7 工作区 · D 包 · ContractTestPlan 与 caseExecutor | 生成、回读及 HTTP 回显断言，详见 Q01–Q10 | 选择=1.5、字符串 abc，勾选 200 JSON；收件=本地 POST /echo/contract，小数及字符串各 1 次；定义=独立覆盖重启重读，默认数量 50 不变；历史=调试历史中2 条均判类型失败 | 仅限订单样例实测范围 |
| CASE-8 | 本机 | 已验 | d334fa7 工作区 · D 包 · ContractTestPlan 与 caseExecutor | 生成、回读及 HTTP 回显断言，详见 Q01–Q10 | 选择=1.5、字符串 abc，勾选 200 JSON；收件=本机 POST /echo/contract，小数及字符串各 1 次；定义=独立覆盖重启重读，默认数量 50 不变；历史=任务记录中2 条均判类型失败 | 仅限订单样例实测范围 |
| CASE-8 | 代理 | 已验 | d334fa7 工作区 · D 包 · ContractTestPlan 与 caseExecutor | 生成、回读及 HTTP 回显断言，详见 Q01–Q10 | 选择=1.5、字符串 abc，勾选 200 JSON；收件=代理 POST /echo/contract，小数及字符串各 1 次；定义=独立覆盖重启重读，默认数量 50 不变；历史=任务记录中2 条均判类型失败 | 仅限订单样例实测范围 |
| CASE-9 | 本地 | 已验 | d334fa7 工作区 · D 包 · ContractTestPlan 与 caseExecutor | 生成、回读及 HTTP 回显断言，详见 Q01–Q10 | 选择=显式 null、省略 quantity，勾选 200 JSON；收件=本地 POST /echo/contract，空值与无键对象各 1 次；定义=独立覆盖重启重读，默认数量 50 不变；历史=调试历史中2 条均判结构失败 | 仅限订单样例实测范围 |
| CASE-9 | 本机 | 已验 | d334fa7 工作区 · D 包 · ContractTestPlan 与 caseExecutor | 生成、回读及 HTTP 回显断言，详见 Q01–Q10 | 选择=显式 null、省略 quantity，勾选 200 JSON；收件=本机 POST /echo/contract，空值与无键对象各 1 次；定义=独立覆盖重启重读，默认数量 50 不变；历史=任务记录中2 条均判结构失败 | 仅限订单样例实测范围 |
| CASE-9 | 代理 | 已验 | d334fa7 工作区 · D 包 · ContractTestPlan 与 caseExecutor | 生成、回读及 HTTP 回显断言，详见 Q01–Q10 | 选择=显式 null、省略 quantity，勾选 200 JSON；收件=代理 POST /echo/contract，空值与无键对象各 1 次；定义=独立覆盖重启重读，默认数量 50 不变；历史=任务记录中2 条均判结构失败 | 仅限订单样例实测范围 |
| CASE-10 | 本地 | 部分 | d334fa7 工作区 contractPlan.ts、materialize.ts | 标量查询传输为文本，null 不构造，模板种子拒绝 | — | 路径缺失及非 JSON 变异不能忠实传输，待核对权限和凭据策略，缺本地实机四证 |
| CASE-10 | 本机 | 部分 | d334fa7 工作区 contractPlan.ts、materialize.ts | 标量查询传输为文本，null 不构造，模板种子拒绝 | — | 路径缺失及非 JSON 变异不能忠实传输，待核对权限和凭据策略，缺本机实机四证 |
| CASE-10 | 代理 | 部分 | d334fa7 工作区 contractPlan.ts、materialize.ts | 标量查询传输为文本，null 不构造，模板种子拒绝 | — | 路径缺失及非 JSON 变异不能忠实传输，待核对权限和凭据策略，缺代理实机四证 |
| CASE-11 | 本地 | 待验 | d334fa7 工作区 caseExecutor.ts | 生成结果使用已有执行器，十条独立覆盖未改默认 | — | 待套件、工作流和压测实机回归，未按其他入口结果推断，缺本地实机四证 |
| CASE-11 | 本机 | 待验 | d334fa7 工作区 caseExecutor.ts | 生成结果使用已有执行器，十条独立覆盖未改默认 | — | 待套件、工作流和压测实机回归，未按其他入口结果推断，缺本机实机四证 |
| CASE-11 | 代理 | 待验 | d334fa7 工作区 caseExecutor.ts | 生成结果使用已有执行器，十条独立覆盖未改默认 | — | 待套件、工作流和压测实机回归，未按其他入口结果推断，缺代理实机四证 |
| CASE-12 | 本地 | 待验 | d334fa7 工作区 CasePanel.vue、ContractTestPlan.vue | 预览、筛选、取消、保存和保留草稿的组件核对 | — | 待双端长名称、空态、键盘和窄屏检查，缺本地实机四证 |
| CASE-12 | 在线 | 待验 | d334fa7 工作区 CasePanel.vue、ContractTestPlan.vue | 预览、筛选、取消、保存和保留草稿的组件核对 | — | 待双端长名称、空态、键盘和窄屏检查，缺在线实机四证 |

## P1 · 规则生成响应断言

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| ASSERT-1 | 本地 | 待验 | d334fa7 工作区 ContractTestPlan.vue | 同批两个用例仅为其中一个选择 204，另一个无断言 | — | 待核对多分支的用户选择和保存重开，缺本地实机四证 |
| ASSERT-1 | 在线 | 待验 | d334fa7 工作区 ContractTestPlan.vue | 同批两个用例仅为其中一个选择 204，另一个无断言 | — | 待核对多分支的用户选择和保存重开，缺在线实机四证 |
| ASSERT-2 | 本地 | 待验 | d334fa7 工作区 ContractTestPlan.vue、AssertionEditor.vue | 按用例绑定分支，现有断言可追加到草稿 | — | 待实机追加、修改、放弃与重开，缺本地实机四证 |
| ASSERT-2 | 在线 | 待验 | d334fa7 工作区 ContractTestPlan.vue、AssertionEditor.vue | 按用例绑定分支，现有断言可追加到草稿 | — | 待实机追加、修改、放弃与重开，缺在线实机四证 |
| ASSERT-3 | 本地 | 待验 | d334fa7 工作区 evaluate.ts、caseExecutor.ts | 预期 200 收到 400 失败，明确允许且匹配 400 通过，错媒体失败 | — | 待实机多分支和历史，缺本地实机四证 |
| ASSERT-3 | 本机 | 待验 | d334fa7 工作区 evaluate.ts、caseExecutor.ts | 预期 200 收到 400 失败，明确允许且匹配 400 通过，错媒体失败 | — | 待实机多分支和历史，缺本机实机四证 |
| ASSERT-3 | 代理 | 待验 | d334fa7 工作区 evaluate.ts、caseExecutor.ts | 预期 200 收到 400 失败，明确允许且匹配 400 通过，错媒体失败 | — | 待实机多分支和历史，缺代理实机四证 |
| ASSERT-4 | 本地 | 待验 | d334fa7 工作区 schemaValue.ts | 缺字段、数值、类型、字符串和集合定位首个差异 | — | 待实机对照响应与断言显示，缺本地实机四证 |
| ASSERT-4 | 本机 | 待验 | d334fa7 工作区 schemaValue.ts | 缺字段、数值、类型、字符串和集合定位首个差异 | — | 待实机对照响应与断言显示，缺本机实机四证 |
| ASSERT-4 | 代理 | 待验 | d334fa7 工作区 schemaValue.ts | 缺字段、数值、类型、字符串和集合定位首个差异 | — | 待实机对照响应与断言显示，缺代理实机四证 |
| ASSERT-5 | 本地 | 待验 | d334fa7 工作区 schemaValue.ts、AssertionEditor.vue | 204 空体、错误正文、未知状态、歧义和无法判断的提示 | — | 待实机核对失败原因与回看一致性，缺本地实机四证 |
| ASSERT-5 | 本机 | 待验 | d334fa7 工作区 schemaValue.ts、AssertionEditor.vue | 204 空体、错误正文、未知状态、歧义和无法判断的提示 | — | 待实机核对失败原因与回看一致性，缺本机实机四证 |
| ASSERT-5 | 代理 | 待验 | d334fa7 工作区 schemaValue.ts、AssertionEditor.vue | 204 空体、错误正文、未知状态、歧义和无法判断的提示 | — | 待实机核对失败原因与回看一致性，缺代理实机四证 |

## P2 · 规范变化与测试影响

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| SYNC-1 | 本地 | 部分 | d334fa7 工作区 testImpact.ts、SyncDiffView.vue | 模型字段变更定位响应断言，按接口与字段列出输入影响 | — | 数组只查首项，待实机来源检查与删除传播，缺本地实机四证 |
| SYNC-1 | 在线 | 部分 | d334fa7 工作区 testImpact.ts、SyncDiffView.vue | 模型字段变更定位响应断言，按接口与字段列出输入影响 | — | 数组只查首项，待实机来源检查与删除传播，缺在线实机四证 |
| SYNC-2 | 本地 | 待验 | d334fa7 工作区 testImpact.ts、resolve.ts | 100 降至 50，识别 50、100、101 的角色变化，新增 51 需勾选 | — | 待实机核对三条旧输入与新增用例，缺本地实机四证 |
| SYNC-2 | 在线 | 待验 | d334fa7 工作区 testImpact.ts、resolve.ts | 100 降至 50，识别 50、100、101 的角色变化，新增 51 需勾选 | — | 待实机核对三条旧输入与新增用例，缺在线实机四证 |
| SYNC-3 | 本地 | 部分 | d334fa7 工作区 SyncDiffView.vue、resolve.ts | 未选保留，选择后追加无脚本的 51，旧用例及脚本原样 | — | 待实机验证数据驱动及手工冲突，缺本地实机四证 |
| SYNC-3 | 在线 | 部分 | d334fa7 工作区 SyncDiffView.vue、resolve.ts | 未选保留，选择后追加无脚本的 51，旧用例及脚本原样 | — | 待实机验证数据驱动及手工冲突，缺在线实机四证 |
| SYNC-4 | 本地 | 待验 | d334fa7 工作区 compare.ts、resolve.ts | 按确定身份及候选摘要绑定，保留旧约束时拒绝旧建议 | — | 待实机名称变更、删除、歧义与重复应用，缺本地实机四证 |
| SYNC-4 | 在线 | 待验 | d334fa7 工作区 compare.ts、resolve.ts | 按确定身份及候选摘要绑定，保留旧约束时拒绝旧建议 | — | 待实机名称变更、删除、歧义与重复应用，缺在线实机四证 |
| SYNC-5 | 本地 | 待验 | d334fa7 工作区 resolve.ts、synchronization.ts | 应用计划文件解码重读，未对无关测试资产写入 | — | 待实机权限、取消、失败、重开与回滚，缺本地实机四证 |
| SYNC-5 | 在线 | 待验 | d334fa7 工作区 resolve.ts、synchronization.ts | 应用计划文件解码重读，未对无关测试资产写入 | — | 待实机权限、取消、失败、重开与回滚，缺在线实机四证 |

## P2 · AI 补充业务场景

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| AI-1 | 本地 | 待验 | d334fa7 工作区 ContractTestPlan.vue、ai.ts、contractView.ts | 复用预览与确认，安全投影含数值约束，不发新增具名原文 | — | 未调用外部模型，待实机授权与脱敏报文核对，缺本地实机四证 |
| AI-1 | 在线 | 待验 | d334fa7 工作区 ContractTestPlan.vue、ai.ts、contractView.ts | 复用预览与确认，安全投影含数值约束，不发新增具名原文 | — | 未调用外部模型，待实机授权与脱敏报文核对，缺在线实机四证 |
| AI-2 | 本地 | 部分 | d334fa7 工作区 prompt.ts、AiSuggestionsDrawer.vue | 提示聚焦跨字段与业务组合，标明 AI 推断及人工判断 | — | 真实模型输出质量、依据归属和观测来源待验，缺本地实机四证 |
| AI-2 | 在线 | 部分 | d334fa7 工作区 prompt.ts、AiSuggestionsDrawer.vue | 提示聚焦跨字段与业务组合，标明 AI 推断及人工判断 | — | 真实模型输出质量、依据归属和观测来源待验，缺在线实机四证 |
| AI-3 | 本地 | 部分 | d334fa7 工作区 ai.ts、AiSuggestionsDrawer.vue | 相同输入及行为的两条建议仅采用一条，带 AI 标签 | — | 规则重叠只提示，待实机核对保存、取消与零运行，缺本地实机四证 |
| AI-3 | 在线 | 部分 | d334fa7 工作区 ai.ts、AiSuggestionsDrawer.vue | 相同输入及行为的两条建议仅采用一条，带 AI 标签 | — | 规则重叠只提示，待实机核对保存、取消与零运行，缺在线实机四证 |
| AI-4 | 本地 | 待验 | d334fa7 工作区 ai.ts、ContractTestPlan.vue | 规则计划独立于 AI 抽屉，离线生成及已有取消路径定向核对 | — | 待实机确认关闭、超时、离线保留选中项与草稿，缺本地实机四证 |
| AI-4 | 在线 | 待验 | d334fa7 工作区 ai.ts、ContractTestPlan.vue | 规则计划独立于 AI 抽屉，离线生成及已有取消路径定向核对 | — | 待实机确认关闭、超时、离线保留选中项与草稿，缺在线实机四证 |

## 2026-12-18 客户端实测 Q01–Q10

基线 d334fa7，加本轮 D 包。取[订单样例](orders.openapi.json)经工作区解析器读取，使用隔离回显地址及固定 productId，默认正文数量设为 50。项目模板中未预置用例。这一步验证已导入的资产，不能替代主页导入向导验收。

从测试单接口用例页打开 createOrder，点「从契约生成」，筛选 quantity，分别选中十项，逐行勾选 HTTP 200 application/json 的响应结构。保存前和保存后服务收件都是零。客户端重启后，本地与在线分别读回同一组十个用例，接口和用例文件摘要与执行前一致。在线只从版本 1 增至 2。在线本机与代理切换前明确选择对应的桌面与容器环境。

- 本地及在线本机、Linux 代理各实收 10 次 POST /echo/contract，顺序均为 50、1、100、0、101、-1、1.5、字符串 abc、显式 null、无 quantity 键。独立记录最后两种请求的键存在性，productId 均未变化。
- 回显服务固定返回 HTTP 200。每个位置前三条合法输入均通过，其余七条均由响应结构断言判失败。按用例名、位置、时间和串行收件对照，本地调试历史 10 条，在线任务记录 20 条。断言失败是负向样例的预期结果。
- 较早一组默认数量为 8，只勾选 8 和 101 时仅增加两份定义。复制合法用例、改成数量 37 后重读，原有两份及接口摘要不变，三个执行位置各收 37 一次，见[副本执行记录](../api-copy/evidence.md)。
- 独审后另加超出安全整数范围的输入保护，生成器与规范同步建议不再将 9007199254740993 改为 9007199254740992。两份定向测试共 58 例通过。该补丁晚于 D 包，未据此扩大实机结论。

独审回归还覆盖生成预览期间引用的模型或组件被他人修改。批量新增用例和加入断言草稿都复核原始依赖。已变更时保留选择并要求重新生成，无关模型变更不拦截。定向测试和两项桌面类型检查通过，未把模拟并发当成两台实机的协作结论。

# 请求参数与请求体契约分模式记录

2026-12-19 · CI159 · 基线 ef2abf56 · [问题复现与方案](README.md) · [逐项需求](requirements.md) · [追踪规则](../../../../requirements-tracking.md)

登记时 36 个新增编号共 86 条路径。CI159 的定向实验仅用于复现旧问题，未覆盖新交互和客户端实发。实施时按行更新实际提交、受影响用例、实机结果及限制，增量验证、本地完整门禁和远端 CI 各自记录。

- 使用同一隔离场景核对界面选择、服务收件、保存后从磁盘或在线服务重读的定义以及关联历史。已验条目按[接口验证约束](../../../../api-workbench-verification.md)填写四证，区分调试历史和运行记录。原始证据脱敏保存在被忽略的 `local/`。
- 两类表单用合成标记区分默认值 3、草稿 7 和用例覆盖 5。服务记录原始路径、查询顺序、正文或分段摘要、次数和来源。文件只记合成名称、类型、字节数及摘要。将成功与预期失败的断言分别回看。
- 打开、预览、取消、只填值时，核对业务收件、持久化写入和新增执行历史均为零。保存只改变已确认的定义。执行前拦截与进入执行后的失败分开验证。

## P1 · 生成范围及契约一致性

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| GENBODY-1 | 本地 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| GENBODY-1 | 在线 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| GENBODY-2 | 本地 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| GENBODY-2 | 在线 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| GENBODY-3 | 本地 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| GENBODY-3 | 本机 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| GENBODY-3 | 代理 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMDEF-1 | 本地 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMDEF-1 | 在线 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMDEF-2 | 本地 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMDEF-2 | 在线 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMDEF-3 | 本地 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMDEF-3 | 本机 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMDEF-3 | 代理 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMDEF-4 | 本地 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMDEF-4 | 在线 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMDEF-5 | 本地 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMDEF-5 | 在线 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMDEF-6 | 本地 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMDEF-6 | 在线 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMDEF-7 | 本地 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMDEF-7 | 在线 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |

## P1 · 统一参数行及两类表单的测试流程

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| FIELDUI-1 | 本地 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| FIELDUI-1 | 在线 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| FIELDUI-2 | 本地 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| FIELDUI-2 | 在线 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| FIELDUI-3 | 本地 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| FIELDUI-3 | 本机 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| FIELDUI-3 | 代理 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| FIELDUI-4 | 本地 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| FIELDUI-4 | 在线 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| FIELDUI-5 | 本地 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| FIELDUI-5 | 在线 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| FIELDUI-6 | 本地 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| FIELDUI-6 | 在线 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| FORMRUN-1 | 本地 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMRUN-1 | 本机 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMRUN-1 | 代理 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMRUN-2 | 本地 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMRUN-2 | 本机 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMRUN-2 | 代理 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMRUN-3 | 本地 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMRUN-3 | 在线 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMRUN-4 | 本地 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMRUN-4 | 本机 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMRUN-4 | 代理 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMRUN-5 | 本地 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMRUN-5 | 本机 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |
| FORMRUN-5 | 代理 | 部分 | ef2abf56 → B3 表单往返、同步、字段候选及文本传输 | formContracts、requestBodyPlan、constraintSamples、jsonContentType | — | Core 定向收件不替代桌面应用操作，待三路径核验 |

## P1 · JSON 编辑与测试

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| JSONUI-1 | 本地 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| JSONUI-1 | 在线 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| JSONUI-2 | 本地 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| JSONUI-2 | 在线 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| JSONUI-3 | 本地 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| JSONUI-3 | 本机 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| JSONUI-3 | 代理 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |

## P2 · 文本、文件及 GraphQL

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| PLAIN-1 | 本地 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| PLAIN-1 | 在线 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| PLAIN-2 | 本地 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| PLAIN-2 | 本机 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| PLAIN-2 | 代理 | 部分 | ef2abf56 → B5 共用编辑器与约束 | BodyConstraints、FormBodyEditor、OnlineApiEditor | — | 待复核候选及用例覆盖 |
| UPLOAD-1 | 本地 | 部分 | ef2abf56 → B4 上传约束、受控样例与材料预算 | uploadContracts 真实收件、执行材料和两端超限零收件定向通过 | — | 待界面选取、重开与历史联查 |
| UPLOAD-1 | 在线 | 部分 | ef2abf56 → B4 上传约束、受控样例与材料预算 | uploadContracts 真实收件、执行材料和两端超限零收件定向通过 | — | 待界面选取、重开与历史联查 |
| UPLOAD-2 | 本地 | 部分 | ef2abf56 → B4 上传约束、受控样例与材料预算 | uploadContracts 真实收件、执行材料和两端超限零收件定向通过 | — | 待界面选取、重开与历史联查 |
| UPLOAD-2 | 在线 | 部分 | ef2abf56 → B4 上传约束、受控样例与材料预算 | uploadContracts 真实收件、执行材料和两端超限零收件定向通过 | — | 待界面选取、重开与历史联查 |
| UPLOAD-3 | 本地 | 部分 | ef2abf56 → B4 上传约束、受控样例与材料预算 | uploadContracts 真实收件、执行材料和两端超限零收件定向通过 | — | 待界面选取、重开与历史联查 |
| UPLOAD-3 | 本机 | 部分 | ef2abf56 → B4 上传约束、受控样例与材料预算 | uploadContracts 真实收件、执行材料和两端超限零收件定向通过 | — | 待界面选取、重开与历史联查 |
| UPLOAD-3 | 代理 | 部分 | ef2abf56 → B4 上传约束、受控样例与材料预算 | uploadContracts 真实收件、执行材料和两端超限零收件定向通过 | — | 待界面选取、重开与历史联查 |
| UPLOAD-4 | 本地 | 部分 | ef2abf56 → B4 上传约束、受控样例与材料预算 | uploadContracts 真实收件、执行材料和两端超限零收件定向通过 | — | 待界面选取、重开与历史联查 |
| UPLOAD-4 | 本机 | 部分 | ef2abf56 → B4 上传约束、受控样例与材料预算 | uploadContracts 真实收件、执行材料和两端超限零收件定向通过 | — | 待界面选取、重开与历史联查 |
| UPLOAD-4 | 代理 | 部分 | ef2abf56 → B4 上传约束、受控样例与材料预算 | uploadContracts 真实收件、执行材料和两端超限零收件定向通过 | — | 待界面选取、重开与历史联查 |
| UPLOAD-5 | 本地 | 部分 | ef2abf56 → B4 上传约束、受控样例与材料预算 | uploadContracts 真实收件、执行材料和两端超限零收件定向通过 | — | 待界面选取、重开与历史联查 |
| UPLOAD-5 | 本机 | 部分 | ef2abf56 → B4 上传约束、受控样例与材料预算 | uploadContracts 真实收件、执行材料和两端超限零收件定向通过 | — | 待界面选取、重开与历史联查 |
| UPLOAD-5 | 代理 | 部分 | ef2abf56 → B4 上传约束、受控样例与材料预算 | uploadContracts 真实收件、执行材料和两端超限零收件定向通过 | — | 待界面选取、重开与历史联查 |
| GQL-1 | 本地 | 部分 | ef2abf56 → B4 操作变量声明、输入结构及候选 | graphqlContracts 定向通过，含声明失配、嵌套敏感值 | — | 待客户端按当前操作采用及收件 |
| GQL-1 | 在线 | 部分 | ef2abf56 → B4 操作变量声明、输入结构及候选 | graphqlContracts 定向通过，含声明失配、嵌套敏感值 | — | 待客户端按当前操作采用及收件 |
| GQL-2 | 本地 | 部分 | ef2abf56 → B4 操作变量声明、输入结构及候选 | graphqlContracts 定向通过，含声明失配、嵌套敏感值 | — | 待客户端按当前操作采用及收件 |
| GQL-2 | 本机 | 部分 | ef2abf56 → B4 操作变量声明、输入结构及候选 | graphqlContracts 定向通过，含声明失配、嵌套敏感值 | — | 待客户端按当前操作采用及收件 |
| GQL-2 | 代理 | 部分 | ef2abf56 → B4 操作变量声明、输入结构及候选 | graphqlContracts 定向通过，含声明失配、嵌套敏感值 | — | 待客户端按当前操作采用及收件 |

## P3 · XML 结构与用例

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| XMLBODY-1 | 本地 | 部分 | ef2abf56 → B4 XML 路径、XSD 解析及生成 | xmlContracts 和 OpenAPI 导出定向通过 | — | 待编辑界面和实际报文联查 |
| XMLBODY-1 | 在线 | 部分 | ef2abf56 → B4 XML 路径、XSD 解析及生成 | xmlContracts 和 OpenAPI 导出定向通过 | — | 待编辑界面和实际报文联查 |
| XMLBODY-2 | 本地 | 部分 | ef2abf56 → B4 XML 路径、XSD 解析及生成 | xmlContracts 和 OpenAPI 导出定向通过 | — | 待编辑界面和实际报文联查 |
| XMLBODY-2 | 在线 | 部分 | ef2abf56 → B4 XML 路径、XSD 解析及生成 | xmlContracts 和 OpenAPI 导出定向通过 | — | 待编辑界面和实际报文联查 |
| XMLBODY-3 | 本地 | 部分 | ef2abf56 → B4 XML 路径、XSD 解析及生成 | xmlContracts 和 OpenAPI 导出定向通过 | — | 待编辑界面和实际报文联查 |
| XMLBODY-3 | 本机 | 部分 | ef2abf56 → B4 XML 路径、XSD 解析及生成 | xmlContracts 和 OpenAPI 导出定向通过 | — | 待编辑界面和实际报文联查 |
| XMLBODY-3 | 代理 | 部分 | ef2abf56 → B4 XML 路径、XSD 解析及生成 | xmlContracts 和 OpenAPI 导出定向通过 | — | 待编辑界面和实际报文联查 |

# 取值约束的分模式验收记录

2026-12-19 · CI159 · 基线 ef2abf56 · [需求与验收](requirements.md) · [追踪说明](../../../../requirements-tracking.md)

## 归档时的能力核对

- 从[本地请求编辑器](../../../../../apps/desktop/src/renderer/src/components/RequestEditor.vue)、[在线编辑器](../../../../../apps/desktop/src/renderer/src/components/OnlineApiEditor.vue)、[契约设计](../../../../../apps/desktop/src/renderer/src/components/ContractDesigner.vue)和[结构编辑器](../../../../../apps/desktop/src/renderer/src/components/SchemaEditor.vue)确认现有入口及按类型显示规则的条件。
- 用 CI159 随包的 OpenAPI 导入器和[用例生成器](../../../../../packages/core/src/testing/contractPlan.ts)检查整数闭区间。路径 orderId 的合法边界为 1、999，越界候选为 0、1000。查询 pageSize 的合法边界为 1、100，越界候选为 0、101。两者均提示文本传输限制。
- 上述核对只说明原有能力。未操作新界面、实发请求或取得完整四证。本轮没有实施版本，未作功能验收。后续按编号、模式及实际提交更新，分别记录定向验证、实机、完整门禁和远端 CI。

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| ROW-1 | 本地 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| ROW-1 | 在线 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| ROW-2 | 本地 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| ROW-2 | 在线 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| ROW-3 | 本地 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| ROW-3 | 在线 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| EDIT-1 | 本地 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| EDIT-1 | 在线 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| EDIT-2 | 本地 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| EDIT-2 | 在线 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| EDIT-3 | 本地 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| EDIT-3 | 在线 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| EDIT-4 | 本地 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| EDIT-4 | 在线 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| EDIT-5 | 本地 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| EDIT-5 | 在线 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| EDIT-6 | 本地 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| EDIT-6 | 在线 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| WARN-1 | 本地 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| WARN-1 | 在线 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| WARN-2 | 本地 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| WARN-2 | 本机 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| WARN-2 | 代理 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| WARN-3 | 本地 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| WARN-3 | 本机 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| WARN-3 | 代理 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| PICK-1 | 本地 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| PICK-1 | 在线 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| PICK-2 | 本地 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| PICK-2 | 在线 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| PICK-3 | 本地 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| PICK-3 | 本机 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| PICK-3 | 代理 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| PICK-4 | 本地 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| PICK-4 | 本机 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |
| PICK-4 | 代理 | 部分 | ef2abf56 → B5 双端参数行、规则与临时值 | ConstraintField、requestContractRules、DesignPanel | — | 待分模式复核编辑及真实负向发送 |

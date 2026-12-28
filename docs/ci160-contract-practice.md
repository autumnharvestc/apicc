# CI160 契约练习验证数据

2026-12-20 · QA01-1 · 基线 `4e8f9390`。仅适用于 CI160 验证包的合成回显服务和独立模板。既有工作区不参与升级。验收状态见[分模式证据](archives/2026-12-workbench/ci160-governance-ai/evidence.md)。

## 生成与验证

2026-12-27 · XR-07。每次制作发布验收包时对**最终交付目录**运行 `node scripts/ci160-contract-practice.mjs --check <验收包目录>/workspace-template`。若出现旧的 201、提取 orderId 或固定尾号 3 的基础用例，先按下述步骤生成新模板再复核。只读检查失败时不分发该包。对照放在包内的实际文件，避免复制旧版覆盖修订。仅限这个专用合成项目。

1. 在项目根目录运行 `pnpm -C packages/core build`，再运行 `node --test scripts/tests/ci160-contract-practice.test.mjs`。测试自建回环 HTTP 服务，用 Core 执行集合，并核对九条实际请求和九条结果，不需要已有验证包。
2. 通过 `node scripts/ci160-contract-practice.mjs <验证包中的工作区模板目录> <全新输出目录>` 生成独立副本。复制完成后仅修订指定的练习集合，保留原契约 ID、原模板和其他用例。新建合成集合也可使用脚本导出的 `createPracticeCollection()`。
3. 隔离启动验证包时，使用输出副本作为 `workspace-template`，由验证包将地址替换为本场回显服务。在线本机选择桌面环境，在线代理同时选择 Linux 代理节点和 Linux 代理环境。不要把模板直接当作已启动的业务服务。

## 核对规则

在测试页依次选择每个接口下的「回显」基础用例。服务应分别收到一次 POST，请求路径默认为 `/echo/lab-{类型}/3`，改变路径参数时核对本次实际值。查询参数 pageSize 和请求头 X-QA-Header 均为 2，Cookie 的合成标记匹配。对照客户端实际选择、服务收件、保存定义及历史。基础用例均期望 200，并校验与提取 `$.item` 所示的回显路径。断言核对请求类型及尾号范围 1～5，逐行取值仍需与收件记录逐个对照。

| 输入类型 | 关键检查 |
| --- | --- |
| text | 文本 abcde |
| graphql | 操作 Search，数量 4 |
| xml | 保留命名空间与数量属性 |
| binary | 合成文件 3 字节 |
| multipart | 数量 3，文件名 sample.bin |
| json | 嵌套数量 3 |
| urlencoded | 数量 3，含特殊字符的备注 |
| none | 正文 0 字节 |

最后选 JSON 接口下明确标注「预期失败」的用例。该用例单独覆盖为 `/echo/lab-negative/4` 和数量 4，实际返回 200，与特意保留的 201 期望不符。每种模式应得到八条成功、一条具名失败，保存定义不变，历史与九次收件一一对应。

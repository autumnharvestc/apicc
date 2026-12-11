# 内核与后端配合清单（front-rebuild）

本清单记录前端重构中**需要内核（`packages/*`）、后端（`server/`、`apps/collaboration-runtime`、`apps/runner-agent`）或桌面主进程（`apps/desktop/src/main`、`preload`、`shared`）配合**才能完成的改动。

约定：按用户要求，这些改动**不在本次重构中实施**，只登记。每条写清：现象/需求、需要的契约或能力、影响面、当前前端做了什么替代。

| # | 需求 | 需要哪一层 | 现状与前端替代 | 影响面 |
|---|---|---|---|---|
| 1 | 命令面板 / 全局搜索按 URL 路径检索接口 | `apps/desktop/src/shared/tree-dto.ts` + 主进程树构建（`apps/desktop/src/main/tree.ts`） | 本地树 DTO 的 `api` 节点只有 `method` / `protocol`，没有 `path`。前端替代：命令面板用「方法 + 集合/文件夹面包屑」做提示与关键词匹配，标题命中优先 | 仅新增可选 DTO 字段；主进程与渲染层类型需同步，不影响现有契约 |
| 2 | 连接管理里的「测试连接」（无副作用的连通性 / 鉴权探测） | 桌面主进程与 `apps/desktop/src/shared` 的在线契约、渲染层 `stores/online.ts` | 现有 `onlineResume` 绑定激活档案且失败会清存档 token，`setActive` 会清登录态，都不能当探针。前端替代：只按 store 既有事实显示连接状态徽标，不提供「测试连接」按钮 | 需要新增只读探测契约（如 `onlinePing({ baseUrl })` → 可达性 + 鉴权态），不切换激活档案、不清 token |
| 3 | 项目卡片显示「最近打开」时间 | 签表持久化（`stores/tabs.ts` 的 localStorage 形状）或工作区侧元数据 | 现在只有布尔「已打开」标记。前端替代：卡片只显示「已打开」胶囊 | 需在签结构或工作区元数据里记录每个项目的最近打开时间；涉及持久化形状变更 |
| 4 | 运行历史列表显示耗时 | 桌面主进程 `apps/desktop/src/main/runs.ts`（`runs:list`、`readArchiveList`）+ `apps/desktop/src/shared/types.ts` 的 `RunSummaryDTO` / `StressRunSummaryDTO` | 摘要只有 `startedAt`，没有 `finishedAt` / `durationMs`。前端替代：列表只显示开始时间与结论胶囊 | 需在摘要 DTO 补 `finishedAt` 或 `durationMs`；主进程与渲染层类型需同步 |
| 5 | 工作流轨迹显示单步耗时 | `packages/core/src/workflow/trace.ts` 的 `WorkflowTraceEvent` | 轨迹事件没有 `durationMs`，轨迹表只能给「节点 / 类型 / 状态 / 说明」。前端替代：错误行用警示底突出 | 需在 trace 事件补 `durationMs`；涉及 core 契约与历史数据兼容 |
| 6 | 断言级启用 / 停用开关 | `packages/core/src/testing/model.ts`（`NormalizedAssertionSchema`）+ `packages/core/src/assert/evaluate.ts`（`compileCaseAssertions`） | 断言 schema 是 `.strict()`，`options` 走键白名单，都无法承载开关。前端替代：面板内提供「启用 / 停用」局部标记（提示已明示不写入用例、是否参与执行由内核配置决定），不持久化、不影响执行与校验 | 需在断言模型加可选开关字段并在编译期跳过被停用的断言；涉及 core 契约、存量用例兼容与校验 |
| 7 | 本地调试回填断言证据 | `packages/core/src/debug/model.ts`（`DebugOutcome.evidence`）与本地调试运行链路 | `DebugOutcome.assertions` 只有 `{pass, message}`，没有 `actual` / `expected` / `differencePath`。前端替代：断言行内结果徽标与「实际值 / 期望值 / 差异路径」对比在无证据时显示空态「—」 | 需在本地调试链路回填 `evidence.assertions`；只增字段，历史记录可为空 |
| 8 | 断言结果与用例断言的稳定关联 | `packages/core` 证据结构（证据里的断言 id 目前是 `EvidencePreview.text`） | 前端按 `id` 匹配用例内 `assertion.id`，匹配落空即不显示徽标，不做猜测。前端替代：行内结果为空态 | 需内核保证证据里的断言 id 与用例内 `assertion.id` 一致 |
| 9 | 插件启用 / 停用 / 卸载 | 桌面主进程插件运行时（`apps/desktop/src/main/plugins/*`）与 `plugins:list` 契约 | 现有 `plugins:list` 只有只读清单，没有变更通道。前端替代：插件表格只显示状态胶囊、失败原因与修复提示，不提供启停 / 卸载动作 | 需新增插件启停 / 卸载 IPC 与 core 能力，前端才能加确认与结果反馈 |
| 10 | 网络超时 / 重定向 / 传输限制配置 | 网络配置契约（`apps/desktop/src/shared` 的 `NetworkConfiguration`）+ 主进程网络层 | 当前契约只有 `profiles`（直连 / 代理）与 `targetTlsBindings`，没有这些字段。前端替代：网络设置只呈现既有字段，未新增超时 / 重定向 / 传输限制控件 | 需在网络配置契约补可选字段并在主进程生效；涉及持久化形状与存量配置兼容 |
| 11 | 网络设置「重置为默认」 | 同上（网络配置契约与主进程） | 无重置契约。前端替代：不提供重置动作 | 需新增重置契约或默认值来源 |
| 12 | 同步历史条目补状态 / 耗时 / 变更统计 / 失败原因 | `packages/core` 的 `SyncHistoryEntrySchema` | 现有条目只有 `operationKind / actor / createdAtMs / before / after / rollback / integritySha256`。前端替代：历史主视图只显示「操作类型胶囊 + 时间 + 操作者 + 指纹变更 + 回滚内容大小」 | 需在 core 契约补可选字段（耗时、新增 / 修改 / 删除 / 跳过计数、失败原因）；历史数据可为空 |
| 13 | 同步历史条目定位到具体差异 | 同上（历史条目需携带候选引用） | 条目不带 `candidateId / candidateDigest`，无法跳到对应候选。前端替代：「定位差异」只滚动并聚焦差异区（纯展示层，不动 store） | 需后端在历史条目中携带候选引用 |
| 14 | AI 模型 / 连接列表显示「最近使用时间」 | 主进程 AI 设置视图（`AiModelProfile` / `AiPublicConnection` 契约） | 契约里没有该字段。前端替代：列表显示「定义版本 revision」 | 需主进程在设置视图补最近使用时间字段 |
| 15 | AI 预算显示实际用量与进度 | 后端用量统计 + 预算视图契约 | 预算视图只有限额（budgets）与来源（sources），没有实际用量。前端替代：只做阈值语义色（受模型限制、成本告警），不画进度条 | 需后端提供用量统计；前端才能画用量进度 |
| 16 | 组件定义编辑器显示「被谁引用」（入向引用） | 资产层（`packages/core` 资产引用清单） | 目前只有 `deleteAsset` 在删除被拒时返回 references，没有可查询的入向引用清单。前端替代：编辑器只展示出向引用关系（模型 / 示例组件 / 凭据的「来源 → 目标」） | 需资产层提供按组件查询入向引用的能力 |
| 17 | 资产列表显示引用数 | 资产层契约（`modelList` / `componentList` 或新增 `assetReferences`） | 现有 `assets` 契约只有 `deleteAsset` 在删除被拒时返回 `references`，没有列表级引用计数。前端替代：列表行不显示引用数 | 需按资产 ID 提供引用计数（新增接口，或在列表结果附带 `referenceCount`） |
| 18 | Mock 命中记录的原因码可本地化 | Mock 请求日志契约（`MockRequestLog.reason`） | `reason` 是内部枚举（`matched` / `constructor` / `invalid` 等），主视图只能原样显示。前端替代：命中记录表直接显示原始枚举值 | 需后端给出可本地化原因码映射，或确认一套前端枚举文案 |
| 19 | Mock 命中记录显示「哪条规则命中」 | Mock 请求日志契约（`ruleId` / `contractId` 的暴露与映射） | 类型里已有 `ruleId` / `contractId`，但契约未在 UI 暴露。前端替代：命中记录只显示路由、状态、耗时与修订号 | 需确认允许展示，并给出规则 ID → 名称的映射 |
| 20 | runner-agent 归档后账本明细永久不裁剪，导致 e2e 归档等待必然超时 | `apps/runner-agent`（`src/debugWorker.ts`、`src/stressProcessTree.ts`、`src/ledger.ts`）与 CI 失败证据归档（`.github/workflows/ci.yml`） | 不涉及前端；本次仅定位未改代码。详见下文第 20 条：一次身份读取失败被固化为 `observationUncertain=true`，该 execution 永久不可压缩 | 修语义会与 `ledger-compaction.test.ts` 保守断言冲突；或放宽 `e2e-server.test.ts` 的归档等待前提；或只加可观测性与 CI 失败证据归档 |

## 20. runner-agent 归档后账本明细永久不裁剪（已定位，未修）

现象：CI run 48560226611（head `d10c5b3`，attempt 2）在 `apps/runner-agent/tests/e2e-server.test.ts` 的 "keeps Linux stress reservations through controlled derating, cancellation, worker exit and lost report ACK" 失败，报 `Readiness not reached`；最后一次读到的账本 intent 为 `settled: true`、`archived: true`、无 `report`，但 `processes` 与 `processIntents` 三条明细仍在。与本次前端重做无关：`d10c5b3` 只动 `apps/desktop/**` 9 个文件，同一 attempt 桌面端 164 个测试文件全通过，runner-agent 不引用渲染层。

根因链：

1. `apps/runner-agent/src/debugWorker.ts:104`：子进程退出通知里 `readProcessIdentity` 一旦抛错，就把记录标成 `observationUncertain = true` 落账并直接返回，不重试（2026-10-29 `d2a7ab2` 引入，非近期回归）。
2. `apps/runner-agent/src/stressProcessTree.ts` 确认物理退出时用 `{ ...entry.record, exited: true }`，把该标记一并写进账本。
3. `apps/runner-agent/src/ledger.ts:22` 的 `exitedProcessSchema` 是 strict 且要求 `observationUncertain` 只能是 `false` 或缺省，于是这条「已退出但观测不确定」的记录永远过不了 `compactable()`（`ledger.ts:26`）。
4. 压缩只在 `archive()`、`acknowledge()` 与启动恢复的 `compact()` 触发，没有周期清扫，明细永久保留；`e2e-server.test.ts:314` 的 30 秒等待必然超时。
5. 观测仍按 3/3 complete 计入（`ledger.ts:145`），所以等待前那句报告断言照常通过，与 CI 现象吻合。

复现证据（本地 Docker，未跑全量门禁）：按 `scripts/pre-push-ci.ps1` 的搭法用 `Dockerfile.ci-gate` 与 `Dockerfile.agent` 起容器，候选包 `d10c5b3`，只跑该用例。自然跑 3 次全部通过（13.0–13.4 s）；随后只在容器内检出副本里让第一次子进程退出的身份读取抛错一次，重建代理镜像复跑即失败，报错与 CI 同构（仅 id 不同）。账本诊断的唯一阻塞项为 `record:<runId>/worker-1:observationUncertain=true`，该记录 `exited=true` 且 `observationUncertain=true`，`processObservation` 仍为 complete 3/3。证据文件：`local/e2e-repro/inject-iteration-1.log`、`local/e2e-repro/inject-ledger-1.json`（gitignored，本地保留）。

触发条件：取消路径 `cancelGraceMs=200`（`e2e-server.test.ts:102`）到点 `terminate()`（`supervisor.ts:216`），SIGKILL 后退出通知与 `/proc` 读取竞争；`readProcessIdentity` 在 Linux 上只把 ENOENT 与 ESRCH 当作已退出，其它错误（stat 解析失败、`/proc/<pid>/exe` 读取被拒等）都会抛，随即被固化成永久标记。`ledger-compaction.test.ts` 的 "unknown process exit" 用例明确要求这种记录不压缩，说明这是有意的保守语义；`docs/` 此前无相关记载。

修复方向（均超出前端重做范围，需单独授权，本次未实施）：

- 治本（语义）：物理退出已被 `confirmStressProcessTreeExited` 独立确认后清除 `observationUncertain`，或让 `recordDescendantExit` 在读取失败时重试而非永久固化；会与 `ledger-compaction.test.ts` 的保守断言冲突，属产品层决策。
- 治标（测试前提）：`archivedTree` 不再把「明细被裁剪」当作归档完成的必要条件（CI97 正是把它当验收条件），或超时后输出明确诊断。
- 可观测性：归档后不可压缩时把阻塞原因写入账本或日志。
- CI 证据：把 `local/f7b-t11/e2e-*` 与容器内 `execution-ledger.sqlite` 纳入失败归档（当前只上传 3 个文件、2079 字节）。

## 待主会话决策（非内核 / 后端改动）

- `RunsHistory.vue` 未被挂载：全仓只有测试引用它，`App.vue` 未引入；运行模块的实际入口是 `RunWorkbench` 的「任务记录」页签 → `LocalRunRecords`。本轮按「不改功能集合」的原则不新增挂载点，该组件的重做已保留但未接入。

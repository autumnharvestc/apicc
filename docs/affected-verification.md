# 变更影响分析与增量验证

日常入口为 `scripts/test-affected.ps1`。无 PowerShell 时可用 `node scripts/test-affected.mjs`，例如 `--base origin/main --explain`。从仓库根目录运行，先准备好工作区依赖、Java 和 Maven。脚本不会替你切换分支、提交或推送。

## 一批改动怎样验证

```powershell
# 在开始改动前记录已核实的起点。常规分支也可以省略 -Base，使用 origin/main。
$base = git rev-parse HEAD
pwsh -NoProfile -File scripts/test-affected.ps1 -Base $base -Explain
pwsh -NoProfile -File scripts/test-affected.ps1 -Base $base
# 需要补一条跨端验证时
pwsh -NoProfile -File scripts/test-affected.ps1 -Base $base -ExtraTest apps/desktop/tests/renderer/components/OnlineStressTrust.test.ts
# 推送前复查从同一基线起算的所有变化
pwsh -NoProfile -File scripts/test-affected.ps1 -Base $base -Fresh -Explain
```

- 省略 `-Base` 时对比与 `origin/main` 的共同祖先，先确认远端跟踪引用有效。浅克隆请显式传入可达的基线。传 `HEAD` 只看未提交内容，不能用于证明此前的提交已验证。
- `-Explain` 只收集本地 Git 信息、工具版本及验证计划。加 `-Json` 可从标准输出读取结构化计划或结果。PowerShell 直接调用脚本时可给 `-ExtraTest` 传字符串数组，Node 可重复传 `--extra`。
- Git 逐路径比较分支、暂存区、工作树和未跟踪文件，重命名按旧路径删除与新路径加入分别分析。部分暂存同一文件会阻断。被忽略的文件不属于验证对象。
- 只在同工作区、同分支、同共同祖先、上次 HEAD 仍是祖先、工具及配置指纹和历史索引一致时，复用成功批次的未变化部分。按内容比较，回退也算变更。配置、依赖锁文件、工具版本、进程路径、平台和关键环境变量参与判定。外部服务状态、手改依赖、未入库环境和时间相关变化无法由 Git 证明，必要时用 `-Fresh` 重新核查。
- 结果在 `local/affected/runs/<ID>.json` 和 `local/affected/latest.json`，包含选择理由、基线、实际命令、耗时、退出码和未执行清单。验证中途变更、失败及覆盖缺口均不推进基线。

| 结果 | 含义 |
| --- | --- |
| `passed` | 本次定向选择成功，仍需审核和远端 CI |
| `no-changes`、`docs-only`、`planned` | 未执行测试，不能报告通过 |
| `failed` 或异常退出 1 | 核对首个失败命令及尚未执行的项目 |
| `incomplete`、`blocked`、`changed-during-run` 或退出 2 | 核对 gaps、blocked、pending，补齐映射或重新评估 |

## 怎样选择

1. Desktop 的源码与测试都跑普通 TypeScript 和 Vue 两项检查。管理端 build 自带类型检查。插件、Core、Execution、协作运行时等按依赖顺序重建。Core 运行时及相关契约变更额外检查两个 Java Schema 和协作边界。Java 使用 Maven test-compile 和显式类名列表。
2. 直接修改的测试必选。分析 TypeScript、Vue script、脚本的相对导入、静态可解析的动态导入、类型引用和工作区包导出。Java 按类型名反查引用，结合同名候选。反向链是可能受影响的范围，包含聚合导出造成的间接关联。
3. `scripts/lib/affected/rules.mjs` 补充 IPC、环境、授权、压测、资产版本、同步、调度、公共界面、跨语言样例等关系。新增规则应有可执行路径及回归断言。类型检查、业务断言、实际界面验收各有用途。模板中的动态名称、反射、读文件和远程调用需要人工核对。
4. 缺映射会保留缺口，手动补跑不能自动消除缺口。将稳定映射补回规则，并检查改名和删除的测试是否有对应替代。基础设施、依赖锁等大范围变化需要另行评估。
5. 默认超过 40 个文件或 12 个 Java 类即停止。显式 `-Quick` 在超限时优先手动指定、直接修改、历史漏选和同名等候选，最多 16 个文件、其中最多 4 个 Java 类，保留其他项目并返回 2。上限是执行保护，不能据此判断覆盖充分。脚本不发起 Java 全套、全工作区测试、完整打包或部署门禁。

## 历史覆盖与 CI 反馈

Vitest 在隔离的测试文件结束时读取 V8 执行信息。采集的是文件级命中，包括模块初始化，无法证明某条断言覆盖了特定分支。只保存仓库相对路径、测试文件、提交、运行标识、Node 版本和状态，不保存请求、脚本或响应正文。采集盲区包括被回收的函数、子进程、Java 与外部服务。没有证据时仍按静态规则选择。每个测试保留最近三组不同命中集合，历史只追加候选。

本地通过的运行会更新 `local/affected/history.json`。Linux 包测试额外上传 `affected-<SHA>-<attempt>`，保留 14 天。下载后按提交分目录解压。CI 早期失败可能没有覆盖产物，可直接分析包含各任务 `.log` 的目录。

```powershell
# 查看一次 CI 记录，不写入索引
pwsh -NoProfile -File scripts/test-affected.ps1 -Feedback local/ci132-test.log -Explain
# 导入已解压的覆盖记录
pwsh -NoProfile -File scripts/test-affected.ps1 -Feedback local/ci-artifacts/affected
# 用与 CI 同一候选的本地成功报告对照失败日志
pwsh -NoProfile -File scripts/test-affected.ps1 -Feedback local/ci-logs -ReportId $reportId -Explain
# 审核后回填已确认的关联
pwsh -NoProfile -File scripts/test-affected.ps1 -Feedback local/ci-logs -ReportId $reportId -LinkSource packages/core/tests/helpers/stressReport.ts
```

- 反馈导入按提交核对。提交前的报告要求当前干净工作区已经是该 CI 提交，且相对原基线的内容摘要一致。PR 合并提交与分支 SHA 不同，不能混用。缺报告时可导入覆盖，但不推断漏选。
- 已选仍失败时检查运行环境、顺序、并发与测试本身。类型错误单列。对照报告确认漏选且仅有一个候选来源时，导入可追加该关联。多个候选需指定核实过的来源，避免把同批无关改动一并归因。反馈记录见 `local/affected/feedback.json`。持续有效的规则应提交入库供其他工作区复用。
- 本地历史与回填结果不替代原有 CI。不要通过删除断言、放宽校验、自动重写样例来消除差异。

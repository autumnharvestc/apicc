# 变更影响分析与增量验证

本页描述现行脚本。[开发效能与验证协作指引](development-efficiency.md)和[分批实施计划](archives/2026-12-development-efficiency/implementation-plan.md)分别说明日常操作和交付边界。本分支采用第二版增量报告。

日常入口为 `scripts/test-affected.ps1`。无 PowerShell 时可用 `node scripts/test-affected.mjs`，例如 `--base origin/main --explain`。从仓库根目录运行，先准备好工作区依赖、Java 和 Maven。脚本不会替你切换分支、提交或推送。

## 开发与交付双基线

2026-12-26 起，[双基线](archives/2026-12-development-efficiency/dual-baseline/requirements.md)取代以最近修复提交决定推送范围的方式。

- **开发增量**按本批固定的 `-Base` 计算。同批已验证的变化可使用本树检查点。省略起点优先用已核实的交付提交，无记录才用与 `origin/main` 的共同祖先。
- **交付全增量**由 `-AllAffected` 触发。GitHub 工作分支强制使用最后核实的成功推送 SHA，手填更早或更晚的 `-Base` 都不能替换它。更早的起点也可能掩盖一次回退。按该提交到当前候选的净变化重算影响范围，并加入区间内已导入的失败复验与显式追加。全增量覆盖全部受影响项，仓库全量仍须另获授权。
- **核实远端**。开工及交付前执行 `node scripts/affected-baseline.mjs --sync`。仅此操作查询 GitHub Actions，可通过当前进程的 `GH_TOKEN` 访问。不得将凭据写进参数、日志或仓库。脚本要求完整历史、同一 GitHub origin 读写地址、同一仓库及分支的 CI 推送、可达提交、工作流和五项作业全部完成成功。首次无同分支成功记录时仅可继承可达的成功 main，此后等待本分支成功。无可信起点则阻断。失败、取消、运行中、核实不全、送达或本地成功均不会推进。遇到网络故障、变基或来源不符，保留原记录，核实前不交付。
- **检查与恢复**。不加参数只读当前记录。记录与失败标记按仓库、分支保存在 Git 公共目录的 `local/affected/lineage`，供同仓工作树核对。独立克隆重新同步，历史失败需重新导入。预览和测试离线读取，不自行推进。开发与交付快照分开，计划查看 `scope`、`base`、`deliveryBaseline`、`requiredRetests`，后者包含已确认仍需覆盖的文件，`ciFailures` 只列尚未确认的文件。交付核对会拒绝仅开发报告、基线漂移或过期凭证。无 GitHub 远端的隔离测试仓库保留显式起点模式。
- 分离 HEAD 仅允许开发检查。旧版反馈未标注分支，换树前先在原树和原分支同步，按可达提交保守补入复验。新版同时区分分支与提交，同一提交出现在其他分支不会自动带入该分支独有的失败清单。

## 一批改动怎样验证

```powershell
# 在开发开始前记录起点，后续命令沿用该值
node scripts/affected-baseline.mjs --sync
if ($LASTEXITCODE) { throw '先核实交付历史' }
$base = git rev-parse HEAD
if ($LASTEXITCODE -or !$base) { throw '缺少可信基线' }
$options = @{ Base = $base }
# 如需手工必验，预览前启用下一行并明确所有路径。后续沿用同一组参数。
# $options.ExtraTest = @('apps/desktop/tests/renderer/components/OnlineStressTrust.test.ts')
& ./scripts/test-affected.ps1 @options -Explain
# 人工核对范围、依赖和缺口后再执行
& ./scripts/test-affected.ps1 @options
# 推送前仍携带本轮追加项，按远端已核实起点重算
node scripts/affected-baseline.mjs --sync
if ($LASTEXITCODE) { throw '交付基线未核实' }
& ./scripts/test-affected.ps1 @options -AllAffected -Explain
& ./scripts/test-affected.ps1 @options -AllAffected
```

- 日常开发固定开工前的值，后续不要在新提交上重新取值。传 `HEAD` 只看未提交内容，不能用于证明此前的提交已验证。
- `-Explain` 只收集本地 Git 信息、工具版本及验证计划。加 `-Json` 可从标准输出读取结构化计划或结果。PowerShell 直接调用脚本时可给 `-ExtraTest` 传字符串数组，Node 可重复传 `--extra`。
- Git 逐路径比较分支、暂存区、工作树和未跟踪文件，重命名按旧路径删除与新路径加入分别分析。部分暂存同一文件会阻断。被忽略的文件不直接选测，受支持的隔离命令还会核对已安装依赖和制品。
- 普通差量只在同工作区、同分支、同共同祖先、上次 HEAD 仍是祖先、工具及配置指纹和历史索引一致时，复用成功批次的未变化部分。按内容比较，回退也算变更。配置、依赖锁文件、工具版本、进程路径、平台和关键环境变量参与判定。外部服务状态、手改依赖、未入库环境和时间相关变化无法由 Git 证明，必要时用 `-Fresh` 重新核查。
- 结果在 `local/affected/runs/<ID>.json` 。先核本次退出状态及运行号，未发布的请求可能没有报告或未更新 `local/affected/latest.json`，禁止将上次成功当作本次结果。报告包含选择理由、基线、实际命令、耗时、退出码和未执行清单。验证中途变更、失败及覆盖缺口均不推进基线。

| 结果 | 含义 |
| --- | --- |
| `passed` | 本次定向选择成功，仍需审核和远端 CI |
| `covered` | 完整增量里有可核验的原始实跑，区分本次补跑和已覆盖 |
| `joined` | 等待中的普通请求已合流，按原运行号核对 |
| `superseded`、`cancelled`、`timed-out` | 被替代、取消或等待超时，不能作为成功记录 |
| `no-changes`、`docs-only`、`planned` | 未执行测试，不能报告通过 |
| `failed` 或异常退出 1 | 核对首个失败命令及尚未执行的项目 |
| `incomplete`、`blocked`、`changed-during-run` 或退出 2 | 核对 gaps、blocked、pending，补齐映射或重新评估 |

## 怎样选择

1. Desktop 的源码与测试都跑普通 TypeScript 和 Vue 两项检查。管理端 build 自带类型检查。插件、Core、Execution、协作运行时等按依赖顺序重建。Core 运行时及相关契约变更额外检查两个 Java Schema 和协作边界。Java 使用 Maven test-compile 和显式类名列表。
2. 直接修改的测试必入候选。分析 TypeScript、Vue script、脚本的相对导入、静态可解析的动态导入、类型引用和工作区包导出。Java 按类型名反查引用，结合同名候选。反向链是可能受影响的范围，包含聚合导出造成的间接关联。
3. `scripts/lib/affected/rules.mjs` 补充 IPC、环境、授权、压测、资产版本、同步、调度、公共界面、跨语言样例等关系。新增规则应有可执行路径及回归断言。类型检查、业务断言、实际界面验收各有用途。模板中的动态名称、反射、读文件和远程调用需要人工核对。
4. 缺映射会保留缺口，手动补跑不能自动消除缺口。将稳定映射补回规则，并检查改名和删除的测试是否有对应替代。基础设施、依赖锁等大范围变化需要另行评估。
5. 默认将超出 40 个文件或 12 个 Java 类的候选继续分批，执行至全部完成或出现阻断。显式 `-Quick` 在超限时依次优先手动指定、本次 CI 失败复验、关键业务规则、已核实的历史 CI 反馈、页面交互、直接修改和同名等候选。最多执行 16 个文件，其中最多 4 个 Java 类，其他项目列入 `pending` 并返回 2。若手工指定、本次 CI 失败复验、关键业务规则或历史 CI 优先项被上限挤出，脚本会在清单末尾单独提示，报告的 `deferredPriorities` 列出这些文件。逐项检查待验证清单，尤其是这些优先项和本批修改过的测试。脚本不发起 Java 全套、全工作区测试、完整打包或部署门禁。
6. 响应栏与项目控制台影响本地和在线两个页面，关键交互由显式规则覆盖。其他 Vue 变更会在直接依赖和经过一层 Vue 宿主的测试中，按交互测试与组件共用的静态 `data-testid` 数量，最多提前两个文件。此启发式只改变超限时的顺序，动态选择器和间接封装仍需人工核对。

## 磁盘繁忙时的执行次序

当并发的真实文件读写使多个测试挤占同一磁盘时，可在运行增量脚本的当前进程设置 `$env:APICC_AFFECTED_VITEST_WORKERS = '1'`，让每个 Vitest 批次一次执行一个测试文件。默认上限仍为两个工作进程。父进程的 `VITEST_MAX_WORKERS=1` 也会保留，其他值不提升上限。增量缓存区分两种并发度。此设置不改变候选文件、逐项断言、超时或覆盖核对，也不修改用例自身启动的压测进程数。报告中另记此次选择，验证结束后可用 `Remove-Item Env:APICC_AFFECTED_VITEST_WORKERS` 清除。

## 完整执行增量候选

当多个修复相互影响或 CI 连续失败时，先在固定基线上用 `-AllAffected -Explain` 核对候选和必要环境，再用相同参数去掉 `-Explain` 执行。Node 入口对应 `--all-affected`。这个选项重算完整选择范围，按整条命令核证已有实跑，保留历史命中、失败复验和 `-ExtraTest`，与 `-Quick`、`-Feedback` 互斥。开发中可用快速核查优先发现问题。遇到超限、待验或涉及跨批交付时，必须回到同一基线执行完整增量，不能把快速报告当作交付结论。

同一报告按包列出明确的文件或类名，每条命令最多 40 个文件或 12 个 Java 类。独立测试批次返回 1 时保留失败并继续其他批次。构建、准备工作失败，或进程无法启动、被中断、异常退出时停止。报告中 `failedChecks`、`notRunChecks` 按从 1 开始的命令序号区分失败和未尝试。它们与快速核查未入选的 `pending` 分开。任一失败均不会更新成功基线。只有全部命令成功、无缺口或待验、候选未变才能标为通过。增量仍禁止整套 Java、全工作区测试及拆分等价全量，条件跳过和远端 CI 单独记录。

选中桌面在线执行测试、运行代理的 `e2e-server.test.ts` 或 `f7f-acceptance.test.ts` 时，先执行一次 `pnpm -C apps/desktop build:electron`。这些用例启动独立子进程，直接加载 `dist-electron`。两个代理用例各用独立批次，按顺序启动各自的 Maven、Java 服务和桌面探针。前者使用本轮 Docker 镜像，后者还会构建协作运行时和分享查看器，并使用本机代理。

受影响的定时任务与 CLI 真实代理验收各用独立批次。使用 JDK 21、Docker、当前源码构建的代理镜像和本轮专用 Maven 目录中的 JAR。仅在宿主与容器都可达的测试网络运行，Windows 上默认主机名过期时可在测试进程指定 `APICC_RUNNER_E2E_HOST`。不复用手动会话，不等待 UI，也不把手动恢复场景记作通过。私有证据保留在忽略的 `local/affected/acceptance/`。如果一次检查失败，按报告序号回查失败或未尝试批次，连同修复实际影响面复验并记录报告对应关系，不修改原报告。

部署配置默认阻断。先核对 `-AllAffected -Explain` 列出的变更，逐文件检查管理员引导、会话和依赖，记录差异、验证依据及限制，再显式传入 `-ReviewedInfrastructure <摘要>` 重新预览并执行。摘要只绑定本次基线及受支持的配置路径和内容，不可自动从预览传给执行命令。仅支持服务端 POM、application.yml、部署环境样例、Compose 和 K8s Secret 模板。改动、删除、增加文件或基线变化后重新复核。一般锁文件、镜像构建文件等仍阻断。插件 SDK 首次声明已有的 semver 直接依赖时，只有精确固定为旧锁内已有版本、原解析与完整性信息全部不变、除该导入项外锁文件逐行一致，才允许单独人工复核。核对原、新清单、已解析版本与离线冻结安装，摘要同时绑定 SDK 清单、锁文件和基线。仍须显式提供摘要，执行 SDK 契约与仓库外真实安装。无法读取旧版、引入新解析或修改其他依赖树均不适用。工具核对模板和配置，按涉及的文件调用 Compose 解析、Maven 编译和身份回归。未实际部署时不得声称部署通过。

服务就绪、首次登录与压测控制消息的跨进程规则会选中真实代理联测。需要 Docker 和 JDK 21。脚本用当前工作树构建隔离标签的 Linux 代理镜像，测试自行构建服务端 JAR，不复用手验镜像或旧 JAR。Windows 若 `host.docker.internal` 指向旧地址，先用临时服务确认容器和本机均可访问，再为当前进程设置 `APICC_RUNNER_E2E_HOST`，不要将机器地址写入仓库。

## 历史覆盖与 CI 反馈

Vitest 在隔离的测试文件结束时读取 V8 执行信息。采集的是文件级命中，包括模块初始化，无法证明某条断言覆盖了特定分支。只保存仓库相对路径、测试文件、提交、运行标识、Node 版本和状态，不保存请求、脚本或响应正文。采集盲区包括被回收的函数、子进程、Java 与外部服务。没有证据时仍按静态规则选择。每个测试保留最近三组不同命中集合，历史只追加候选。

本地通过的运行会更新 `local/affected/history.json`。Linux 包测试额外上传 `affected-<SHA>-<attempt>`，保留 14 天。下载后按提交分目录解压。CI 早期失败可能没有覆盖产物，可直接分析包含各任务 `.log` 或 GitHub Actions 原始 `.txt` 日志的目录。

```powershell
# 查看一次 CI 记录，不写入索引
pwsh -NoProfile -File scripts/test-affected.ps1 -Feedback local/ci132-test.log -Explain
# 导入已解压的覆盖记录
pwsh -NoProfile -File scripts/test-affected.ps1 -Feedback local/ci-artifacts/affected
# 用与 CI 同一候选的成功报告或符合下述条件的快速核查报告对照失败日志
pwsh -NoProfile -File scripts/test-affected.ps1 -Feedback local/ci-logs -ReportId $reportId -Explain
# 审核后回填已确认的关联
pwsh -NoProfile -File scripts/test-affected.ps1 -Feedback local/ci-logs -ReportId $reportId -LinkSource packages/core/tests/helpers/stressReport.ts
```

- 反馈导入按提交核对。提交前的报告要求当前干净工作区已经是该 CI 提交，且相对原基线的内容摘要一致。PR 合并提交与分支 SHA 不同，不能混用。缺报告时可导入覆盖，但不推断漏选。
- 允许对照仅因 `-Quick` 上限而 `incomplete` 的报告。候选数量和未执行清单须符合选测上限，所选命令、参数与逐步结果须完整匹配且全部成功。预览、执行中断、检测到文件变化、其他覆盖缺口和阻断均不能用于归因。反馈命令返回 0 只表示证据处理成功，原报告仍不完整，不能推进基线。
- 从 CI139 修复版起，快速核查也比较执行前后的工作区快照。旧版快速核查缺少结束快照，对照历史报告可核查当时的选择和执行记录，无法追溯证明执行期间文件没有变化。
- `selected` 包含沿用后失败，扣除 `reusedFailures` 才是本次已执行仍失败，检查运行环境、顺序、并发与测试本身。`pending` 表示已列入候选但未执行，核查排序并记录优先项。`omitted` 表示漏选，补充关联。类型错误单列。仅有一个候选来源时可自动关联，多个候选需通过 `-LinkSource` 指明已核实的来源。反馈记录见 `local/affected/feedback.json`。持续有效的规则应提交入库供其他工作区复用。
- 对照成功后，工具按提交在本机记录失败的测试文件。开发增量在当前 HEAD 或开发基线与该 CI 提交相同且有代码或测试变动时，交付增量在交付起点之后至当前提交的所有已对照记录中，加入“CI 失败复验”，包括上次已跑仍失败、待验证和未选中的文件。多次导入同一提交时取并集，复验清单变化会使原有缓存失效。测试删除或改名会留下覆盖缺口。预览不执行，未对照报告的日志不充当已核实记录。交付时即使净变化为空或只剩文档，也保留区间内的复验。记录会跨提交和本地成功保留，直至相应提交进入成功区间。
- 未选中只说明当时的验证范围没有覆盖该测试。即使没有可确认的源码关联，核实过提交的失败项仍会进入复验，反馈命令仍按未完成归因返回 2。避免将无关文件传给 `-LinkSource`。对附件、取消等时序问题，应控制事件顺序复现，并核对完整收件与中断路径，不能靠延时或自动重试掩盖失败。
- 本地历史与回填结果不替代原有 CI。不要通过删除断言、放宽校验、自动重写样例来消除差异。

## 第二版证明与复核

固定开工基线，预览与执行根目录、参数、运行环境保持一致。普通增量只看可信同树快照之后的变化。完整增量重新计算全部必验项，自动对账已实跑且可证明等价的命令。推送前再核对同一基线的完整计划，无需主动指定 `-Fresh`。提交后仍须确认实际 HEAD、工作树清洁度和范围。提交钩子改写、移动的基线、安装内容、环境、历史和新增失败都可能改变决定。

| 情况 | 如何操作与判断 |
| --- | --- |
| PowerShell | `pwsh -NoProfile -File scripts/test-affected.ps1 -Base <固定提交> -AllAffected -Explain`。核对后去掉 `-Explain`，保留其余参数 |
| Node | `node scripts/test-affected.mjs --base <固定提交> --all-affected --explain`。数组选项重复传值。用 `--json` 时仅标准输出承接 JSON |
| 显式借用已完成工作树 | 在 PowerShell 中调用 `& ./scripts/test-affected.ps1 -Base $base -AllAffected -SourceRun @($a,$b) -Explain`，Node 用 `--source-run <UUID>`。仅同仓库登记树的干净来源。重复、无归属、路径、外部 URL、Quick、Fresh 和反馈组合拒绝。原始执行逐行核实，默认仅沿用本树已经核实的材料 |
| 调度 | `-WaitSeconds` 与 `--wait-seconds` 为排队时限，默认 7200 秒。重任务跨克隆互斥。仅本交付链可用 `-Supersede` 或 `--supersede` 指定旧 ID，不能与预览、反馈同用。等待期间取消只撤出本请求。执行中待当前命令退出，不派发余项 |
| 异常处理 | 记录运行号、进程及子进程、时间、资源、清理结果。登记损坏、占用者身份不明或子进程未决时停止后续发放。先由主机维护者核对进程树、端口与容器，停止受影响任务，保留记录，确认清理后再恢复队列。不能按心跳过期直接抢占 |
| 强制回退 | 对怀疑错误的来源暂停使用，原基线预览和实跑均传 `-AllAffected -Fresh`，Node 对应 `--all-affected --fresh`。保留原件，复核依赖与关联报告，补回归并独审后才能恢复。调度故障时由整合人手工串行，保持相同必验范围 |

### 怎样读报告

- `local/affected/runs/<id>.json` 是运行事实，`latest.json` 是最近一次可发布的摘要入口。核对 `candidate`、`proofPlan`、`initialDecisions`、`decisions`、`results`、`reusedChecks`、`sources`、`failedChecks`、`notRunChecks`、`skipped`、`pending` 和 `gaps`。人读序号从 1 起，行内 index 从 0 起。
- `initialDecisions` 中的 `pending` 表示尚待核对前置产物。前置已实跑但没有可核证制品时，后继转为 `execute`，不能据此签发可复用输入。实际是否执行、是否成功分别核对 `results` 和退出状态。早期 V2 混合计划可能留下过时的待定决策，回读时按同一序号和命令标识核对实跑记录，保留原件。顶层 `pending` 另指快速核查尚未选入的文件。
- `passed` 表示本次选中检查实际通过，仅 `coverageComplete=true` 表示完整增量。混合或全部抵扣为 `covered`，必须列原运行及新实跑数量。`joined` 还要看原报告。预览、无变更、纯文档、Quick、失败、覆盖不完整、中断或被替代都不能替代交付证明。失败返回 1，已知阻断和未覆盖返回 2。
- 只抵扣可隔离、语义完整的命令，按正式登记的 Node 脚本和少量纯 Vitest、构建与类型检查适配。混合计划出现未登记路径时整轮保守实跑。工作区安装按实际文件复制，拒绝不明链接和外部写入。生产者制品缺失则补建，后继等到实际内容可比再决定。Java、Docker、外部服务和真实进程用例不能据本工具跳过。镜像构建 ID 与消费前标签再次核对。环境 PATH 等变化可能降低命中。
- `proofs/v1` 保存每次完成清单和独立的必要材料。共同 Git 目录内部 `local/affected/lineage` 只登记仓库内的代次与引用，无权授予新来源。源树回收后凭证和失效索引仍需完整。执行前置检查中，真实失败、异常中断、CI 事件均可撤销借用。回收需先停止相关工作，调用 `receipts.mjs` 的 `retire(home, ids)` 预览，人工核实无引用后才能显式隔离，诊断仍保留。不自动删除旧数据。
- 远端比对函数 `delivery(root,id,{remote,branch,expected,after})` 只作交付核实，要求原远端精确 SHA，新分支传 null。只在获准交付时调用，执行前看 ready，送达后以 after 核对 delivered。CI 未知和本机定向结果分开。发现 CI 失败时仍按上节导入同一候选，`reusedFailures` 与 `origins` 单列沿用后失败及实际来源。

回退旧版前先确认新旧进程均已退出。旧版不维护共享索引，失败和 CI 事件不会自动撤销新版凭证，须暂停引用。重新启用新版前核对期间失败，去掉来源参数，按原始基线和所有追加项做完整增量强制预览和实跑。人工串行只能协助排队，不替代完整证据。

## 分级回退

两端均接受 `-ReusePolicy` 或 `--reuse-policy`。进程环境变量 `APICC_AFFECTED_REUSE` 可以预先收紧，命令行只允许等同或更严格的等级。交付核对也使用同名环境变量和 Node 参数。该开关与可选统计完全分离。

| 等级 | 适用情况 | 保留的行为 |
| --- | --- | --- |
| normal | 默认 | 本树核证，跨树必须明确指定 ID；已确认的间接引用继续追溯 |
| local | 跨树证据有疑点 | 拒绝外来来源和间接依赖外来来源的差量快照，只核本树 |
| candidate | 命令闭包或分项有疑点 | 普通验证重新选择；完整增量仅允许本树整份候选、清单和单个原运行完全匹配，缺一项就实跑 |
| off | 发现错误沿用或失效记录异常 | 禁用快照、合流和证明抵扣，保留原基线、必验清单、失败屏障及调度。完整增量仍须显式指定 |

发现漏验或错误沿用时先保存有问题的运行号、最早来源、输入范围与当前 CI。按影响收紧，必要时直接 off。此前获准的目标规则不变。不要删除证据、切换基线或以 Quick 冒充补验。修复后按原固定起点、全部追加用例和有效基础设施复核参数执行 `-AllAffected -Fresh -Explain` 及 `-AllAffected -Fresh`。对照独立预期和命令结果，核对同类路径、失效传播及交付目标。由独审确认后才逐层恢复。若只是跨树能力异常，不必放弃经确认的本树证据。异常时保留未验证或已阻断结论。

# 压测、定时任务和通知 · 源码审查依据

[集中清单](README.md) · [逐项路径](coverage.md) · [后续实机结果](verification.md)

2026-12-27，`5ca09483`。下文保留第一步源码审查的局部结论和反例设计。优先级、关联项合并和后续实测以集中清单为准。代码编号对应清单中同字母前缀与数字，交付包路径为包内相对位置。

审查 `ef7eec1c..5ca09483` 交付候选的现有行为。按 `cases.md` 的 27 条操作核对调用链，具体路径见 `coverage.md`。未复用既有结论作本次实测，未执行程序、测试、模型或网络请求。以下按源码成立的分支、条件推断和待验现象分别记录。编号为专项临时标识，未改动原 RA-01 至 RA-36 或 U 系列。严重性是发布建议，未判断每项最初引入版本。

**建议暂不关闭对应验收项。** 优先确认 ST03 续排和 ST04 旧快照的授权信息，再查 ST06 取消证据。未发现仅点击“设为基线”就重发业务请求的路径。ST01 影响结果解读，ST02 影响事后追溯。尚未实测实际出站、UI 布局或归档结果。没有证据可以把以下项目描述为已发生越权、误发、真实数据损失或重复调度事故。

### ST01　P2　固定当前压测记录后立即出现自比较

**已确认，3.5、P3、4.4。** 本地任务记录 `apps/desktop/src/renderer/src/components/LocalRunRecords.vue:190–193,305–310` 将所选文件设为基线，监听器直接用它和所选文件比较。测试页 `apps/desktop/src/renderer/src/components/StressPanel.vue:372–374` 把当前文件也列入候选，`apps/desktop/src/renderer/src/stores/stress.ts:439–455` 只判两个文件都有值。主进程 `apps/desktop/src/main/ipc.ts:1051–1060` 读取同一作用域内的两份入参并允许相同文件。在线 `apps/desktop/src/renderer/src/components/online/OnlineExecutionPanel.vue:105–133,437–440,488–493` 复制当前报告，随即和当前报告计算并导出。`packages/execution/src/client/stressComparison.ts:13–27` 额外核执行器、运行时及资源，也未排除同次运行。

`packages/core/src/stress/compare.ts:14–17,32–65` 比较配置和完整性，未检查两边的 runId。环境指纹存在、资料齐全的同一份 V2 报告可被 Core 判为直接可比。已有值的绝对差为 0，非零分母的相对差也为 0，零分母与缺值的相对差为不可计算。`packages/core/src/stress/html.ts:101–109` 对本地缺少执行元数据另有保守提示，仍会显示同一次的数值。在线 AI `apps/desktop/src/renderer/src/components/online/OnlineExecutionPanel.vue:202–212` 已排除相同运行。`apps/desktop/src/renderer/src/components/StressReportView.vue:62–70`、`apps/desktop/src/renderer/src/stores/ai.ts:525–546`、`apps/desktop/src/main/ai/sources.ts:139–147` 和 `packages/core/src/ai/analysis.ts:185–192` 的本地分支可把满足比较条件的同一份报告作为两侧输入。仅核到准备逻辑，未调用模型。这里讨论同一身份，区别于 RA-21 的不可比报告。

**复验与建议。** 只有一次完整结果时，在本地两个入口、在线本机和代理记录分别固定，尚未切换就观察对比区、导出和分析预览。再选不同执行、切回原记录，核固定项仍在，历史和收件都不增加。保留设基线功能，当前项即基线时展示“已固定，选择另一次运行比较”，不生成差值、对比文件或双报告分析。按作用域与可信运行标识判断，文件名可作本地旧版兜底。同配置不同运行应能比较。`apps/desktop/tests/renderer/components/stressWorkbench.test.ts:201–211` 与 `apps/desktop/tests/renderer/components/OnlineStressPanel.test.ts:343–355` 侧重两个不同对象，需补充未切换就导出和切回原记录。

### ST02　P2　比较结果导出后不能辨认选中的基线

**已确认，3.5、P3、4.4。** 使用两份不同报告也有此缺口。`packages/core/src/stress/compare.ts:4–10,62–65` 的返回只含指标、差异与说明。`apps/desktop/src/main/ipc.ts:1055–1060` 导出当前报告和比较对象，未加入基线的运行号、时刻或文件标识。在线 `apps/desktop/src/renderer/src/components/online/OnlineExecutionPanel.vue:120–133,488–493` 持有基线副本和引用，但对比区只写“基线”，导出也只交当前报告及比较结果。`packages/core/src/stress/html.ts:101–109,284–288` 在配置区能核当前 runId，对比表只有数值，无法从文件唯一指回基线。`apps/desktop/src/renderer/src/components/LocalRunRecords.vue:305–310` 虽写出基线文件名，只显示基线值到当前值，缺少绝对和相对差列，零分母的“不可计算”也无对应列。`apps/desktop/src/renderer/src/components/StressPanel.vue:389` 与 `apps/desktop/src/renderer/src/components/online/OnlineExecutionPanel.vue:493` 则都有对应列。

**复验与建议。** 用同计划的 A、B、C 三份不同结果，分别固定 A、B 对比 C，令 A、B 至少有相同的计数和零错误率。独立打开两份 HTML，不借助外部截图核对两侧运行号、时间、位置和不可计算项。在线、本地及离线各展示两侧的最小标识和时间，在线额外标执行位置。提供中英文差值列，保留缺值与真实零的区别。无需把基线正文嵌入文件。

### ST03　P1 待实机确认　一次性计划显示已结束，另存未来时刻可直接续排

**分支已确认，实际第二次出站待验，4.5。** `server/src/main/java/com/autumnharvestc/server/execution/scheduling/ScheduleOccurrenceService.java:91–101` 和 `server/src/main/java/com/autumnharvestc/server/execution/scheduling/ScheduleOccurrenceRepo.java:54` 推进到期水位及下一时刻，未同时取消 enabled。`apps/desktop/src/renderer/src/components/online/OnlineSchedulesPanel.vue:159–163,302` 见一次性已消费并无下次即显示已结束。启用确认仅出现在 enabled 为假时，见同文件第 68–71、369–372、402–404 行。改未来时间点“保存设置”时第 238–242、268–276 行只附变更字段。`apps/desktop/src/renderer/src/stores/onlineSchedules.ts:215–229` 按原版本发更新，`server/src/main/java/com/autumnharvestc/server/execution/scheduling/ScheduleService.java:50–70` 保留原 enabled，重算下一次。`server/src/main/java/com/autumnharvestc/server/execution/scheduling/ScheduleRuleCalculator.java:27–34` 在时刻晚于水位时给出候选，`server/src/main/java/com/autumnharvestc/server/execution/scheduling/ScheduleRepo.java:42–45` 持久化。符合权限和执行条件时，新时刻可以进入下一轮调度。旧时刻的防重水位仍在。

同一分支允许对已过期且尚未消费的一次任务提交启用，计算结果可以是 enabled 为真而 next 为空。页面预览有“无后续时间”，但第 68–71 行启用条件不看候选是否存在。未消费与已消费需分别观察。此项与 RA-08 的删除后额度、残留任务无关。

**复验与建议。** 仅在隔离工作流、模拟服务及可清理的临时计划中，记录首次触发的版本、enabled、next、上次时刻、任务与收件数。结束后只改未来 UTC 并保存，不点启用，确认界面是否明确提示将再次运行，核新增 occurrence。另建一个时间已过的暂停计划，预览后点击启用，核状态和零收件。建议给已结束的一次计划独立续排确认，或先保存为暂停。若仍沿用启用状态，保存前应明确展示下一次生效时间和出站风险。无可执行时刻的启用应给可操作反馈。不要在刚领取时直接把 enabled 清零，须保留合法在途提交的约束。

### ST04　P1 风险　调度启用摘要可能让人把当前环境误认为执行快照

**已确认数据来源，误判与出站差异待验，4.5。** `apps/desktop/src/renderer/src/components/online/OnlineSchedulesPanel.vue:57–69` 按旧计划的工作流、环境 ID 从当前项目解析名称，135–146 比的是表单选择、输入和材料，未核同 ID 下环境地址变化。357–370 的摘要标明“当前名称”，并有固定快照提示，快照版本和摘要指纹另可展开。确认区未展示旧快照当时的环境名称或目标来源。`apps/desktop/src/renderer/src/i18n/zh-CN.json:362,2793` 提示用户计划按固定快照执行。`server/src/main/java/com/autumnharvestc/server/execution/scheduling/ScheduleService.java:59–60` 和 `server/src/main/java/com/autumnharvestc/server/execution/scheduling/SchedulePreparationService.java:29–36` 重新验证的是原 snapshotId。`server/src/main/java/com/autumnharvestc/server/execution/assets/ExecutionSnapshotService.java:33–39` 复核最新权限后返回指定快照。`server/src/main/java/com/autumnharvestc/server/execution/scheduling/ScheduledJobSubmission.java:13–18` 仍以原快照和环境 ID 组装任务。

**复验与建议。** 以仅从环境取基础地址的工作流建立暂停计划，保存合成地址 A 和版本。保留环境 ID，先后改名称及基础地址到另一隔离地址 B，保存项目但不刷新计划快照。对照摘要、风险勾选、快照版本和实际 A/B 收件。再主动刷新并比较差异后运行。这里的设计本来就要求按固定快照执行，风险在启用前不能直观识别旧目标。建议摘要区分执行时快照与当前项目，显示脱敏来源及生效环境，动态来源标为运行时核验。可保留旧计划，不应静默切换到最新定义。

### ST05　P2　新增通知将旧条目挤到下一页时，返回可能误报不可用

**已确认分页边界，4.6。** `apps/desktop/src/renderer/src/components/online/OnlineNotificationsPanel.vue:19–34` 保存事件号、滚动位置和已经加载的页数。58–83 返回时先重读第一页，仅补到原页数，未找到 ID 就清空位置并报不可用。`apps/desktop/src/renderer/src/stores/onlineSchedules.ts:173–183` 每次读取 25 项。`server/src/main/java/com/autumnharvestc/server/execution/notifications/NotificationEventRepo.java:39` 依 ID 倒序，`server/src/main/java/com/autumnharvestc/server/execution/notifications/NotificationEventService.java:64–69` 对当前可读范围返回游标。`apps/desktop/src/renderer/src/components/online/OnlineRunRecordsHost.vue:222–252,281–292` 正确保留来源，仍受前述页数限制。

**复验与建议。** 只加载第一页，选第 25 条跳到计划。在返回前同工作区新增 1 条可读通知，第 25 条会移到下一页。顶栏返回，随后手工翻页核原事件是否仍可读。再测跨页多条、已无权及确实被清理。建议按来源事件 ID 定位，或在权限允许时按游标读到目标、越过其序位或无下一页。保留原有防重复游标和异步失效检查。查询错误、尚未加载和实际不可用分开提示。

### ST06　P1 待复验　在线本机压测取消时已返回的部分报告可能丢失，列表先呈未确认

**已确认处理差异，P6。** `apps/desktop/src/renderer/src/components/online/OnlineStressPanel.vue:187–204,273` 将本机停止交给 cancelLocal。`apps/desktop/src/main/online/execution.ts:418–431` 设置取消并可返回终态回执。`apps/desktop/src/main/online/stressChild.ts:82–93` 和 `apps/desktop/src/main/online/stressProcess.ts:68–90` 允许子进程在宽限期返回结果。`packages/core/src/stress/metrics.ts:277,297,324` 可生成中止结论。即使获得结构化中止报告，`apps/desktop/src/main/online/execution.ts:86,185–201` 在结果返回后执行 checkAlive，取消信号会令其抛错，只留下 cancelled 和已启动时的 uncertain 执行事实。`apps/desktop/src/renderer/src/stores/onlineExecution.ts:862–879,893–905,1148–1154` 只对工作流与调试应用取消回执，压测被放入待核实集合。`apps/desktop/src/renderer/src/components/online/OnlineRunRecordsHost.vue:114–126,143–160` 未取得结果或回执时列表先用不确定状态，先选中再结束才有自动恢复分支。`apps/desktop/src/renderer/src/stores/onlineExecution.ts:907–913,932–944` 选详情后可读回取消结论，执行事实仍可能不确定。

**复验与建议。** 在线本机慢请求设置 1 VU、并发 1、限 2 轮。第一轮确认已收件后从测试页停止，分别核页内反馈、首次打开列表、打开详情、返回列表与再次启动警告。再从已打开的任务详情停止、准备期取消、超宽限强退各做对照。记录已发请求、第二轮零新增、终态、进程退出及可用的部分报告。建议保留经身份核对的部分统计，并立即把同一运行的取消回执同步到列表。取消结论和是否实际发出都须独立记录，无证据的强退保留不确定。`apps/desktop/tests/renderer/stores/onlineExecution.test.ts:301–314` 和 `apps/desktop/tests/renderer/components/OnlineNotificationsPanel.test.ts:77–93` 覆盖用例或工作流取消，不能替代压测从测试页发起、先停后打开记录的路径。

### ST07　P2　重启后代理归档可查，计划回链依赖本次桌面会话

**已确认入口差异，S5、4.4、4.7。** `apps/desktop/src/renderer/src/stores/onlineExecution.ts:77,326,825–839` 把 stressPlanId 和版本放在本次会话提交记录中，最多保留 100 条。提交代理的是执行方案。`apps/desktop/src/renderer/src/components/online/OnlineStressPanel.vue:156–161,328–331,363–366` 依赖会话记录按计划 ID 显示或回到计划。`apps/desktop/src/renderer/src/components/online/OnlineRunRecordsHost.vue:91–108,128–142,333–335` 依赖该回执显示“返回计划”。`apps/desktop/src/renderer/src/execution/recordFacts.ts:52–56,110–127` 能在快照一致且唯一匹配时找名称，未重建计划 ID。服务端独立保留任务和报告，仍可从任务记录打开。此项关注在线重启会话消失，区别于 RA-20 本地归属。

**复验与建议。** 在代理任务提交后记下计划和作业标识，完全退出客户端并重开。核“运行→任务记录”能否查到归档、是否有回链、“测试→压测计划→报告”是否为空，再对照同配置不同名、项目版本已改和试跑记录。按可信的保存计划标识和快照版本持久关联。无法证明来源时明确提示仅列本次会话，并提供去任务记录查历史的入口，避免用配置相似性猜测归属。

### ST08　P2　报告中的计划迭代计数不能替代最大迭代配置

**已确认，3.5、P3。** `apps/desktop/src/renderer/src/components/StressReportView.vue:340–355,375–376,399–406,429–433` 展示工作流、VU、请求并发、有效 RPS、停止原因及 planned 等结果统计。单工作流没有直接展示 plan.termination.maxIterations。`packages/core/src/stress/loadScheduler.ts:34,231–244,392` 累计启动与丢弃的槽数，`packages/core/src/stress/metrics.ts:324` 使用该值作为 iterations.planned。若提前停止，显示的 planned 可以小于配置上限。`packages/core/src/stress/html.ts:284` 与 `packages/core/src/stress/htmlDisplay.ts:64` 的离线配置区另有最大逻辑迭代字段。

**复验与建议。** 分别重开正常完成的两轮订单和限两轮、第一轮后停止的本地记录。对照运行设置、页面报告、离线配置和实际迭代计数。建议在报告容量区独立标注文档要求的最大逻辑迭代、计划终止条件及实际结束原因，保留原有启动、完成、丢弃计数。

## 可保留的实现与复验顺序

普通试跑和分阶段试跑走受约束的副本，范围变化撤销确认。Key 由共享池独占，阶段转换等待在途任务。双代理前端拆分后服务端复核合计和分片归属，不完整或时间不重叠时不报告整组通过。通知跳转用作业和执行双标识读归档。这些设计应在修复时保留，具体证据见逐项表。

建议先做仅需读取的 ST01、ST02、ST05、ST07、ST08 对照，再在隔离合成服务上按运行号单独核 ST03、ST04、ST06。保留原有 RA 项各自的回归条件。此次只读审查未启动以上复验，未对候选签署放行。

# CI 167 修复证据

2026-12-26 · 基线 06fac66d · 失败提交 94d41ed7 · [逐项要求](requirements.md) · [双基线核对](../dual-baseline/evidence.md)

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| CS-1 | 工具 | 已验 | 06fac66d 对照 94d41ed7 | [CI 167](https://github.com/autumnharvestc/apicc/actions/runs/51801050193) 四份作业日志、作业状态与执行记录 | 入口=作业日志与原始验证；边界=匹配 480287ff-2926-451f-915c-d67dd0dd402e，反馈识别 573 个覆盖文件、7 个失败类、无未知项；服务端失败、三项成功、Linux 部署冒烟因依赖跳过 | 反馈退出 2 表示原范围有遗漏，导入不表示通过 |
| CS-2 | 在线 | 已验 | 06fac66d 后服务端测试候选 | TestContextRetentionTest，先失败再通过，五个隔离配置与真实 Hikari 池 | 入口=同进程应用上下文；边界=相同配置复用，加入第五个配置后第一个上下文和池都被关闭；测试专用缓存从默认 32 调至 4，受限堆进程测试期间 10 个池启动、6 个关闭 | 池关闭不保证所有显式长寿命的 H2 内存库释放 |
| CS-3 | 在线 | 已验 | 06fac66d 后服务端测试候选 | Windows JDK 21.0.12，Maven 3.9.16，同 11 类同 768 MiB 单 JVM 对照 | 入口=调度通知和保留期；边界=原组完成 141 项后堆耗尽，修复后 233 项通过、0 跳过；六个上下文失败类共 60 项全部通过 | 受限堆为本地复现条件，未把它写进 CI |
| CS-4 | 在线 | 已验 | 06fac66d 后服务端测试候选 | WebhookTransportTest 的全部 39 项，受限 JVM 和常规定向各一次 | 入口=Webhook 超时；边界=保留 1000 ms 请求超时、返回耗时小于 1800 ms、timeout 与零迟到收件；原样通过，无重试或阈值放宽 | 远端缺少对应 GC 暂停轨迹，不能断言单次耗时只由 GC 造成 |
| CS-5 | 工具 | 已验 | 06fac66d 后服务端测试候选 | cc9e9109-9262-4eab-be80-7aa5f32ea0f5，Windows Node 22.19.0、pnpm 12.8.1，独审复核 | 入口=增量回归；边界=缓存配置选中 8 个 Java 类同批，开发验证 11 条命令、14 个测试文件共 238 项通过；交付预览按 CI 164 重算 669 个文件、57 个命令，9 个已导入失败文件均在范围内 | 下方区分预览、定向实跑和远端状态 |

## 失败链和受限堆实验

远端服务端执行 2088 项，60 个错误、1 个失败。六个类的首个上下文异常都指向 `OutOfMemoryError: Java heap space`。首处异常在同步工作线程分配对象时出现，之前记录 92 次池启动和 60 次关闭。后续解析配置和加载 RuntimeProtocol 也失败，不能把这些堆栈解读成 60 个独立业务缺陷。另一个失败是 DNS 延迟用例耗时 4259 ms，出现在持续内存耗尽时段。

本地同一 Surefire 进程组合 `NotificationChannelMetadataTest`、`ScheduleAdminMetadataTest`、`ScheduleDisabledLifecycleTest`、`ScheduledRecoveryTest`、`NotificationProbeTest`、`ExecutionRetentionTest` 和 `WebhookTransportTest`，另加 `ScheduleApiTest`、`NotificationDeliveryTest`、`SchedulePolicyTest`、`ScheduleNotificationPollingTest`。保留原始超时断言。用 `-Dtest` 指定这 11 类，`-DargLine` 仅在复现实验传入堆上限、GC 日志和堆耗尽退出选项。

- 原配置在 320 MiB 下触发堆耗尽。测试进程类直方图中，网络协议校验器的 JsonNodePath、JsonSchema 和 SchemaLocation 三类对象占用居前。1 GiB 下 233 项完成，10 个池启动、测试期间未看到关闭，最后一次 Full GC 后仍占 987 MiB。
- 768 MiB 对照组在第 8 次池启动后堆耗尽，完成 141 项。修改后同组 233 项全通过，日志只见一个服务进程号，池随上下文淘汰关闭。仅测试资源 `spring.properties` 改变 Spring Test 缓存，未增大 CI 堆、改生产校验、删减用例或关闭工作线程。
- 受限组外的新增回归直接观察上下文与池生命周期。独审确认，仅凭池关闭不能推断所有使用 `DB_CLOSE_DELAY=-1` 的 H2 数据已释放。回归不作这个断言。

## 两次范围核对

旧报告 480287ff 的比较起点是 5db6d367，七类都未选入。新基线在导入 CI 167 前覆盖六类，原先仍缺少管理策略元数据。配置和调度规则已补齐。反馈没有硬连到未经证明的产品源码。普通增量在同一 JVM 运行七类及新增回归，共 100 项。Java 数量来自本批 8 份 Surefire XML 和 Maven 汇总，另有 138 项来自脚本实跑凭证。交付预览 ea2788d4 以 0863db7d 为起点，含前两次失败的 CLI 和桌面文件以及这次七类。组合计划每批至多 12 个 Java 类，因此同 JVM 结论以独立受限实验和本批定向结果为准。

交付核对使用前序五个追加文件及经复核的 SDK 锁文件摘要，完整运行号以最终干净候选的本机报告为准。此表完成的是修复和定向验收，未推送、未运行本地全量，不能据此宣称远端 CI 已恢复。

[补充修复](../ci167-delivery/requirements.md)与[实测](../ci167-delivery/evidence.md)单列 64514ab1 的新增结果。

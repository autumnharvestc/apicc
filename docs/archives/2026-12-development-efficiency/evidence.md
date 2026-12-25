# 开发效能整改实施证据

2026-12-25 · 基线 5db6d367 · [范围](requirements.md)已列出。本页按批实录，未关闭项保留下一次取证条件。既往事实不能填作本轮实测。

实施时按[追踪规则](../../requirements-tracking.md)保留基线与版本，记录独审、命令、实际观察和限制。命令证明写运行编号，分开注明实跑、沿用、实机及 CI。无证据不得关项。

## B1 · CM 范围与命令（P0）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| CM-01 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=PowerShell 入口；边界=带空格临时目录和两个 ExtraTest；pwsh 与 Node 的 tests 一致且均退出 0，未生成 latest | — |
| CM-02 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=Node 入口；边界=重复参数与非法路径；重复用例合成一项执行，非法路径退出 1 | — |
| CM-03 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=普通增量；边界=Git 回退、变更和 worker 变化；回退重选，环境变化取消普通快照，已复验 CI 后普通差量为空 | — |
| CM-04 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=单独 Explain；边界=普通及全增量预览；普通预览没有 latest，全增量预览仍为 planned，调用数不变 | — |
| CM-05 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=AllAffected；边界=所有历史变化及指定检查；全增量重建计划，不以快照删掉首批，另核对 Quick 后启动次数 | — |
| CM-06 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=Fresh；边界=已有成功再 Fresh；受控计数器递增，Quick 强制失败也阻断旧证据 | — |
| CM-07 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=AllAffected 加 Fresh；边界=全增量刷新和全套边界；强制刷新确实重跑，工作区和 Java 套件全选均拦下 | — |
| CM-08 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=Quick；边界=低于上限及超限；Quick 不产生交付证明，越限保留 pending 和不完整归因限制 | — |
| CM-09 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=ReviewedInfrastructure；边界=部署与锁文件例外；有效摘要执行专项，陈旧内容、错误基线和新增解析阻断 | — |
| CM-10 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=ExtraTest；边界=追加两个相同路径；保留理由，新增文件只带来一个新增用例 | — |
| CM-11 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=参数冲突；边界=Quick 加全增量、错误复核和反馈参数；参数冲突派发前拒绝，latest 不存在 | — |
| CM-12 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=Json 输出；边界=预览、实跑、复核和错误；两端 JSON 独立解析，covered 的 passed 为 false | — |

## B1 · ID 候选身份（P0）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| ID-01 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=基线冻结；边界=实际 Git 基线与后续提交；报告保留 ref、commit、base，普通提交未移除原始选测 | — |
| ID-02 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=候选采集；边界=提交、暂存重命名、删除与未跟踪；NUL 清单保留中文空格路径，冲突和部分暂存保留拦截 | — |
| ID-03 | 工具 | 已验 | 5db6d367 → B5 专项实机核验 | B4-linux、B5-interrupt、export-check | 入口=文件身份；边界=Linux 实际执行位、链接与 Windows 字节及别名；Node 22.19.0 Linux 42 项通过，改执行位换摘要，链接拒绝冻结。Windows 脚本按实际路径及内容核验 | — |
| ID-04 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=候选冻结点；边界=消费端修正后再冻结；成品摘要 2440965f3322，仓外安装与首次调用，调用端类型错误未作为通过；最后候选由 B4 固定基线重核 | — |
| ID-05 | 工具 | 已验 | 5db6d367 → B3 proof-plan、installed 与 receipts | affected-proofs / receipts，隔离实跑 3f6b0404、e7a15570 | 入口=执行中漂移；边界=运行期间切换原文件后还原；私有输入保持不变。排队与持久漂移沿用 B2 的退出 2 回归 | — |
| ID-06 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=纯归档变化；边界=部署说明和包内文档；部署说明零任务，包内 README 显式选中消费入口，规则未扩大部署批准范围 | — |
| ID-07 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=空变更；边界=文档、空差量、已有证明；文档为 docs-only，CI 复验后的空差量为 no-changes，仅核证为 covered | — |

## B1 · EV 成功证据与输出（P0）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| EV-01 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=报告查找；边界=直接按运行号读取和来源删除；删除原始实跑后拒绝沿用，受控计数器增加一次 | — |
| EV-02 | 工具 | 已验 | 5db6d367 → B5 专项实机核验 | B4-linux、B5-interrupt、export-check | 入口=运行记录落盘；边界=子进程中途退出；在完成记录、签证和索引发布前分别退出 73，各自均拒绝新旧成功，下次原范围实跑才恢复 | — |
| EV-03 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=按命令核验；边界=信号、空文件和 Surefire；信号停止，零测试及全跳过均不完整，丢类与过期 XML 被检出 | — |
| EV-04 | 工具 | 已验 | 5db6d367 → B3 proof-plan、installed 与 receipts | affected-proofs / receipts，隔离实跑 3f6b0404、e7a15570 | 入口=全量覆盖对账；边界=同文件不同调用、漏执行、重复；命令身份及文件双向清点定位缺项，不能签发完整覆盖 | — |
| EV-05 | 工具 | 已验 | 5db6d367 → B6 metrics、metrics-store 与交付检查 | F5 affected-metrics、affected-delivery 与 B4 实际历史读数 | 入口=人读摘要；边界=失败命令、失败用例、条件跳过与未执行；终端分别列出已知失败、缺计数、已知跳过和未执行，失败模块仍保留成员计数，Java 缺数单列 | — |
| EV-06 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=报告兼容；边界=历史 Quick 与新版 covered；旧快速报告仍可按原合同归因，新版引用不写成实跑通过 | — |
| EV-07 | 工具 | 已验 | 5db6d367 → B4 lineage、receipts、test-affected | affected-proofs 跨树、撤销、回收与合成回放 | 入口=证据保留和清理；边界=私有根回收与独立材料；保留引用、当前结果及诊断，仅显式隔离无引用凭证。删必需副本回退实跑 | — |

## B1 · PS 推送前复核（P0）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| PS-01 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=同一候选复核；边界=相同内容重复复核；隔离用例计数保持 1，复核 results 为空，来源指回原号 | — |
| PS-02 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=提交前候选绑定；边界=稳定暂存后正常提交；原报告不被改写，干净提交可绑定，候选编辑和推进后交付检查拒绝 | — |
| PS-03 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=过期或不完整报告；边界=变更计划、缺失及 Quick；追加成员整批重做、删源重跑，快速核查不签全增量 | — |
| PS-04 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=推送前分支检查；边界=本地裸库交付前；目标分支、更改的远端、未提交工作和新的 HEAD 均被拒绝 | — |
| PS-05 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=推送后核对；边界=仅临时裸库；推送前核对未送达失败，实际写入后比对 HEAD 一致，CI 为 unknown | — |
| PS-06 | 工具 | 部分实现 | 5db6d367 → fac39e3e 交付候选 | 27b3f239、0f857d5e、27c1769a | 入口=复核性能；边界=提交后同一干净候选连续两次只核证；固定基线 7 个文件 1 条命令。实跑 258288 ms。两次核证分别 13021、11281 ms，均为 covered，沿用 1、实跑 0、缺口 0。与 Fresh 预览清单相同 | 已核本地，尚无获准真实推送至远端核对的全程样本。不能推广为所有批次均达标 |

## B1 · FB CI（P0）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| FB-01 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=反馈导入；边界=匹配提交及快速上限；混合与不匹配、次序错误及不完整检查被拒绝 | — |
| FB-02 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=失败分类；边界=CI 类型和沿用失败；模拟反馈定位到原件，已测、待验、漏选、类型、无法识别分列 | — |
| FB-03 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=多来源关联；边界=单源、多源与未归因；多源需明确提供，未确认不补边，无关来源拒绝 | — |
| FB-04 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=复验屏障；边界=重复 CI 事件与空差量；强制实跑一次再归空，相同失败再次导入后实跑次数增加 | — |
| FB-05 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=动态路径与静态关联；边界=采样与静态选择；不同提交或不同运行号不写覆盖，历史只加边，原静态链保留 | — |

## B2 · Q 同机排队（P0）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| Q-01 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=重验证分类；边界=普通 40 与 41、Java 12 与 13 及 Quick 未跑清单；原始文件数越限、私有服务、真实压测、需实跑的全增量进重队列 | — |
| Q-02 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=机器级单槽；边界=双树加单独克隆，Windows 两个 pwsh 加一个 Node、Linux 容器内三个 Node；三条进程实际起止区间互不重叠，队票递增，重验证峰值 1 | 未共享机器协调目录的容器重验证须经宿主调度 |
| Q-03 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=轻量并行；边界=持有重槽的进程与异树轻任务；异树轻请求可进入，复用同树资源的请求等待。预览无写入 | — |
| Q-04 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=同候选合流；边界=普通相同追加用例并发，显式刷新另排；实测一份 passed 一份 joined，追加用例计数为 1，刷新增加到 2 | — |
| Q-05 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=队列公平与退出；边界=活跃持有者、等待取消与超时；等待者退出未终止持有者，后继按序取得租约 | — |
| Q-06 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=持有者异常退出；边界=陈旧心跳、PID 尚存、父进程消失；保留活跃者，子进程状态不明隔离，已确认无子进程的遗留记录可回收 | — |
| Q-07 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=并发度边界；边界=当前执行器上限与 worker 数；串行和双 worker 得到不同环境摘要，并发调度不因 worker 设置绕过队列 | — |
| Q-08 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=队列可观测性；边界=入队、实际获得执行权、可用内存、负载；三进程带出排队耗时、代次和获取时刻，Windows 不支持的负载值为 null | — |

## B2 · ST 过期与失败（P1）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| ST-01 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=排队中替代；边界=同一交付链的明确替代及旁支；旧等待者以 superseded 退出，不匹配链被拒绝 | — |
| ST-02 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=执行中替代；边界=已启动独立命令与待派发下一条；替代请求让已发命令收尾，不再派第二条，旧任务无发布权 | — |
| ST-03 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=显式取消与清理；边界=排队取消、异常信号及启动失败；等待者只撤回自身，异常退出保留隔离，缺少程序不会留下重槽 | — |
| ST-04 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=失败后继续策略；边界=构建、独立测试、命令异常和信号；独立失败后继续，前置与异常阻止后继，原错误保留 | — |
| ST-05 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=失败屏障；边界=强制快速复验失败及过期代次；旧通过失效，后续正常检查真实重跑，替代状态阻止发布 | — |

## B2 · ER 提前暴露风险（P1）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| ER-01 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=早排编排；边界=编译依赖、私有批次和真实进程优先；重排前后有序批次内容集合相同，前置未变，原调度格式仍可读 | — |
| ER-02 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=CLI 冷启动；边界=CLI 冷启动、观察到期、进程异常；1969 ms 退出 0，140 ms 测试方到期，1248 ms 非法参数退出 1，按进程收尾 | — |
| ER-03 | 本地 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=桌面二次启动；边界=Windows 成品、独立数据目录；第二次启动退出 0，原渲染进程保持唯一，结束后退出 0 | — |
| ER-04 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=服务重启；边界=两个服务进程端口和停机；两次实际映射各自返回预期 401，旧端口在停机后拒绝连接，另验持久化重启两例 | — |
| ER-05 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=Git SSH 夹具；边界=Git SSH 取消、读取与拒绝；真实 SSH 29 项和进程 16 项通过，收尾无挂起，保留原超时 | — |
| ER-06 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=宿主与容器联通；边界=受控临时 HTTP 服务；宿主与独立容器均确认正文。关闭后宿主不可达，容器 ECONNREFUSED | — |
| ER-07 | 在线 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=共享 Mock 大响应；边界=共享 Mock 真实连接；SharedMockApi 16、Lifecycle 35，通过正常请求、4 MiB 头后阻塞、断流取消与槽回收 | — |
| ER-08 | 代理 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=代理回收；边界=已分配、开始许可前及运行中取消；真实 supervisor 跨任务隔离，取消后目标无新请求，stress 进程账本和主机 PID 对照 | — |
| ER-09 | 本机 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=压测进程回收；边界=双子进程低负载与退出；execution 的取消、关闭和异常退出只收两次请求，协调进程及两子进程均不存在 | — |
| ER-09 | 代理 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=压测进程回收；边界=代理双子进程取消与故障；stress 41 项含真实进程身份、取消、排空和账本重开，无另一任务误停 | — |
| ER-10 | 本地 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=目录改名；边界=IPC 与异步文件事务；写入期间切根按事务顺序收尾，工作流改名后清单与树一致。重开后原存储可读 | — |
| ER-11 | 本地 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=资产导入；边界=导入预览、实际落盘及标识冲突；真实 OpenAPI 导入、项目重开和模块归属通过；标识冲突保留原预览与工作区 | — |
| ER-11 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=资产导入；边界=独立 CLI 临时工作区；E07 导入、合并和回收，另验显式预览与覆盖分离 | — |
| ER-12 | 本地 | 已验 | 5db6d367 → B5 专项实机核验 | B4-linux、B5-interrupt、export-check | 入口=资产导出；边界=桌面导出与已有同名目标；IPC 投影与真实原子落盘读回；同路径拒绝覆盖后返回空，原件不变。用原生对话框返回值夹具，非手点系统窗口 | — |
| ER-12 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=资产导出；边界=CLI 真实导出；重读所选资产并检查错误、空范围和有损确认，导入导出路径实跑 | — |
| ER-13 | 本地 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=旧运行报告；边界=本地历史视图和旧文件；LocalRunRecords、reportPresentation 验证缺失摘要、旧计数和无摘要同名替换不得误开 | — |
| ER-13 | 在线 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=旧运行报告；边界=在线历史视图；OnlineRunRecordsHost 覆盖缺时间或不合法时间、无报告、任务失败及状态回查。三文件共 30 项 | — |
| ER-14 | 管理端 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=管理端错误反馈；边界=管理端真实构建、1280 × 800；错误精确到用户名或密码；重开后无残留错误，未出现成功提示 | — |
| ER-15 | 本机 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=在线本机关闭；边界=桌面本机关闭与恢复；运行中关闭等待三进程退出，不向代理重交；新 host 只读已有记录，无重复提交 | — |
| ER-16 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=独立安装预检；边界=仓外安装；四个真实 tarball 离线安装并运行，另有独立客户端制品消费 | — |
| ER-17 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=插件脚手架；边界=插件工程；6 项通过，生成、仅依赖 SDK 构建、实际贡献回调及静态清单加载 | — |
| ER-18 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=CLI 公开示例；边界=公开 stdio 示例指向隔离目标；预览 0 次，确认后仅 GET /health 一次，运行 e4ad0bcd 成功。源站预览限制见实施记录 | — |
| ER-19 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=生成边界；边界=隔离 Core 运行时代码漂移；重编四包、Core typecheck、两个 Java Schema 通过，协作严格边界先检出漂移，再生成并还原两次匹配 | — |
| ER-20 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=TypeScript 首例；边界=仓外严格编译和真实调用；离线安装 0.1.0 独立包，Node 22.19，读取发布验收项目 28 条用例，错误项目回执 invalid_project | — |

## B3 · IN 命令输入（P0）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| IN-01 | 工具 | 已验 | 5db6d367 → B3 proof-plan、installed 与 receipts | affected-proofs / receipts，隔离实跑 3f6b0404、e7a15570 | 入口=输入闭包；边界=CLI 叶子、Core 共享源码及未知输入；CLI 改动不穿透上游，Core 变化扩大到消费者，动态加载保守执行 | — |
| IN-02 | 工具 | 已验 | 5db6d367 → B3 proof-plan、installed 与 receipts | affected-proofs / receipts，隔离实跑 3f6b0404、e7a15570 | 入口=测试与夹具；边界=测试、setup、共享样例和同路径字节；清单变化撤销关联命令；测试断言字节与快照同属输入 | — |
| IN-03 | 工具 | 已验 | 5db6d367 → B3 proof-plan、installed 与 receipts | affected-proofs / receipts，隔离实跑 3f6b0404、e7a15570 | 入口=执行环境；边界=执行器、实际安装内容和工作进程；包装器与依赖独立复制后核验。环境变化换键，未适配 Java 实跑 | — |
| IN-04 | 工具 | 已验 | 5db6d367 → B3 proof-plan、installed 与 receipts | affected-proofs / receipts，隔离实跑 3f6b0404、e7a15570 | 入口=命令语义；边界=改变本轮 Maven 目录和语义参数；仅登记过的临时目录可映射，顺序与筛选变化拒绝命中 | — |
| IN-05 | 工具 | 已验 | 5db6d367 → B3 proof-plan、installed 与 receipts | affected-proofs / receipts，隔离实跑 3f6b0404、e7a15570 | 入口=构建产物；边界=缺 JAR、多 JAR、首次查询前和消费前换标；独立制品复核，构建 iid 与消费者固定镜像 ID 校验。Java、Docker 均须实跑 | — |
| IN-06 | 工具 | 已验 | 5db6d367 → B3 proof-plan、installed 与 receipts | affected-proofs / receipts，隔离实跑 3f6b0404、e7a15570 | 入口=业务规则变化；边界=规则、历史、额外选测与配置核对；重新生成计划，新增命令失效，复核摘要不通用 | — |
| IN-07 | 工具 | 已验 | 5db6d367 → B3 proof-plan、installed 与 receipts | affected-proofs / receipts，隔离实跑 3f6b0404、e7a15570 | 入口=条件与外部状态；边界=缺少程序、外部写入和条件跳过；真实环境不能冻结则不发可移植证明，新增写入不能被普通差量掩盖 | — |

## B3 · RE 按命令复用（P0）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| RE-01 | 工具 | 已验 | 5db6d367 → B3 proof-plan、installed 与 receipts | affected-proofs / receipts，隔离实跑 3f6b0404、e7a15570 | 入口=等价判定；边界=真实 SDK、Core 在隔离仓库复核；SDK 14 例及类型检查，Core 4 例。原运行 e7a15570，复核 eeef580d 的 4 条全沿用，0 条新执行 | — |
| RE-02 | 工具 | 已验 | 5db6d367 → B3 proof-plan、installed 与 receipts | affected-proofs / receipts，隔离实跑 3f6b0404、e7a15570 | 入口=差异补测；边界=CLI 叶子和产物重建；消费者先待判，等价才沿用，兄弟制品丢失只撤销对应生产者资格 | — |
| RE-03 | 工具 | 已验 | 5db6d367 → B3 proof-plan、installed 与 receipts | affected-proofs / receipts，隔离实跑 3f6b0404、e7a15570 | 入口=命令单元；边界=拆分、调序或更换过滤器；整条比较成员与顺序，子集不拼成原命令 | — |
| RE-04 | 工具 | 已验 | 5db6d367 → B3 proof-plan、installed 与 receipts | affected-proofs / receipts，隔离实跑 3f6b0404、e7a15570 | 入口=证明完整性；边界=后来的失败与丢失原件；快照先失效，缺失或被改变的归档不得使用 | — |
| RE-05 | 工具 | 已验 | 5db6d367 → B3 proof-plan、installed 与 receipts | affected-proofs / receipts，隔离实跑 3f6b0404、e7a15570 | 入口=缺证回退；边界=强制、旧版和无法冻结的外部命令；保留原选中范围，不自动发起全量 | — |

## B4 · WT 跨工作树（P0）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| WT-01 | 工具 | 已验 | 5db6d367 → B4 lineage、receipts、test-affected | affected-proofs 跨树、撤销、回收与合成回放 | 入口=显式引用隔离结果；边界=PowerShell 数组与 Node 重复参数；仅按显式运行号核登记树，同名克隆、无效路径与重复拒绝。外层 PATH 变化会保守放弃命中 | — |
| WT-02 | 工具 | 已验 | 5db6d367 → B4 lineage、receipts、test-affected | affected-proofs 跨树、撤销、回收与合成回放 | 入口=分离 HEAD 和堆叠补测；边界=分离 HEAD，实际内容与原起点；A、B、C 在同仓库独立核对，改实际字节后不能引用，保留目标固定起点 | — |
| WT-03 | 工具 | 已验 | 5db6d367 → B4 lineage、receipts、test-affected | affected-proofs 跨树、撤销、回收与合成回放 | 入口=隔离工件；边界=隔离目录、制品和实际安装；私有目录可不同，实际包装器、输出路径与内容分别变动均有反例。外部服务不抵扣 | — |
| WT-04 | 工具 | 已验 | 5db6d367 → B4 lineage、receipts、test-affected | affected-proofs 跨树、撤销、回收与合成回放 | 入口=来源销毁；边界=源树移除、重新实跑失败、索引丢失；上游回收后仍独立核证。删目标副本或代次后重新执行，较新失败不能走旧成功或省参绕开 | — |
| WT-05 | 工具 | 已验 | 5db6d367 → B4 lineage、receipts、test-affected | affected-proofs 跨树、撤销、回收与合成回放 | 入口=本轮复现；边界=三树真实来源核验与 46 文件合成命令回放；后改六份与补测四十份分别重排。上游键稳定，目标两批不能拆借，归档收尾不改命令键，真实三树复核零新执行 | — |

## B5 · TM 分工与交接（P1）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| TM-01 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=任务分工；边界=单点修正、独立子模块和跨层协作；依当前授权均由主代理开发，审核者只读；多开发者仅作授权后备选 | — |
| TM-02 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=所有权；边界=共享入口冲突；B3 镜像与调度、B4 导入与反馈均交主代理唯一整合，独立分批回退 | — |
| TM-03 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=进度协调；边界=正常交接与异常处理；委托说明风险、范围、版本及复核条件，报告冷启动和凭证失效路径而不传原始长日志 | — |
| TM-04 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=批次交接；边界=统一集成；按同一基线在主树集成，核对脚本已暂存差异与 96、104 项报告，未混入开发树改动 | — |
| TM-05 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=独立审核；边界=独立复核及回传；按独审复现并修正来源误用、兄弟制品缺失与错误隔离，附回归证据 | — |
| TM-06 | 工具 | 已验 | 5db6d367 → 3400f9d8 | [首轮 CI 修复](ci165/evidence.md)，旧 e88b50ba、外树 ed65df79、两路候选预览 | 入口=开发会话接入；边界=原工作树重读生效的五份规则并核对 12 个提交、V2 参数和宿主无在途重验证；旧报告只用于归因。提交 3400f9d8 默认不跨树，显式指定外树同提交后仍因实际输入不同而拒绝抵扣。保留 normal，遇到错误沿用再按分级策略回退并强制实跑 | — |
| TM-07 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=同类补审；边界=补审；同一只读审核者多次集中补审，开发者对每条首次失败与修复复核 | — |

## B5 · CX 上下文（P1）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| CX-01 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=材料收敛；边界=最小交接；独立审核仅提供树、范围、位置及风险，由审核者反查实现及缺漏 | — |
| CX-02 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=短任务恢复；边界=恢复首响与选择依据；独审初次用独立上下文，追加复审复用同一上下文，首响非缓存量未知，记录漏验与修复 | — |
| CX-03 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=压缩与恢复；边界=会话自然恢复；按运行号核对在途 Core 回放，取到完成结果后接续，未重复发起 | — |
| CX-04 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=日志回传；边界=截断与中间失败；保留日志，首尾正常的 green-form 在第 10 行定位 admin-reset 反例，未按截断尾部判断 | — |

## B5 · BE 行为验证与技能（P1）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| BE-01 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=技能选择；边界=适用技能与授权；排障复现、先测试、只读独审、完成前核验各有实际动作，仅主代理开发 | — |
| BE-02 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=高风险回归；边界=迟到、撤权及重复处理；重用 G03、LOGIN-001、过期写入和开始确认前取消反例，核对迟到次序与实际拒绝、无重复派发 | — |
| BE-03 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=失败与通过判定；边界=同条件验收判定；名为 green 的失败、空过滤和单项过滤都未通过对账；一致的三项退出 0 | — |
| BE-04 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=成组测试；边界=共用表单启动；独立回放登录缺用户名、缺密码、重开恢复，三次负对照各只暴露目标失败，恢复后三条全过 | — |
| BE-05 | 本地 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=视觉验收；边界=本地 1280 × 800；用例覆盖、运行、保存、结果与历史关闭，末字换行见观察 | — |
| BE-05 | 在线 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=视觉验收；边界=在线 1280 × 800；同一套覆盖、执行位置和失败明细可回看。入口差异与长名折行另记 | — |
| BE-05 | 管理端 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=视觉验收；边界=真实 Chromium 窗口；空提交、补用户名重试和重开，界面可恢复无成功误报 | — |
| BE-05 | 分享页 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=视觉验收；边界=只读分享页；显示 UTC、逻辑计数和失败，未采集有区分且无写入口。同名目录待产品审视 | — |
| BE-05 | 离线 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=视觉验收；边界=真实离线 HTML；中文表格、请求每秒、毫秒和完整度可读。英文术语已另记 | — |
| BE-06 | 本地 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=接口验证约束；边界=定义、调试草稿、用例路径不同；选择=本地覆盖路径，独立草稿保留；收件=选择时 0，执行 CASE-ONLY 一次；定义=落盘摘要一致；历史=200 对 201 失败可读 | — |
| BE-06 | 本机 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=接口验证约束；边界=在线本机三种请求互异；选择=在线本机覆盖路径；收件=执行前 0、执行后仅本机一次；定义=版本和文件摘要相同；历史=本机失败可查 | — |
| BE-06 | 代理 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=接口验证约束；边界=代理三种请求互异；选择=在线代理覆盖，回到接口草稿仍在；收件=选择时仅本机 1，执行后代理加 1；定义=版本与摘要一致；历史=按位置区分两次失败 | — |
| BE-07 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=规则同步；边界=本树规则与回退；两个脚本、AGENTS、增量说明和协作指引对齐。旧分支与全量、推送权限不变 | — |
| BE-08 | 在线 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=跨账号隔离复现；边界=G03、LOGIN-001 和跨账号工作区；更换目标、旧登录在恢复前后迟到，真实 HTTP、IPC 与隔离存储不把旧会话交给新账号，失权不继续写入 | — |
| BE-09 | 本地 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=跨项目隔离复现；边界=重复标识和错误归属；按完整定位分别保存及改名，仅特定物理用例修改，其他项目字节未改变 | — |
| BE-09 | 在线 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=跨项目隔离复现；边界=旧项目请求迟到；双项目同时驻留，甲的 409 仅覆盖甲，乙编辑和调用不受影响，重开旧目标回执仍隔离 | — |
| BE-10 | 本地 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=保存与冲突复现；边界=过期版本与并发保存；真实目录外部先提交，原持久化保留，草稿冲突恢复与放弃路径分开 | — |
| BE-10 | 在线 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=保存与冲突复现；边界=409 冲突与草稿处置；强制覆盖与保留缓冲对照，过期回执不清新项目草稿 | — |
| BE-11 | 本机 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=资源回收复现；边界=本机取消与关闭；实际进程取消、退出、停止时逐 PID 检查，目标请求未重复，开始前取消无新增快照 | — |
| BE-11 | 代理 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=资源回收复现；边界=代理取消与资源回收；复核 4197785c 记录的进程判定问题；按原生进程实际退出和账本核证，未影响相邻执行 | — |
| BE-12 | 工具 | 已验 | 5db6d367 → B5 本分支规则及 rollout.md | F4 / F5，B2-22、B5-desktests、B5-report、B5-java、B5-four 与独立消费者 | 入口=对外制品复现；边界=独立消费与实际回执；补查 SDK 依赖缺失、CLI 打包和创作工程，仓外缺包 TS2307、离线安装后严格编译并执行读取与错误路径 | — |

## B6 · ME 成效统计（P1）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| ME-01 | 工具 | 已验 | 5db6d367 → B6 metrics、metrics-store 与交付检查 | F5 affected-metrics、affected-delivery 与 B4 实际历史读数 | 入口=任务边界；边界=阶段和嵌入修复；同一 owner 的修复不重算，独立修复分列，空档 4 分钟 | — |
| ME-02 | 工具 | 已验 | 5db6d367 → B6 metrics、metrics-store 与交付检查 | F5 affected-metrics、affected-delivery 与 B4 实际历史读数 | 入口=时间统计；边界=重叠与并发；10 分钟自然时长，累计 20 任务分钟，三路 3 分钟，工具等待并集 7 分钟 | — |
| ME-03 | 工具 | 已验 | 5db6d367 → B6 metrics、metrics-store 与交付检查 | F5 affected-metrics、affected-delivery 与 B4 实际历史读数 | 入口=规模统计；边界=两笔、改名与首尾变化；净 6 项、逐笔 8 项，生成、迁移、测试、配置、文档和实现互斥 | — |
| ME-04 | 工具 | 已验 | 5db6d367 → B6 metrics、metrics-store 与交付检查 | F5 affected-metrics、affected-delivery 与 B4 实际历史读数 | 入口=模型统计；边界=唯一响应与累计差；可比量 32、缓存 80，推理不重复计，重复继承去重，缺字段和累计不一致显式标记 | — |
| ME-05 | 工具 | 已验 | 5db6d367 → B6 metrics、metrics-store 与交付检查 | F5 affected-metrics、affected-delivery 与 B4 实际历史读数 | 入口=技能与测试成本；边界=技能与项目共同读取、相同断言；混合读取一次，单独报告进程耗时与成对间隔，过滤更换或空跑不成对 | — |
| ME-06 | 工具 | 已验 | 5db6d367 → B6 metrics、metrics-store 与交付检查 | F5 affected-metrics、affected-delivery 与 B4 实际历史读数 | 入口=协调成本；边界=每百万调用数；39 条消息及 5 次其他调用为 44，增加一次到 45 不达目标，零分母未知 | — |
| ME-07 | 工具 | 已验 | 5db6d367 → B6 metrics、metrics-store 与交付检查 | F5 affected-metrics、affected-delivery 与 B4 实际历史读数 | 入口=上下文成本；边界=同线程压缩和恢复；联合 7%，协调重合不重复加，8% 不达目标，缺恢复或类型不明保留未知 | — |
| ME-08 | 工具 | 已验 | 5db6d367 → B6 metrics、metrics-store 与交付检查 | F5 affected-metrics、affected-delivery 与 B4 实际历史读数 | 入口=验证效率；边界=排队、峰值、沿用与过期；两次过期合计 65 ms，第三轮收敛。资格与确认分离，2 项合格、1 项确认时即使整轮失败也记 50% | — |
| ME-09 | 工具 | 已验 | 5db6d367 → B6 metrics、metrics-store 与交付检查 | F5 affected-metrics、affected-delivery 与 B4 实际历史读数 | 入口=端到端质量；边界=CI 和返工；漏选和已执行各一，严重度单列，返工共 1200 ms，不能写 CI 通过 | — |
| ME-10 | 工具 | 已验 | 5db6d367 → B6 metrics、metrics-store 与交付检查 | F5 affected-metrics、affected-delivery 与 B4 实际历史读数 | 入口=隐私与权限；边界=输入边界与摘要；拒绝越界、超限、不明字段、损坏的成员信息和私有标记。缺项保持未知 | — |
| ME-11 | 工具 | 已验 | 5db6d367 → B6 metrics、metrics-store 与交付检查 | F5 affected-metrics、affected-delivery 与 B4 实际历史读数 | 入口=首轮失败统计；边界=首轮完整验证；2 条失败命令、3 个失败用例、1 条未执行、首败 20 ms。文档与空报告不计首轮 | — |
| ME-12 | 工具 | 已验 | 5db6d367 → B6 metrics、metrics-store 与交付检查 | F5 affected-metrics、affected-delivery 与 B4 实际历史读数 | 入口=相同候选重跑统计；边界=同一候选与显式强制；完整候选重复核证多执行 0 条，显式刷新一次另列，临时运行 ID 不掩盖同候选 | — |
| ME-13 | 工具 | 已验 | 5db6d367 → B6 metrics、metrics-store 与交付检查 | F5 affected-metrics、affected-delivery 与 B4 实际历史读数 | 入口=推送总耗时；边界=阶段拆分；本地 40 秒，送达 55 秒，传输与确认分列，远端 CI 未知 | — |

## B6 · CP 容量与模型（P2）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| CP-01 | 工具 | 已验 | 5db6d367 → B6 metrics、metrics-store 与交付检查 | F5 affected-metrics、affected-delivery 与 B4 实际历史读数 | 入口=额度读取；边界=同窗口与共享读数；两个窗口分别 22 和 10 个百分点，注明共享，不跨重置累计 | — |
| CP-02 | 工具 | 已验 | 5db6d367 → B6 metrics、metrics-store 与交付检查 | F5 affected-metrics、affected-delivery 与 B4 实际历史读数 | 入口=容量预案；边界=容量预案；低频维持、偶发比较、持续评估、夜间错峰，未执行采购 | — |
| CP-03 | 工具 | 已验 | 5db6d367 → B6 metrics、metrics-store 与交付检查 | F5 affected-metrics、affected-delivery 与 B4 实际历史读数 | 入口=外部费用；边界=第三方费用独立；人民币样本与订阅读数分开，缺实付不推算，无外部调用 | — |
| CP-04 | 工具 | 已验 | 5db6d367 → B6 metrics、metrics-store 与交付检查 | F5 affected-metrics、affected-delivery 与 B4 实际历史读数 | 入口=模型选择；边界=档位建议；获准且可选的机械工作方可考虑试用，复核与跨进程问题高档，无权限不动，退化恢复 | — |

## B7 · OB 真实对照（P2）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| OB-01 | 工具 | 待验 | 5db6d367 → B7 分级回退及复评入口 | affected-proofs、affected-metrics、两个平台的退化路径 | 入口=并行对照；边界=自然分工对照；已实现同风险同质量门槛的一人和两人对照，合成样本可识别不可比情况 | 本轮指定仅主代理开发，需后续有相应授权且同条件的自然交付 |
| OB-02 | 工具 | 待验 | 5db6d367 → B7 分级回退及复评入口 | affected-proofs、affected-metrics、两个平台的退化路径 | 入口=测试顺序对照；边界=测试编写顺序；限定低风险机械开发和相同回归，拒绝高风险、独审与无授权的顺序对照 | 等规则允许且自然发生同条件样本，不复刻已完成开发 |
| OB-03 | 工具 | 待验 | 5db6d367 → B7 分级回退及复评入口 | affected-proofs、affected-metrics、两个平台的退化路径 | 入口=模型对照；边界=档位比较；仅授权低风险同条件记录形成比较，实际档位和质量为必需字段 | 需自然获得匹配档位和质量样本，未主动切档或购买 |
| OB-04 | 工具 | 待验 | 5db6d367 → B7 分级回退及复评入口 | affected-proofs、affected-metrics、两个平台的退化路径 | 入口=持续复评；边界=至少两次真实交付；复评区分等待、寻找匹配、证据不足、人工复核、风险暂停。合成和重复样本排除 | 规则启用后尚无两轮可比真实交付。必要时第三轮复评 |
| OB-05 | 工具 | 部分实现 | 5db6d367 → B7 分级回退及复评入口 | affected-proofs、affected-metrics、两个平台的退化路径 | 入口=发布与回退评估；边界=回退与风险暂停；合成错误、失效和间接引用可被逐层禁用，完整计划不缩减，保留来源定位和重新开启要求 | 合成回退演练已实测，真实交付后仍需对照处置记录 |

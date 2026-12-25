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
| ID-03 | 工具 | 部分实现 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=文件身份；边界=实际字节、Git 模式与执行位；常规输入采用独立摘要，链接走保守路径 | 待补 Linux 模式、别名及链接定向核对 |
| ID-04 | 工具 | 部分实现 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=候选冻结点；边界=头提交和消费产物；报告冻结分支、引用、Git 树、实际文件及输入摘要 | CLI 示例和成品在 B2、B3 另验 |
| ID-05 | 工具 | 已验 | 5db6d367 → B3 proof-plan、installed 与 receipts | affected-proofs / receipts，隔离实跑 3f6b0404、e7a15570 | 入口=执行中漂移；边界=运行期间切换原文件后还原；私有输入保持不变。排队与持久漂移沿用 B2 的退出 2 回归 | — |
| ID-06 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=纯归档变化；边界=部署说明和包内文档；部署说明零任务，包内 README 显式选中消费入口，规则未扩大部署批准范围 | — |
| ID-07 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=空变更；边界=文档、空差量、已有证明；文档为 docs-only，CI 复验后的空差量为 no-changes，仅核证为 covered | — |

## B1 · EV 成功证据与输出（P0）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| EV-01 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=报告查找；边界=直接按运行号读取和来源删除；删除原始实跑后拒绝沿用，受控计数器增加一次 | — |
| EV-02 | 工具 | 部分实现 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=运行记录落盘；边界=检查中屏障和完成凭证；先写失效状态，完成后原子封存。失败重查未恢复旧成功 | 待补进程强制中断及并发发布演练 |
| EV-03 | 工具 | 已验 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=按命令核验；边界=信号、空文件和 Surefire；信号停止，零测试及全跳过均不完整，丢类与过期 XML 被检出 | — |
| EV-04 | 工具 | 已验 | 5db6d367 → B3 proof-plan、installed 与 receipts | affected-proofs / receipts，隔离实跑 3f6b0404、e7a15570 | 入口=全量覆盖对账；边界=同文件不同调用、漏执行、重复；命令身份及文件双向清点定位缺项，不能签发完整覆盖 | — |
| EV-05 | 工具 | 部分实现 | 5db6d367 → 6f25b331 | Windows Node 24 记录 648323ee 和 055434ff | 入口=人读摘要；边界=运行摘要；列出实跑、沿用、失败、失效、未执行及来源 | 补列条件跳过和逐成员失败 |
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
| PS-06 | 工具 | 待验 | 5db6d367 → 6f25b331 | 055434ff-9e81-4509-9cba-7f7793578c76 | 入口=复核性能；边界=正常提交后用同一固定基线复核；保留原计划，实跑 0 条，沿用 1 条，脚本耗时 6865 ms | 还需要第二次及真实推送周期，不能据此推断所有大候选 |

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
| ER-02 | 工具 | 部分实现 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=CLI 冷启动；边界=CLI 独立进程运行、服务响应和清理；独立安装和模拟服务进程正常收发并退出 | 补受控启动延迟和异常退出 |
| ER-03 | 本地 | 部分实现 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=桌面二次启动；边界=桌面启动复用；main-quit 的 23 项含锁已占用、未二次初始化窗口 | 还要启动真实客户端检查唤醒与回收 |
| ER-04 | 工具 | 待验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=服务重启；边界=服务端口；复用已有启动检查 | 补真实重启与端口切换 |
| ER-05 | 工具 | 部分实现 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=Git SSH 夹具；边界=自有 SSH 服务实测；29 项通过，包含受控连接停滞及资源回收 | 核对取消和拒绝场景各自覆盖 |
| ER-06 | 工具 | 部分实现 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=宿主与容器联通；边界=主机与容器；真实 Docker SSH 和子进程夹具可达 | 补停服后两端失败对照 |
| ER-07 | 在线 | 待验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=共享 Mock 大响应；边界=大响应；需要服务端接收端对照 | 待执行共享 Mock 专项 |
| ER-08 | 代理 | 待验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=代理回收；边界=已分配进程；已识别 24.21.0 的执行兼容阻断 | 待按 CI 指定运行时重试 |
| ER-09 | 本机 | 待验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=压测进程回收；边界=多进程回收；执行层 22 项负载测试通过 | 待对两种真实执行位置复查 |
| ER-09 | 代理 | 待验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=压测进程回收；边界=多进程回收；执行层 22 项负载测试通过 | 待对两种真实执行位置复查 |
| ER-10 | 本地 | 部分实现 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=目录改名；边界=本地目录保存；directoryTransfer、workspace-concurrent-save 各 14 项通过 | 补延迟重开和命名核对 |
| ER-11 | 本地 | 部分实现 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=资产导入；边界=本地桌面；ImportWizard 13 项、asset-transfer 2 项成功 | 待实际客户端冲突目标 |
| ER-11 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=资产导入；边界=独立 CLI 临时工作区；E07 导入、合并和回收，另验显式预览与覆盖分离 | — |
| ER-12 | 本地 | 部分实现 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=资产导出；边界=桌面导出；asset-transfer 实际项目文件路径通过 | 待同名目标冲突后回读原件 |
| ER-12 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=资产导出；边界=CLI 真实导出；重读所选资产并检查错误、空范围和有损确认，导入导出路径实跑 | — |
| ER-13 | 本地 | 部分实现 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=旧运行报告；边界=报告显示；reportPresentation 11 项、reportReading 3 项、OnlineRunRecordsHost 14 项，包含历史计数与缺失处理 | 还需页面复核 |
| ER-13 | 在线 | 部分实现 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=旧运行报告；边界=报告显示；reportPresentation 11 项、reportReading 3 项、OnlineRunRecordsHost 14 项，包含历史计数与缺失处理 | 还需页面复核 |
| ER-14 | 管理端 | 部分实现 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=管理端错误反馈；边界=管理台可恢复失败；App 和 formContinuity 共 9 项成功 | 待真实浏览器确认错误反馈和出口 |
| ER-15 | 本机 | 部分实现 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=在线本机关闭；边界=本机关闭；main-quit 与在线压力编排 26 项成功 | 需实际运行时复核 |
| ER-16 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=独立安装预检；边界=仓外安装；四个真实 tarball 离线安装并运行，另有独立客户端制品消费 | — |
| ER-17 | 工具 | 已验 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=插件脚手架；边界=插件工程；6 项通过，生成、仅依赖 SDK 构建、实际贡献回调及静态清单加载 | — |
| ER-18 | 工具 | 部分实现 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=CLI 公开示例；边界=外部示例；独立 CLI 与 stdio 已发起临时工作区操作 | 另核对公开示例预览与实际收件 |
| ER-19 | 工具 | 部分实现 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=生成边界；边界=当前构建；core 类型及 execution 两套边界、协作运行时指纹均匹配 | 补隔离输入漂移与恢复 |
| ER-20 | 工具 | 部分实现 | 5db6d367 → B2 scripts/lib/affected/coordinator.mjs | B2 定向记录 B2-ER、B2-artifact、affected-scheduling | 入口=TypeScript 首例；边界=公开客户端；仓外安装平台包，验证导出及 transport 工作目录 | 还需独立 TS 编译及实际业务和错误回执 |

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
| TM-01 | 工具 | 待实施 | — | — | — | B5 尚未交付「任务分工」的整改和验收证据 |
| TM-02 | 工具 | 待实施 | — | — | — | B5 尚未交付「所有权」的整改和验收证据 |
| TM-03 | 工具 | 待实施 | — | — | — | B5 尚未交付「进度协调」的整改和验收证据 |
| TM-04 | 工具 | 待实施 | — | — | — | B5 尚未交付「批次交接」的整改和验收证据 |
| TM-05 | 工具 | 待实施 | — | — | — | B5 尚未交付「独立审核」的整改和验收证据 |
| TM-06 | 工具 | 待实施 | — | — | — | B5 尚未交付「开发会话接入」的整改和验收证据 |
| TM-07 | 工具 | 待实施 | — | — | — | B5 尚未交付「同类补审」的整改和验收证据 |

## B5 · CX 上下文（P1）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| CX-01 | 工具 | 待实施 | — | — | — | B5 尚未交付「材料收敛」的整改和验收证据 |
| CX-02 | 工具 | 待实施 | — | — | — | B5 尚未交付「短任务恢复」的整改和验收证据 |
| CX-03 | 工具 | 待实施 | — | — | — | B5 尚未交付「压缩与恢复」的整改和验收证据 |
| CX-04 | 工具 | 待实施 | — | — | — | B5 尚未交付「日志回传」的整改和验收证据 |

## B5 · BE 行为验证与技能（P1）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| BE-01 | 工具 | 待实施 | — | — | — | B5 尚未交付「技能选择」的整改和验收证据 |
| BE-02 | 工具 | 待实施 | — | — | — | B5 尚未交付「高风险回归」的整改和验收证据 |
| BE-03 | 工具 | 待实施 | — | — | — | B5 尚未交付「失败与通过判定」的整改和验收证据 |
| BE-04 | 工具 | 待实施 | — | — | — | B5 尚未交付「成组测试」的整改和验收证据 |
| BE-05 | 本地 | 待实施 | — | — | — | B5 尚未交付「视觉验收」的整改和验收证据 |
| BE-05 | 在线 | 待实施 | — | — | — | B5 尚未交付「视觉验收」的整改和验收证据 |
| BE-05 | 管理端 | 待实施 | — | — | — | B5 尚未交付「视觉验收」的整改和验收证据 |
| BE-05 | 分享页 | 待实施 | — | — | — | B5 尚未交付「视觉验收」的整改和验收证据 |
| BE-05 | 离线 | 待实施 | — | — | — | B5 尚未交付「视觉验收」的整改和验收证据 |
| BE-06 | 本地 | 待实施 | — | — | — | B5 尚未交付「接口验证约束」的整改和验收证据 |
| BE-06 | 本机 | 待实施 | — | — | — | B5 尚未交付「接口验证约束」的整改和验收证据 |
| BE-06 | 代理 | 待实施 | — | — | — | B5 尚未交付「接口验证约束」的整改和验收证据 |
| BE-07 | 工具 | 待实施 | — | — | — | B5 尚未交付「规则同步」的整改和验收证据 |
| BE-08 | 在线 | 待实施 | — | — | — | B5 尚未交付「跨账号隔离复现」的整改和验收证据 |
| BE-09 | 本地 | 待实施 | — | — | — | B5 尚未交付「跨项目隔离复现」的整改和验收证据 |
| BE-09 | 在线 | 待实施 | — | — | — | B5 尚未交付「跨项目隔离复现」的整改和验收证据 |
| BE-10 | 本地 | 待实施 | — | — | — | B5 尚未交付「保存与冲突复现」的整改和验收证据 |
| BE-10 | 在线 | 待实施 | — | — | — | B5 尚未交付「保存与冲突复现」的整改和验收证据 |
| BE-11 | 本机 | 待实施 | — | — | — | B5 尚未交付「资源回收复现」的整改和验收证据 |
| BE-11 | 代理 | 待实施 | — | — | — | B5 尚未交付「资源回收复现」的整改和验收证据 |
| BE-12 | 工具 | 待实施 | — | — | — | B5 尚未交付「对外制品复现」的整改和验收证据 |

## B6 · ME 成效统计（P1）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| ME-01 | 工具 | 待实施 | — | — | — | B6 尚未交付「任务边界」的整改和验收证据 |
| ME-02 | 工具 | 待实施 | — | — | — | B6 尚未交付「时间统计」的整改和验收证据 |
| ME-03 | 工具 | 待实施 | — | — | — | B6 尚未交付「规模统计」的整改和验收证据 |
| ME-04 | 工具 | 待实施 | — | — | — | B6 尚未交付「模型统计」的整改和验收证据 |
| ME-05 | 工具 | 待实施 | — | — | — | B6 尚未交付「技能与测试成本」的整改和验收证据 |
| ME-06 | 工具 | 待实施 | — | — | — | B6 尚未交付「协调成本」的整改和验收证据 |
| ME-07 | 工具 | 待实施 | — | — | — | B6 尚未交付「上下文成本」的整改和验收证据 |
| ME-08 | 工具 | 待实施 | — | — | — | B6 尚未交付「验证效率」的整改和验收证据 |
| ME-09 | 工具 | 待实施 | — | — | — | B6 尚未交付「端到端质量」的整改和验收证据 |
| ME-10 | 工具 | 待实施 | — | — | — | B6 尚未交付「隐私与权限」的整改和验收证据 |
| ME-11 | 工具 | 待实施 | — | — | — | B6 尚未交付「首轮失败统计」的整改和验收证据 |
| ME-12 | 工具 | 待实施 | — | — | — | B6 尚未交付「相同候选重跑统计」的整改和验收证据 |
| ME-13 | 工具 | 待实施 | — | — | — | B6 尚未交付「推送总耗时」的整改和验收证据 |

## B6 · CP 容量与模型（P2）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| CP-01 | 工具 | 待实施 | — | — | — | B6 尚未交付「额度读取」的整改和验收证据 |
| CP-02 | 工具 | 待实施 | — | — | — | B6 尚未交付「容量预案」的整改和验收证据 |
| CP-03 | 工具 | 待实施 | — | — | — | B6 尚未交付「外部费用」的整改和验收证据 |
| CP-04 | 工具 | 待实施 | — | — | — | B6 尚未交付「模型选择」的整改和验收证据 |

## B7 · OB 真实对照（P2）

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| OB-01 | 工具 | 待实施 | — | — | — | 需在规则启用后取得真实交付样本 |
| OB-02 | 工具 | 待实施 | — | — | — | 需在规则启用后取得真实交付样本 |
| OB-03 | 工具 | 待实施 | — | — | — | 需在规则启用后取得真实交付样本 |
| OB-04 | 工具 | 待实施 | — | — | — | 需在规则启用后取得真实交付样本 |
| OB-05 | 工具 | 待实施 | — | — | — | 需在规则启用后取得真实交付样本 |

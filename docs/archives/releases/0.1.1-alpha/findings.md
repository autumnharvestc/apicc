# 0.1.1-alpha 发布前问题单

2026-12-27 · 基线 5ca09483 · [审查结论](README.md) · [复核证据](observations.md) · [修复验收顺序](retest.md)

按正常用户操作的后果分级。P0 表示可能重复产生业务副作用、失去对执行的控制或给自动化错误的成功信号。P1 为发布前应修复或收回相关交付承诺的缺口。P2 为影响定位、可理解性或接入的缺陷。以下描述候选现状，未把发现时间当作引入版本。编号用于分派和复验。**所有问题仍开放**。

## 立即阻断

### RA-01　P0　压测授权第二个目标时重发已经到达的 POST

实机复现，Windows 本地打包客户端。创建静态 HTTP 用例，开启跟随重定向，最多 2 次。A、B 均为隔离的回环服务，使用不同端口。A 收到 `POST /initial` 后回 303，指向 B 的 `/final`。普通计划固定 1 VU、1 次迭代。预览只列 A，预检时零收件。确认后再按界面选择“仅本次运行”。

| 时点 | A 的累计 POST | B 的累计 GET | 最近运行与报告 |
| --- | ---: | ---: | --- |
| 预览 A | 0 | 0 | 0 份 |
| 提示 B 尚未确认 | 1 | 0 | 0 份，界面已显示“已收尾” |
| 确认 B 之后 | 2 | 1 | 1 份，1 次迭代、1 次逻辑请求、2 次 HTTP 交换、通过、执行完整 |

首次 POST 的业务副作用可能已经发生。第二次点击只提示授权目标，用户看不到将从头执行的含义。后一次报告的 2 次交换在其自身范围内成立，但先前已经发送的 1 次没有报告。重读工作区 91 份 YAML，前后摘要相同。

- [首次确认后的界面](evidence/redirect-confirm.png) · [后一次报告](evidence/redirect-report.png)
- [HTTP 客户端](../../../../packages/core/src/http/client.ts#L481) 在首站应答后检查目标。[主进程](../../../../apps/desktop/src/main/stressController.ts#L294) 对非 Key 计划在保存前抛出目标确认错误。[前端](../../../../apps/desktop/src/renderer/src/stores/stress.ts#L546) 重新发起执行。[提示条件](../../../../apps/desktop/src/renderer/src/components/StressPanel.vue#L425) 只看动态目标。
- 验收要求为已发出的请求保留原执行标识和部分报告。不得将“授权新目标”解释成允许重发。无法安全续跑时停止，明确展示已发请求及从头重跑的副作用，再由用户另行发起。补上拒绝、重复点击、GET/POST、307/308、静态和动态地址、普通与 Key 计划的回归。继续核对在线本机与代理，不能由本地结果推断。

### RA-02　P0　关闭项目后模块继续发送请求，重开失去停止入口

实机复现。干净项目内有 3 条 GET，首条应答延迟 12 秒。在“运行 → 发起任务 → 模块用例”点击运行，首条到达后点击项目标签 ×。关闭前存在“取消”按钮，关签成功时只有第 1 条收件。重新打开该项目进入运行页，显示“选择左侧模块，查看用例范围”，“取消”按钮消失。探针在此时立即核对，服务只收到前两条，第 3 条仍未发出。截图在该次取样后渲染。服务实际收件为 `/q3/0`、`/q3/1`、`/q3/2`，相对时间 0、12022、15034 ms。13 份定义文件前后一致。

- [在途界面](evidence/module-active.png) · [重新打开](evidence/module-reopen.png)
- [关签清理](../../../../apps/desktop/src/renderer/src/App.vue#L438) 删除了项目位置。[本地运行入口](../../../../apps/desktop/src/renderer/src/components/LocalRunLaunch.vue#L274) 依赖其中的活动标识。[运行状态](../../../../apps/desktop/src/renderer/src/stores/run.ts#L57) 仍在处理模块。
- 验收要求在关签前提供留在项目和停止后关闭，或将存活任务移交给可访问的任务中心。重开应能继续查看和停止同一任务。明确停止后检查后续零新增收件、在途收尾和终态。用例、套件、工作流、压测与在线代理的关闭行为分别核对。

### RA-03　P0　上层脚本失败，自动化仍然拿到通过

同一份合成项目，单个 GET 断言通过，在模块后置脚本中抛出唯一标记异常。本场仅针对合成脚本，在隔离配置显式启用 `--allow-run --local-profile trusted-core-script`，运行真实 stdio MCP，再用平台 SDK 查原任务。原连接读到 `passed`、通过 1、失败 0、失败条目 0，重连仍为 `passed / archived`。服务只收到 1 次。另用同一保存定义直接调用交付包内 Core 作为对照，返回 `failureKind=script` 和标记异常，仍有 1 行通过、0 行失败。对照独立增加 1 次收件。两次结果不能混为同一执行。

- [Core 调试结果](../../../../packages/core/src/debug/service.ts#L320) 保留顶层错误。[MCP 判定](../../../../packages/cli/src/mcp/ownedRuns.ts#L45) 和[报告摘要](../../../../packages/cli/src/mcp/reportSections.ts#L127) 仅靠通过/失败行数不能表达这一类失败。另见[已有单元反例](../../../../packages/core/tests/debug/service.test.ts#L809)。
- 验收要求请求行仍为通过，整次明确显示“模块后置脚本失败”，失败原因脱敏。原会话、重连、历史、SDK、CLI 退出状态及示例一致。补测模块和文件夹、前置和后置、零行及多行。

## 数据、授权与可恢复性

### RA-04　P1　关闭项目静默丢失 Mock 草稿

在无其他草稿的本地项目打开项目工具的 Mock，新增规则，将延迟填为 4321 ms。关闭面板重开仍为 4321；再次关闭面板，关闭项目标签，未见保存或放弃确认。重开项目和面板后，新增规则编辑器已消失。没有启动服务或写入规则。[填写时](evidence/mock-before.png) · [重开后](evidence/mock-after.png)

[组件上报](../../../../apps/desktop/src/renderer/src/components/MockPanel.vue#L283) 和[关闭回收](../../../../apps/desktop/src/renderer/src/App.vue#L426) 之间缺少统一保护。项目关闭、工作区切换、退出、删除和保存中关闭应基于同一个草稿集合。验证取消后原内容仍在，只有明确放弃才释放。应用退出是另一路径，仍需复验。

### RA-05　P1　项目移组后历史版本读不回来

在线项目在分组 1 保存版本 1，用打包客户端的真实解析器读取成功。通过组织管理服务移至分组 2，再读取，当前资产组号为 2，版本 1 的快照组号为 1。当前资产可读，历史读取抛出 `online-project-scope-mismatch`。移回原组后同一历史又可读。此次使用实际服务和打包模块，未把它计为点击桌面恢复成功。

[移动项目](../../../../server/src/main/java/com/autumnharvestc/server/store/ProjectRepo.java#L108) · [客户端范围校验](../../../../apps/desktop/src/main/online/projectAssets.ts#L5) · [版本读取](../../../../apps/desktop/src/main/online/revisions.ts#L32) · [命令行同类路径](../../../../packages/cli/src/automation/versions.ts#L41)。建议同时表示当时来源与当前归属，对稳定项目身份、契约身份、当前授权分别校验。禁止直接删掉跨组防错。移动前后的历史、比较、检查点和恢复分别验，恢复预览后发生移动必须拒绝旧确认。

### RA-06　P1　删除项目后代理还保留不存在的项目

隔离 Compose 实例，建项目 1、2，将新节点分配给 2，删除 2。目录只剩 1，分配接口仍返回 2。按管理台全量保存语义追加 1，服务返回 404 `project_not_found`。源码显示[管理页](../../../../apps/admin-web/src/views/AgentsView.vue#L175)按当前项目生成选项，推断无法从列表取消已删除项。此次 404 来自服务请求，未在管理台实际点击保存。

[项目删除](../../../../server/src/main/java/com/autumnharvestc/server/workspace/ProjectService.java#L122) · [授权保存](../../../../server/src/main/java/com/autumnharvestc/server/execution/agent/AgentService.java#L106) · [管理台选中项](../../../../apps/admin-web/src/stores/agents.ts#L52)。在删除事务中清理项目分配、默认代理及其他引用。补齐旧库清理并验证变更后仍保留有效但当前用户不可见的授权。

### RA-07　P1　删除工作区后平台授权不能再次保存

同一隔离节点授权工作区 1、2，删除 2。实际目录只剩 1，服务仍返回授权 1、2。按旧 ID 集合直接请求服务保存返回 404 `workspace_not_found`。界面影响依据[提交逻辑](../../../../apps/admin-web/src/views/AgentsView.vue#L92)推断。与项目分配是两个独立入口。核对[工作区删除](../../../../server/src/main/java/com/autumnharvestc/server/workspace/WorkspaceService.java#L125)与[节点授权](../../../../server/src/main/java/com/autumnharvestc/server/execution/agent/AgentService.java#L81)。修后验证平台管理员可以重新分配，影响预览排除已删除对象。

### RA-08　P1　删除项目不释放定时任务额度

隔离在线场设置工作区额度为 1，项目 A 新建一条次日执行、保持暂停的计划。删除 A 返回 204。节点影响查询的计划数仍为 1，关联项目数和默认代理计数也未下降。向 B 发送新建请求首先返回 409 `schedule-capacity`。为隔离“额度检查是否先拒绝”这条路径，B 使用原准备材料，不据此推论 B 更换为自己材料后已能成功。该计划没有到点，未发出业务请求。

[计数](../../../../server/src/main/java/com/autumnharvestc/server/execution/scheduling/ScheduleRepo.java#L21) · [创建顺序](../../../../server/src/main/java/com/autumnharvestc/server/execution/scheduling/ScheduleService.java#L19) · [代理影响](../../../../server/src/main/java/com/autumnharvestc/server/execution/agent/AgentImpact.java#L38)。删除时终结未来调度，释放在用额度并保留已发生的历史。回归用 B 自有有效材料成功建新计划，重启及原时间到点后验证 A 零收件。

### RA-09　P1　照抄备份说明有取空卷的风险

在只改项目名、回环端口、容器名和镜像标签的 Compose 场中，配置解析和实际挂载均为 `<项目名>_apicc-data`，而[说明](../../../deploy.md#数据与备份)给的是 `-v apicc-data:/data`。[Compose 定义](../../../../deploy/docker-compose.yml#L16) 未固定外部卷名。没有故意创建或访问名为 apicc-data 的其他卷。另见 [server/README.md](../../../../server/README.md#L83) 对旧数据目录的破坏性操作建议。不能将它作为通用升级步骤。

本次从实际挂载停写复制到新卷，核对数据库文件非空、字节相同并在新实例重新登录，保留的项目仍在，已删项目未复活。建议先查实际挂载和数据库位置，明确独立保管密钥和执行账本，备份后强制独立试恢复。版本迁移需使用旧版真样本另验。

## 接入与交付

### RA-10　P1　20 项通过，21 项整批未知

每次使用新建的独立本地项目，每个用例对应不同 GET 路径，每个目标仅一条 base 用例。通过 SDK 的集合预览、确认、状态回读和重连，核对实际服务收件以及只读打开的本场执行记录。

| 用例数 | 服务收件 / 不同路径 | 分项判定与留存 | 集合结果 |
| ---: | --- | --- | --- |
| 20 | 20 / 20 | 20 份通过且已归档 | 成功 |
| 21 | 21 / 21 | 20 份通过且已归档，首份通过但报告过期 | 20 项成功、1 项未知，整批未知 |

以上走 SDK → stdio MCP 通道，未将 SDK 错误码算作 CLI 进程返回。第二次独立复现时检查 `PlatformError.receipt`。执行与查询均抛 `tool_error`，原回执含 `unknown`。重连读首项为 `passed / expired`，回查没有重发。[报告保留](../../../../packages/cli/src/mcp/retainedRuns.ts#L129) 和[集合回读](../../../../packages/cli/src/automation/collection.ts#L125) 把报告可用性与执行结论绑定。应保留最小分项结论，仅将明细标过期，不能凭收件成功推定断言成功。回归 19、20、21、接近上限、首项失败、取消、中断、重连、失败重跑预览。

### RA-11　P1　SDK 按目标版本打包失败

隔离目录复制真实平台 SDK 源码、编译和打包脚本、清单与许可证。复用同一个编译器，`0.1.0` 返回 0，仅将包版本改为 `0.1.1-alpha` 即在[文件名判断](../../../../packages/cli/scripts/pack-platform.mjs#L19)抛 `Unexpected package name`，退出 1。[既有测试](../../../../packages/cli/tests/platform-artifact.test.ts#L13) 同样只接受数字和点。按清单生成预期文件名并精确比较，验证 alpha 包的离线安装、类型、两个导出入口和实际项目调用。若 SDK 保持独立版本，需明确交付配对。

### RA-12　P1　官方插件示例与预发布宿主不兼容

用[示例清单](../../../../examples/plugin-sdk-v1/apicc-plugin.json#L8)和[真实兼容检查](../../../../packages/core/src/plugins/compatibility.ts#L30)分别传入 0.1.0、0.1.1-alpha、0.1.1，仅目标预发布版本得到 `host_incompatible`。这是兼容性函数实测，非完整安装。检查[脚手架](../../../../packages/cli/src/create-plugin.ts#L25)的默认范围与写死的自检宿主。只显式支持已经验证的预发布版本，不放开全部预发布版本。用生成、构建、自测、真实安装、加载、禁用、卸载闭环验收。

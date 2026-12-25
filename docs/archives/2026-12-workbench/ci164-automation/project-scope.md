# 项目隔离与命令约定

2026-12-25 · 基线 0863db7d · 本页保留立项时的隔离约束和拟议拼写。实际入口请使用[命令行调用说明](../../../cli-automation.md)、[标准输入输出 MCP](../../../mcp.md)及[远程 MCP](../../../remote-automation.md)。[专题](README.md) · [范围 I01](requirements.md#i01) · [私有状态 I02](requirements.md#i02) · [跨项目 I03](requirements.md#i03)

## 为什么要在命令层解决

现有 [CLI 定位](../../../../packages/cli/src/workspace.ts)已使用含分组和项目的完整路径。[在线 profile](../../../../packages/cli/src/mcp/profiles.ts)已有服务、成员、允许的项目和配置代次。仍需把这些信息贯穿发现、选择、执行、保存、历史、取消和导出。

一个确定的例子是[归档读取](../../../../packages/cli/src/mcp/reports.ts)。工作区的 `.apicc/runs` 先枚举至多 100 份 JSON、1000 个目录项，再读取内容核对归属。因此 A 有 1 份而 B 有 100 份时，A 请求第一页也会受 B 影响。初审实测过 101 份的上限，A/B 分布为据此新增的回归条件。没有据此认定已经发生跨项目数据泄露。

## 命令怎样选择项目

1. 安装检查、登录和来源发现有自己的作用域。列项目只给获授权的摘要、可读路径和项目引用，允许按名称搜索。调用方可从一个工作区或授权连接开始，不用先找内部 ID。
2. 日常项目命令一次只操作一个项目。本地显式给 `--workspace`，在线显式给 `--online-profile`，二选一。`--project` 使用该来源发现的稳定引用。脚本可用确定的完整定位或已锁定单项目的配置简写，必须能证明唯一归属。不得按第一个匹配、最近访问、当前桌面标签或文件所在目录猜项目。
3. 交互式选择可列候选再确认。非交互模式遇到缺失、重名、过期、参数冲突就返回可处理的错误和下一步，不挂起等待输入。配置、环境变量、旧路径、项目引用与资产文件指向不同项目时一律拒绝，不用参数优先级掩盖冲突。
4. 本地完整身份包含规范化根目录、工作区、分组、项目和当前运行主体。在线包含服务实例、授权主体、工作区、分组和服务项目，并核对契约项目归属。改名保持稳定身份，移动或快照改变后重新检查版本。独立克隆的私有状态分离，同目录别名归一。项目引用仅用于定位，每次操作仍须验证当前授权。
5. `--location` 只描述执行位置，不参与选择项目。`local` 指 CLI 或 stdio MCP 的运行机器。`agent` 须给出该项目可用的代理选择。远程 MCP 只能把业务执行交给授权代理。代理故障、材料只在本机或运行时不兼容时明确失败。读取资产、编写定义和查询报告不要求有空闲代理。

## 同一个工作区的两个项目

以下是拟议 Bash 示例。示例变量取自前一步结果，演示选项位置和作用域，不要求把 UUID、路径或敏感值硬编码进流水线。`--output json` 是全局机器结果选项。保留旧 `export --output <路径>` 的文件含义，提供无歧义的文件选项；不能把文件名当结果格式或反过来。

```sh
# 找出“商城 / 订单”和“供应链 / 订单”的两个项目引用 A、B
apicc --workspace "$WS" --output json projects list --name 订单
apicc --workspace "$WS" --project "$A" suites list --name 冒烟
apicc --workspace "$WS" --project "$B" suites list --name 冒烟

# 套件 SA 与环境 EA 均来自 A。先预览，再执行
apicc --workspace "$WS" --project "$A" environments list
apicc --workspace "$WS" --project "$A" suites preview "$SA" --env "$EA" --location local
apicc --workspace "$WS" --project "$A" suites run "$SA" --env "$EA" --location local
apicc --workspace "$WS" --project "$A" runs get "$RUN_A"

# 反例。两个命令均应被拒，不能显示 A 的详情或停止 A 的任务
apicc --workspace "$WS" --project "$B" suites run "$SA" --env "$EA" --location local
apicc --workspace "$WS" --project "$B" runs cancel "$RUN_A"
```

## 在线项目和无人值守作业

```sh
apicc --online-profile team-ci --output json projects list
apicc --online-profile team-ci --project "$P" agents list
apicc --online-profile team-ci --project "$P" cases list --method GET --name 正常响应
apicc --online-profile team-ci --project "$P" environments list
apicc --online-profile team-ci --project "$P" runs prepare --target "$CASE" --env "$ENV_P" --location agent --agent "$AGENT_P"
apicc --online-profile team-ci --project "$P" runs start --ticket "$TICKET" --intent "$INTENT"
apicc --online-profile team-ci --project "$P" runs wait "$RUN_P"
apicc --online-profile team-ci --project "$P" reports get "$REPORT_P"
```

`P` 来自该服务的授权项目列表。`CASE` 包含接口和用例范围，`ENV_P` 是同一项目环境。准备回执须展示真实项目、环境、目标摘要、执行位置和固定版本。启动前有单独授权检查。断线后新进程用原项目和运行引用继续等，未收到接纳回执时按原意图查证。`wait` 超时只说明等待结束。项目、环境或代理变化都要重新准备。可将同一套操作嵌入已有 CI，禁止用共享的全局“当前项目”文件传递状态。

## 跨项目与其他入口

```sh
# 两个明确项目之间复制接口。先看差异及依赖，随后在目标项目确认
apicc --workspace "$WS" --project "$B" apis copy --from-project "$A" --source "$API_A" --into "$FOLDER_B" --preview
apicc --workspace "$WS" --project "$B" changes apply "$PROPOSAL_B" --confirm
```

复制只在产品支持的同工作区或同一在线会话边界内进行。源需读权，目标需写权，应用前重验两端版本、引用和权限。预览新 ID、名称冲突、缺失依赖和明确排除的私有值。跨项目普通移动、混合批量写入、借用他方计划或授权均拒绝。新建项目的导入显式选择目标工作区及分组，定向合并必须指定已有项目。导入或共享不会扩大后续命令的授权。

| 入口 | 调用方式与边界 |
| --- | --- |
| stdio MCP | 宿主固定根或已登录配置，可锁定一个项目。多项目调用显式传项目引用，不能通过工具改来源。旧 `run-case` 仍验完整归属 |
| 远程 MCP | 服务按本次身份和请求校验授权项目。项目选择不能改变其他会话。无任意服务器文件读取、Shell、自由网络请求或后台安装插件工具 |
| 平台 SDK | 连接可共用。通过 `client.project(refA)`、`client.project(refB)` 建立独立实例，所有分页、流式结果、作业及取消句柄绑定原实例的项目，禁止进程级可变当前项目 |
| 服务端、执行代理 | 从授权上下文、快照和任务重验归属。消息中的项目号、调用方持有的引用、共享网络和代理身份都不能单独代替授权 |

## 哪些可以共用

| 范围 | 可以复用 | 必须分开 |
| --- | --- | --- |
| 安装或个人 | 程序、受支持的运行时、插件包、个人连接配置 | 绑定、批准、启用状态、模型外发选择、凭据及会话。个人秘密不进入项目、日志或命令行 |
| 团队或组织 | 明确授权的执行代理、模板、共享资产和材料 | 项目授权、实际版本、使用范围和审计。共享使用权不授予查看秘密或操作其他项目的权力 |
| 项目 | 按权限共享定义、项目内报告和固定副本 | 接口、环境、用例、数据集、套件、流程、计划、版本、资料、同步源、成员链接和通知不得仅凭同名复用 |
| 主体与任务 | 同一明确调试会话内允许的状态 | 草稿、Cookie、变量、网络、运行凭据、缓存、附件、压测数据分片、基线、输出、临时文件和清理范围。长任务绑定启动快照 |
| 引用与历史 | 同一授权项目中允许重连的稳定回执 | 列表游标、目标、票据、意图、任务、报告、提案和确认逐次验归属。稳定任务可在重新认证后查证，旧授权和旧确认不能复活 |

工作区内的默认输出以来源及项目分区，再用运行身份区分并发产物。自定义导出路径须避免同名覆盖。历史迁移保留原件，可确认归属的建立项目索引，歧义、损坏、过期分别说明，不能静默归给当前项目。计数、分页、诊断、限额、回收同样要按归属处理。共享资源的整体容量约束须独立说明。

项目隔离是工具与平台的业务约束。直接拥有本地目录读写权的外部进程仍受操作系统的文件权限管理。

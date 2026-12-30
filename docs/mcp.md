# MCP 服务器（agent 接入）

ApiTern 内置 stdio MCP（Model Context Protocol）服务器，固定本地工作区或获授权的在线成员来源。旧版接入背景见 [AI 与 MCP 使用说明](f7e-ai-mcp.md)。当前的项目归属、保留范围和对账方式以本页为准。远程托管连接见[远程接入](remote-automation.md)。

- 传输：stdio（JSON-RPC 由官方 MCP SDK 承接），**stdout 是协议通道**，人类可读日志一律走 stderr
- 默认只读：资产/运行/报告工具可用，保留旧本地 `list-apis` / `get-api-design`；`prepare-run` / `start-run` / `cancel-run` 及旧本地 `run-case` 仅在 `--allow-run` 启动时注册
- 安全边界：工具只能访问固定本地根或在线 profile 的项目 allowlist；不能选择任意文件路径、秘密或自由请求。源工作区不因 AI 候选自动写入；宿主私有运行结果与在线意图 journal 是有界持久数据，不应理解为整个宿主零落盘

## 用独立客户端完成一次回归

CLI 和 MCP 服务都可以在无桌面环境中运行。安装构建方提供的本地 CLI 包及配套依赖，或在仓库根目录安装锁定依赖，依次构建 plugin-sdk、core、execution 和 cli。用 `node "$env:APITERN_CLI_JS" doctor` 核对实际 Node、V8 和构建版本。支持安装的 Node 版本未必允许执行受控脚本。检查时使用与执行命令相同的 Node。

将[宿主示例](../packages/cli/examples/stdio-project.mjs)复制到独立 Node 工程，安装 `@modelcontextprotocol/sdk` 和[平台 SDK](../packages/cli/platform-sdk/README.md)。配套版本为 Node 22.19.0 或以上、MCP SDK 1.30.0 和 0.1.1-alpha 版 CLI 与平台 SDK。以下命令使用 PowerShell。先把 `APITERN_CLI_JS` 设为已安装 CLI 的 `dist/bin.js` 绝对路径，`APITERN_WORKSPACE` 设为隔离测试工作区目录。

```powershell
$scope = @('--cli', $env:APITERN_CLI_JS, '--workspace', $env:APITERN_WORKSPACE)
node ./stdio-project.mjs @scope
$project = Read-Host '复制选定项目行末的 project 引用'
node ./stdio-project.mjs @scope --project $project
$target = Read-Host '按模块、接口和用例核对后复制 target 引用'
node ./stdio-project.mjs @scope --project $project --target $target
```

第三条 Node 命令只准备并释放票据。核对预览中的目标源站、接口路径、请求来源、版本、环境和执行位置。若源站依赖运行时变量，示例显示「目标源站未解析」。请先在可信配置中确认变量与最终目标。确认允许调用测试服务后，单独运行下面两条命令。回查会使用新的宿主进程。

```powershell
$intent = [guid]::NewGuid().ToString()
node ./stdio-project.mjs @scope --project $project --target $target --approve --intent $intent
$run = Read-Host '复制运行编号'
node ./stdio-project.mjs @scope --project $project --run $run
```

执行与回查命令只在报告已归档、汇总完整且所有行明确通过时返回 0。确认失败、取消、中止或跳过时返回 1。超时、未知、未采集、缺少计数或已过期时返回 2，保留原项目与运行编号回查。若仅取得提交意图，可使用 `--run "intent:$intent"` 查原请求。回查不会自动重发，等待超时也不会取消原任务。

在线模式把 `--workspace` 及其值换成 `--profile` 和已登录配置名。使用操作系统凭据存储时无需指定令牌。若登录配置引用环境变量，示例宿主还需传入 `--token-env APITERN_MEMBER_TOKEN`，将示例中的名称换成该配置登记的变量名。只传变量名，不要把值放进参数、日志或工程文件。宿主按名称传给 CLI 子进程，其余业务变量不会自动继承。

同名重新登录会先验证新身份，再退出原配置对应的本机托管设备。若旧设备注销未确认，新登录会尝试退出，原配置保留。用 `apitern mcp-profile status <名称>` 查看当前主体、设备编号和期限。需要单独处理时，在原账号的安全页核对同一设备编号和登录时间，再撤销对应设备。旧服务未提供设备编号时按登录时间核对。`apitern mcp-profile logout <名称>` 直接注销托管设备，不依赖工作区发现。若断连导致服务端结果未确认，本地配置仍会清除，请到安全页核对。外部令牌和委托配置仅移除本地引用，需要在签发端另行撤销。

解除项目 OAuth 档案会停止自动获取与刷新，操作系统里已有的 Bearer 仍保留。若还要移除已绑定的凭据，先核对工作区、项目路径和环境，再通过凭据编辑器或 `credentials remove` 单独删除。

选代理前先在该项目调用 `list-assets`，指定 `kind=agents`，核对返回的健康状态和执行权限。在预览和执行两步同时传 `--agent` 及代理 ID。指定环境也要在两步都带上 `--environment` 及当前项目下的环境 ID。示例默认本机，找不到匹配项即拒绝。已获得接纳回执后只回查原运行。提交中断时先用原项目和 `intent:<原意图>` 调用 `get-run` 对账，无法判定时保留原意图，不自动补发。

## 授权与数据范围

- 一个宿主只打开一个来源。首次调用 `list-assets` 不传项目，选定后对每次调用传同一 `projectRef`。资产用 `assetRef` 查详情，执行用 `targetRef`。三个引用不能混用。项目更名或修改定义后重新发现目标。下一页沿用原项目、筛选与返回的游标。
- 分别通过 `--allow-run`、`--allow-write`、`--allow-stress`、`--allow-ai` 开启需要的能力。客户端用 `tools/list` 读取本连接实际可调用的操作。写入、压测和 AI 外发仍要满足各自的预览、确认和授权条件。
- 准备与丢弃不执行业务请求。选择环境和位置后调用 `prepare-run`，复核后再 `start-run`，取消准备使用 `discard-run`。等待超时仅停止等待。停止已提交任务须显式 `cancel-run` 并核对最新状态。
- 保留目录、执行票据、摘要和详细报告有不同期限与上限。原宿主退出后，在线代理任务可继续运行。本机任务依赖发起进程，不能承诺断开后继续。本机在同一设备、来源、用户和项目下可重读已保留的摘要。已释放的正文、未采集的字段和过期明细不会通过查询重新生成。需要完整报告时，应在原执行或保留期内另存。
- 查阅运行历史不会重放请求。变更提案 `changes-preview` 只产生草稿，使用返回的提案号与确认值执行 `changes-apply`。旧版本冲突时用 `changes-get` 复核原差异，重新预览后才能写入。

## 客户端配置

本机标准流服务握手名为 `apitern`，远程服务为 `apitern-remote`。客户端的连接名可自定，原来名为 `apicc` 或 `apicc-remote` 的连接可以保留，旧命令 `apicc` 也仍可启动标准流服务。如果客户端校验握手名，应更新其允许列表。保留用户目录下的 `~/.apicc/mcp/profiles.json`、操作系统凭据和原 `--token-env` 变量名，既有授权无需重建。迁移连接名不会添加项目权限，仍需核对所选项目和工具范围。

在 MCP 客户端的 mcpServers 配置（如 Claude Desktop 的 `claude_desktop_config.json`、Cursor 的 `mcp.json`）中加入：

```json
{
  "mcpServers": {
    "apitern": {
      "command": "node",
      "args": [
        "<仓库绝对路径>/packages/cli/dist/bin.js",
        "mcp",
        "--workspace",
        "<你的工作区绝对路径>"
      ]
    }
  }
}
```

开启保存目标执行工具——AI 触发网络请求须显式 opt-in，建议客户端为 start/cancel 等副作用另启人工确认：

```json
{
  "mcpServers": {
    "apitern": {
      "command": "node",
      "args": [
        "<仓库绝对路径>/packages/cli/dist/bin.js",
        "mcp",
        "--workspace",
        "<你的工作区绝对路径>",
        "--allow-run"
      ]
    }
  }
}
```

说明：

- `command` 用 `node` + 产物绝对路径，跨平台（含 Windows）最稳；类 Unix 下也可给 `bin.js` 赋执行权限后直接作为 command
- `--workspace` 必须指向含 `apicc.workspace.yaml` 的目录，建议绝对路径；服务器启动时校验，缺失即报错退出
- 配置修改后重启客户端生效

自建远程服务时，用与 CLI 配套的 Node 执行 `node ./packages/cli/dist/mcp/remoteMain.js`。先提供 `APITERN_MCP_SERVER`、`APITERN_MCP_PUBLIC_ORIGIN`、`APITERN_AUTOMATION_GATEWAY` 和 `APITERN_MCP_PRIVATE_ROOT`。只监听回环地址，`APITERN_MCP_PORT` 默认为 3901。旧 `APICC_` 前缀对应的同名设置继续有效。服务地址与网关凭据必须至少有一组使用相同前缀。双写时原始值必须一致，混搭或冲突时启动失败。网关凭据只交给远程服务，客户端使用独立委托令牌。HTTPS 代理、审批与授权条件见[远程接入](remote-automation.md)。

## 旧入口的迁移

旧用法仍适用于可唯一确定项目的本地工作区。多项目调用应先从授权列表取得项目引用。旧宿主逐步迁移后再关闭兼容工具，当前没有设置自动停用日期。

| 旧操作 | 新调用顺序 | 限制 |
|---|---|---|
| `list-apis` | `list-assets` 选择项目，再查 `kind=api` | 不用显示名消除歧义 |
| `get-api-design` | `get-asset` 使用本项目的资产引用 | 旧路径和显式项目必须一致 |
| `run-case` | 按父接口查 `kind=case`，准备、启动、查运行与报告 | 旧入口仅用于本地 base，未选环境，需启用运行权限 |

stdio 的标准输出仅承载协议帧。正常关闭由客户端关闭传输，排查进程问题时检查标准错误。客户端不应将协议日志、授权或业务报文写入共享目录。

## 同一发行包在 Windows 和 Linux 读取 Git 来源

发行时从已构建当前候选的 Windows 工作树运行 `pnpm -C packages/execution pack --pack-destination ../../local/release`。该版本压缩包包含 Windows 受控进程辅助程序及其清单，Linux 在同一包中使用原生进程组。仅在 Linux 构建的执行包缺少 Windows 辅助程序，可用于本机测试。Windows 若出现 `SYNC_PROCESS_HELPER_UNAVAILABLE` 或 `SYNC_PROCESS_HELPER_INVALID`，重新安装来源和摘要已核对的完整发行包。不要从其他版本拷贝单个可执行文件。两平台仍需安装受支持的本机 Git，SSH 来源另需 OpenSSH。

发行验证在两个系统分别准备相同源码、已构建依赖和对应系统的离线依赖缓存。将上述同一个执行包复制到两端，使用发行端记录的 SHA-256。将 `APICC_EXECUTION_CANDIDATE` 指向本机候选压缩包绝对路径，`APICC_EXECUTION_CANDIDATE_SHA256` 设为该 64 位十六进制摘要，`APICC_TEST_GIT` 设为可信的 Git 可执行文件绝对路径。运行 `pnpm -C packages/cli exec vitest run tests/cli-package.test.ts`。测试从全新消费目录通过已安装的 `@apitern/execution/source-host` 读取本机回环 HTTPS 临时仓库，核对提交、文件内容和进程资源释放。未指定候选时只核对当前平台从源码打包的结果，不作为两平台使用同一发行包的凭证。测试环境变量不改变实际宿主的同步策略或工具设置。

# MCP 服务器（agent 接入）

apicc 内置 stdio MCP（Model Context Protocol）服务器，固定本地工作区或获授权的在线成员来源。旧版接入背景见 [AI 与 MCP 使用说明](f7e-ai-mcp.md)。当前的项目归属、保留范围和对账方式以本页为准。远程托管连接见[远程接入](remote-automation.md)。

- 传输：stdio（JSON-RPC 由官方 MCP SDK 承接），**stdout 是协议通道**，人类可读日志一律走 stderr
- 默认只读：资产/运行/报告工具可用，保留旧本地 `list-apis` / `get-api-design`；`prepare-run` / `start-run` / `cancel-run` 及旧本地 `run-case` 仅在 `--allow-run` 启动时注册
- 安全边界：工具只能访问固定本地根或在线 profile 的项目 allowlist；不能选择任意文件路径、秘密或自由请求。源工作区不因 AI 候选自动写入；宿主私有运行结果与在线意图 journal 是有界持久数据，不应理解为整个宿主零落盘

## 用独立客户端完成一次回归

CLI 和 MCP 服务都可以在无桌面环境中运行。安装项目发布的 CLI 及配套依赖，或在仓库根目录安装锁定依赖，依次构建 plugin-sdk、core、execution 和 cli。用 `node "$APICC_CLI_JS" doctor` 核对实际 Node、V8 和构建版本。支持安装的 Node 版本未必允许执行受控脚本。检查时使用与执行命令相同的 Node。

将[宿主示例](../packages/cli/examples/stdio-project.mjs)复制到独立 Node 工程，安装 `@modelcontextprotocol/sdk` 和[平台 SDK](../packages/cli/platform-sdk/README.md)。实测组合为 Node 22.19.0、MCP SDK 1.30.0 和本轮打包的 0.1.0 候选。以下命令使用 PowerShell。先把 `APICC_CLI_JS` 设为已安装 CLI 的 `dist/bin.js` 绝对路径，`APICC_WORKSPACE` 设为隔离测试工作区目录。

```powershell
$scope = @('--cli', $env:APICC_CLI_JS, '--workspace', $env:APICC_WORKSPACE)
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

在线模式把 `--workspace` 及其值换成 `--profile` 和已登录配置名。使用操作系统凭据存储时无需指定令牌。若登录配置引用环境变量，示例宿主还需传入 `--token-env APICC_MEMBER_TOKEN`，将示例中的名称换成该配置登记的变量名。只传变量名，不要把值放进参数、日志或工程文件。宿主按名称传给 CLI 子进程，其余业务变量不会自动继承。

解除项目 OAuth 档案会停止自动获取与刷新，操作系统里已有的 Bearer 仍保留。若还要移除已绑定的凭据，先核对工作区、项目路径和环境，再通过凭据编辑器或 `credentials remove` 单独删除。

选代理前先在该项目调用 `list-assets`，指定 `kind=agents`，核对返回的健康状态和执行权限。在预览和执行两步同时传 `--agent` 及代理 ID。指定环境也要在两步都带上 `--environment` 及当前项目下的环境 ID。示例默认本机，找不到匹配项即拒绝。已获得接纳回执后只回查原运行。提交中断时先用原项目和 `intent:<原意图>` 调用 `get-run` 对账，无法判定时保留原意图，不自动补发。

## 授权与数据范围

- 一个宿主只打开一个来源。首次调用 `list-assets` 不传项目，选定后对每次调用传同一 `projectRef`。资产用 `assetRef` 查详情，执行用 `targetRef`。三个引用不能混用。项目更名或修改定义后重新发现目标。下一页沿用原项目、筛选与返回的游标。
- 分别通过 `--allow-run`、`--allow-write`、`--allow-stress`、`--allow-ai` 开启需要的能力。客户端用 `tools/list` 读取本连接实际可调用的操作。写入、压测和 AI 外发仍要满足各自的预览、确认和授权条件。
- 准备与丢弃不执行业务请求。选择环境和位置后调用 `prepare-run`，复核后再 `start-run`，取消准备使用 `discard-run`。等待超时仅停止等待。停止已提交任务须显式 `cancel-run` 并核对最新状态。
- 保留目录、执行票据、摘要和详细报告有不同期限与上限。原宿主退出后，在线代理任务可继续运行。本机任务依赖发起进程，不能承诺断开后继续。本机在同一设备、来源、用户和项目下可重读已保留的摘要。已释放的正文、未采集的字段和过期明细不会通过查询重新生成。需要完整报告时，应在原执行或保留期内另存。
- 查阅运行历史不会重放请求。变更提案 `changes-preview` 只产生草稿，使用返回的提案号与确认值执行 `changes-apply`。旧版本冲突时用 `changes-get` 复核原差异，重新预览后才能写入。

## 客户端配置

在 MCP 客户端的 mcpServers 配置（如 Claude Desktop 的 `claude_desktop_config.json`、Cursor 的 `mcp.json`）中加入：

```json
{
  "mcpServers": {
    "apicc": {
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
    "apicc": {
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

## 旧入口的迁移

旧用法仍适用于可唯一确定项目的本地工作区。多项目调用应先从授权列表取得项目引用。旧宿主逐步迁移后再关闭兼容工具，当前没有设置自动停用日期。

| 旧操作 | 新调用顺序 | 限制 |
|---|---|---|
| `list-apis` | `list-assets` 选择项目，再查 `kind=api` | 不用显示名消除歧义 |
| `get-api-design` | `get-asset` 使用本项目的资产引用 | 旧路径和显式项目必须一致 |
| `run-case` | 按父接口查 `kind=case`，准备、启动、查运行与报告 | 旧入口仅用于本地 base，未选环境，需启用运行权限 |

stdio 的标准输出仅承载协议帧。正常关闭由客户端关闭传输，排查进程问题时检查标准错误。客户端不应将协议日志、授权或业务报文写入共享目录。

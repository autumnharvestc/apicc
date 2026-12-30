# CLI 快速入门与命令手册

本手册覆盖本地文件工作区、登录后的在线项目、在线本机执行及已授权代理。使用 Node.js 22.19.0 和接入方提供的 CLI 安装包。下文的 `apitern` 表示安装后的命令，等价于使用 Node 启动已安装的 `@apitern/cli/dist/bin.js`。从源码完成构建后，入口是 `packages/cli/dist/bin.js`。

运行 `apitern --help` 查看传统命令，运行 `apitern --output json doctor` 核对实际运行的 Node、V8、兼容性和能力。另见 [TypeScript 平台 SDK](../packages/cli/platform-sdk/README.md) 和 [AI 与 MCP 使用说明](f7e-ai-mcp.md)。

Windows 便携版只把含有 `apitern.cmd` 和 `node.exe` 的 CLI 目录加入 PATH。桌面程序是 `ApiTern-Desktop.exe`。安装后的 `apicc` 及便携版 `apicc.cmd` 保留为旧脚本的兼容入口，两个命令共用一份运行库。两者的 `--version` 都只输出相同版本号，帮助和错误建议使用主命令 `apitern`。

源码开发可先在已安装锁定依赖的仓库根目录执行以下 PowerShell 命令。最后一行显式跳过本机插件以核对 CLI 本身。

```powershell
pnpm -C packages/plugin-sdk build
pnpm -C packages/core build
pnpm -C packages/execution build
pnpm -C packages/cli build
$env:APITERN_CLI_ENTRY = (Resolve-Path -LiteralPath ./packages/cli/dist/bin.js).Path
node $env:APITERN_CLI_ENTRY --no-plugins --output json doctor
```

## 安装本地 npm 包

在仓库外新建独立工程。从同一份 0.1.1-alpha 分发目录的 `npm/` 复制所需的 `.tgz` 包，先核对来源与摘要。

| 用途 | 本地包 |
| --- | --- |
| 命令行与 MCP 服务 | 一起安装 `@apitern/cli`、`@apitern/core`、`@apitern/execution` 和 `@apitern/plugin-sdk` |
| Node 客户端 | `@apitern/platform-sdk` 可单独安装，使用配套的 CLI 或已连接的 MCP 客户端 |
| 编写扩展 | 使用 `@apitern/plugin-sdk`，参阅[生成和构建作者工程](plugins.md#生成和构建作者工程) |

以下 PowerShell 7 示例在一个新目录中安装五包及 [MCP 示例](mcp.md#用独立客户端完成一次回归)使用的客户端依赖。将同一版本的[离线依赖版本表](archives/releases/0.1.1-alpha/distribution/npm-offline-overrides.json)以原名放在五个压缩包旁。它按依赖关系固定版本，避免离线解析时选中只有元数据、没有缓存包的新版本。请使用 pnpm 11.21.0，并先备好目标平台的第三方包和元数据缓存。版本表不包含依赖包。只需 Windows 命令行时，可直接使用便携版。

```powershell
$ErrorActionPreference = 'Stop'
$deps = @{ '@modelcontextprotocol/sdk' = '1.30.0' }
foreach ($name in 'cli','core','execution','plugin-sdk','platform-sdk') {
    $file = "apitern-$name-0.1.1-alpha.tgz"
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "缺少 $file" }
    $deps["@apitern/$name"] = "file:./$file"
}
@{ private = $true; type = 'module'; dependencies = $deps } |
    ConvertTo-Json -Depth 4 | Out-File -LiteralPath ./package.json -Encoding utf8 -NoClobber
$pins = Get-Content ./npm-offline-overrides.json -Raw | ConvertFrom-Json -AsHashtable
foreach ($name in $deps.Keys) { $pins[$name] = $deps[$name] }
"overrides: " + ($pins | ConvertTo-Json -Compress) |
    Out-File -LiteralPath ./pnpm-workspace.yaml -Encoding utf8 -NoClobber
pnpm install --offline --ignore-scripts --no-frozen-lockfile
if ($LASTEXITCODE -ne 0) { throw '离线安装失败，请核对依赖缓存' }
$env:APITERN_CLI_ENTRY = (Resolve-Path -LiteralPath ./node_modules/@apitern/cli/dist/bin.js).Path
pnpm exec apitern --no-plugins --output json doctor
if ($LASTEXITCODE -ne 0) { throw 'CLI 自检失败' }
```

保留本次生成的 `pnpm-lock.yaml`、`package.json`、`pnpm-workspace.yaml` 和原压缩包。相同环境再次安装可用 `pnpm install --offline --ignore-scripts --frozen-lockfile`。更换版本时在新目录中使用对应的版本表和包，不混用旧锁文件。

在这个工程中用 `pnpm exec apitern` 调用 CLI。若只需平台 SDK，可在另一个 Node 工程中运行 `npm install --offline --ignore-scripts --no-audit --no-fund ./apitern-platform-sdk-0.1.1-alpha.tgz`。下面的命令检查客户端导入，无需连接项目。

```bash
node --input-type=module -e "import { createPlatform, cliTransport } from '@apitern/platform-sdk'; console.log(typeof createPlatform, typeof cliTransport)"
```

上述名称用于本地安装。公开发布前仍需向 npm 确认作用域归属、包名可用性和发布权限。若无法使用 `@apitern`，继续使用本地包，待维护者确认可控的替代作用域后统一调整依赖和导入示例。

## 从空目录读出第一份接口说明

下面一段 PowerShell 7 可直接在空目录运行。先将环境变量 `APITERN_CLI_ENTRY` 设为已安装的 `bin.js` 绝对路径，确认 `node` 可执行。脚本在临时目录新建一个独立工作区，导入合成订单规范，按真实引用取回接口，导出一份 Markdown 并校验摘要。没有业务请求、登录、模型调用或外部依赖下载。完成后最后一行是输出路径。

示例只会批准自己刚生成的、无损且项目名为 Orders 的输入。替换成自己的资料后，请先核对新增、跳过和覆盖的定义。遇到有损提示时要单独核对损失项。

```powershell
$ErrorActionPreference = 'Stop'
$bin = (Resolve-Path -LiteralPath $env:APITERN_CLI_ENTRY).Path
$demo = Join-Path ([IO.Path]::GetTempPath()) ("apitern-orders-" + [guid]::NewGuid())
$root = (New-Item -ItemType Directory -Path (Join-Path $demo 'assets') -Force).FullName
@"
formatVersion: 1
id: $([guid]::NewGuid())
name: OrderDemo
variables: {}
groupOrder: []
"@ | Set-Content -Encoding utf8 (Join-Path $root 'apitern.workspace.yaml')
$inputFile = Join-Path $demo 'input.json'

function Invoke-OrderCommand([string[]] $Words) {
    $raw = & node $bin --no-plugins --output json --workspace $root @Words
    $result = $raw | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or $result.status -ne 'succeeded') {
        throw "$($Words -join ' ') $($result.status) $($result.error.code) $($result.error.message)"
    }
    $result.data
}

$spec = @{
    openapi = '3.0.3'
    info = @{ title = 'Orders'; version = '1.0.0' }
    paths = @{ '/orders' = @{ get = @{
        operationId = 'listOrders'
        responses = @{ '200' = @{ description = 'ok' } }
    } } }
}
@{
    format = 'openapi'
    content = ($spec | ConvertTo-Json -Depth 12 -Compress)
    groupName = 'Shop'
    projectName = 'Orders'
} | ConvertTo-Json -Depth 12 | Set-Content -Encoding utf8 $inputFile

$draft = Invoke-OrderCommand @('operations','call','workspace-import-preview','--input-file',$inputFile)
$draft | Select-Object projectName,summary,requiresLossConfirmation,diagnostics
if ($draft.requiresLossConfirmation -or $draft.projectName -ne 'Orders') {
    throw '示例不应有损或更换项目，请检查预览。'
}
@{ proposalId = $draft.proposalId; confirmation = $draft.confirmation } |
    ConvertTo-Json | Set-Content -Encoding utf8 $inputFile
$created = Invoke-OrderCommand @('operations','call','workspace-import-apply','--input-file',$inputFile,'--confirm')
$projects = Invoke-OrderCommand @('projects','list','--name','Orders')
$matchesFound = @($projects.items | Where-Object projectId -eq $created.projectId)
if ($matchesFound.Count -ne 1) { throw '未找到唯一的目标项目。' }
$selection = @('--project',$matchesFound[0].projectRef)
$apis = Invoke-OrderCommand ($selection + @('apis','list','--method','GET','--path','/orders'))
if ($apis.items.Count -ne 1) { throw '未找到唯一的订单接口。' }
$api = $apis.items[0]
$detail = Invoke-OrderCommand ($selection + @('apis','get',$api.assetRef))
$api | Select-Object name,method,path,apiPath,assetRef
$catalog = Invoke-OrderCommand ($selection + @('operations','list'))
$catalog.items | Select-Object name,access,fields
@{ format = 'markdown' } | ConvertTo-Json | Set-Content -Encoding utf8 $inputFile
$document = Join-Path $demo 'orders.md'
$receipt = Invoke-OrderCommand ($selection + @('operations','call','export-project','--input-file',$inputFile,'--output-file',$document))
if ($receipt.status -ne 'ready' -or (Get-FileHash $document).Hash -ne $receipt.digest) {
    throw '未生成预期的订单说明。'
}
$receipt | Select-Object fileName,revision,digest,byteLength
$document
```

核对 `GET /orders`、完整的 `apiPath`、`assetRef`、`revision` 和输出文件。再次运行会使用另一个目录。工作区清单不可缺少，只有空目录时应先创建清单。输入文件、报告和生成制品放在资产目录外，避免混入约定的文件结构。

### 用同一会话验证拒绝路径

以下命令接着上例在同一 PowerShell 会话执行，仅用于刚创建的示例。第一条没有给本地 Mock 启动确认，第二条把名称当成项目标识，第三条尝试覆盖已有文件。三条都应返回 `status=rejected` 和退出码 2，文件摘要不变，最后读取的运行列表为空。标准错误可能包含诊断，自动化只解析标准输出。

```powershell
& node $bin --no-plugins --output json --workspace $root @selection operations call mock-start
& node $bin --no-plugins --output json --workspace $root --project Orders apis list
& node $bin --no-plugins --output json --workspace $root @selection operations call export-project --input-file $inputFile --output-file $document
if ((Get-FileHash $document).Hash -ne $receipt.digest) { throw '已存在的说明被更改。' }
& node $bin --no-plugins --output json --workspace $root @selection runs list
```

## 切换到已有项目

新工作区根目录使用 `apitern.workspace.yaml`。只有 `apicc.workspace.yaml` 的旧目录沿用原文件。两份清单共存时会拒绝打开，请先备份并核对版本，确保根目录只留一份有效清单。原有 `.apicc` 私有目录保持不变。

1. 先选一个来源。本地在命令前放 `--workspace <工作区根目录>`，在线放 `--online-profile <成员配置名>`，两者互斥。在线用 `mcp-profile login --help` 选择密码标准输入或已授权的委托环境变量。用 `mcp-profile status <成员配置名>` 核对来源与身份，结束后用 `mcp-profile logout <成员配置名>`。禁止把凭据写进命令行、提案和报告。
2. 在来源后调用 `projects list`。可加 `--name` 过滤，用 `workspaceId`、`groupId`、`projectId` 区分同名结果，把选定行的 `projectRef` 原样放到 `--project`。同一项目 ID 如果出现在多个分组中，必须选完整引用。克隆、切换服务器或成员后要重新发现。
3. 用 `--workspace <目录> --help` 或 `--online-profile <配置名> --help` 查看项目命令。用 `operations list` 查询操作名、权限、说明和输入字段。未指定项目时，本地列出工作区导入操作。带 `--project` 时查看项目操作。`operations call capabilities` 用于查看本次调用的宿主开关、实际运行时和位置。CLI 未确认时运行和写入开关为关闭。`--confirm` 表示本次同意操作，不能授予项目权限。在线成员可用 `operations call team-access` 查看角色及可用动作。执行还取决于来源、实时授权和资产状态。
4. 先查再用。`assetRef` 用来读一条资产，`targetRef` 用来准备执行，`ticketId` 代表一次预检，`intentId` 用来识别一次提交，`runId` 和 `reportId` 用来读已有结果。旧版本的引用可能失效，重新查询后再次核对，不能替换成一个相似名称。

### 查找与定位

以下为命令签名。尖括号里的量要从上一步返回值或自己的授权输入取得。全局参数按 `apitern --output json --workspace <目录> --project <projectRef> <子命令>` 排列，在线时替换来源。`--no-plugins` 可放在来源之前禁用个人插件。

| 任务 | 子命令和重要参数 | 结果与限制 |
| --- | --- | --- |
| 检查定义 | `validate` | 指定项目时只核对所选项目。传统 `validate <root>` 检查文件结构 |
| 查资产 | `assets list`、`apis list`、`cases list`、`collections list`、`folders list`、`workflows list`、`suites list`、`environments list`、`datasets list`、`models list`、`components list` | `assets list` 可加 `--kind`。用 `--name`、`--method`、`--path`、`--tag`、`--directory`、`--status`、`--executable` 缩小范围 |
| 读一条 | 将上述 `list` 换成 `get <assetRef>` | 同时核对版本和目录。列表用 `--limit 1` 到 `--limit 200`，取到 `nextCursor` 后保留原筛选条件并加 `--cursor` |
| 找代理 | `agents list` | 仅在线项目。看 `id`、`executable`、容量与策略。离线、无权限或不兼容时禁止回退到本机 |
| 调试 | `debug <assetRef> --request <文件>` | 本地接口上下文，使用工作区内的请求文件。`--env` 接收环境引用或 ID，`--no-history` 跳过这一次调试记录 |
| 跨项目复制 | `apis copy --source <assetRef> --into <目录引用> --preview` | 可指定 `--from-project`、`--include-cases`、`--include-dependencies`、`--name`。核对目标项目的提案后单独应用 |

例如，选择项目后运行 `cases list --tag negative --method POST`。用例按保存后的有效请求匹配方法和路径，标签取接口与用例的并集。多个用例同名时对照 `apiName`、`apiPath` 和 `scope`，从命中行取引用。套件按自己的标签查找。

用 `workflows list --status draft` 找草稿，用 `workflows list --executable` 排除需要草稿确认、嵌套引用断开或递归的工作流。显式列出工作流的套件也检查这些依赖。草稿仍可预览、查询历史。此筛选只看保存的定义，运行前仍需核对环境、授权、脚本和代理。MCP 和 TypeScript 的项目内资产查询使用对应的 `tag`、`status` 和 `executable` 字段。

### 普通执行和原回执

- `cases preview <targetRef>`、`workflows preview <targetRef>`、`suites preview <targetRef>` 均需 `--location local` 或 `--location agent --agent <id>`。把 `preview` 换成 `run` 会发送真实请求，可传自己的 `--intent`。环境用 `--env <环境引用>`。本机位置执行在哪一台机器由当前 CLI 进程决定。
- 需要分步审批时，先用 `runs prepare --target <targetRef> --location <local 或 agent>`。可用 `--revision` 固定版本。代理需加 `--agent`。工作流输入用 `--inputs-file`，另可限制 `--concurrency` 和 `--timeout-ms`。套件可选 `--dataset`。遇到 `approval-required`，先核对清单，确认草稿才带 `--approve-draft <摘要>` 重新准备。
- 已保存的用例可用 `--inputs-file` 指定调用环境，文件只允许一个 `environmentId` 字段，值为当前项目已有环境的 ID。若同时使用 `--env`，两处必须指向同一环境。这里不能覆盖请求、用例定位或执行位置。输入文件须为不超过 1 MiB 的 JSON 对象。
- 放弃未提交的预检用 `runs discard --ticket <ticketId>`。提交用 `runs start --ticket <ticketId> --intent <本次唯一标识>`。准备时用了 `--inputs-file`，启动时要再次提供同一文件。输入改变时重新准备。保存原标识再启动，不确定是否已提交时，先查 `runs get intent:<原标识>`。
- `runs get <runId>` 直接查状态，`runs wait <runId> --timeout-ms <毫秒>` 限制等待，`runs cancel <runId>` 请求停止。等待超时或取消已请求均需再查终态。`runs list` 能按名称、类型、执行人、位置、代理、状态、结论或起止时间过滤，具体选项见 `runs list --help`。
- `reports get <runId> --section summary` 查看摘要，另可选 `failures`、`rows`、`nodes`、`evidence`。明细可分页。`reports export <reportId> --runs-dir <输出目录> --reporters <格式列表>` 仅使用可读的原报告。本机只保留脱敏摘要时，仅支持摘要 JSON，不能据此恢复未留存的正文或完整模型输入。

#### 本机结果留存

`cases run`、`workflows run`、`suites run` 和 `runs start` 在本机位置接受下列整数选项。只影响当前进程写入和回收的范围，下一次运行要继续采用自定义值时请再次提供。一般从同一账号、同一来源和项目查原回执，切换工作区副本或成员不会继承本地结果。代理任务由服务和代理保管，不能用本机参数更改。

| 选项 | 默认与范围 | 到达边界后 |
| --- | --- | --- |
| `--local-retention-ms` | 604800000 毫秒（7 天），0 到 31536000000 | 0 关闭本次脱敏报告留存，重启后仍有 `not-retained` 回执。到期后读取会清理报告并标记 `expired` |
| `--terminal-local-runs` | 20 份，1 到 100 | 先释放较早结束的报告，保留原回执 |
| `--terminal-local-bytes` | 33554432 字节，1048576 到 134217728 | 按报告体积回收。超出单项预算的报告也可能被直接释放 |
| `--journal-max-records` | 1000 条，1 到 10000 | 防重回执独立计数，达到限额会阻止新运行 |
| `--journal-total-bytes` | 8388608 字节，1048576 到 134217728 | 防重回执独立计量，不能靠删除或过期报告腾出额度 |

看到 `local_receipt_limit` 时，先核对原意图。若明确未提交，按需要提高相应上限，再使用仍有效的准备票据。超过硬上限不会自动遗忘旧意图。看到 `unknown` 时先查询原运行，避免重复发送。

## 批量操作与确认

用 `operations call <操作名> --input-file <JSON 文件>`。输入为一个对象，最多 1 MiB，项目范围由命令前的来源和 `--project` 决定。`--output-file` 将支持导出的制品独占写入新文件。不要把下载路径交给远程 MCP。大部分操作也可把名称中的第一个短横线换成空格，例如 `stress plans-list` 等价于 `operations call stress-plans-list`。`capabilities` 用完整调用形式。

| 权限 | 额外参数 | 必须核对的内容 |
| --- | --- | --- |
| `read` | 通常无需确认 | 可产生预览、临时票据或导出制品。先检查范围、有效期和缺失项 |
| `write` | `--confirm` | 写类预览也可能要求此开关。应用前另核对提案、版本和确认值，`changes apply <proposalId> --confirm` 可取回并应用该草稿 |
| `run` | `--confirm` | 真实请求或停止指定执行，按原受理标识继续查询 |
| `stress` | `--allow-stress --confirm` | 正式计划与试跑分开预览、批准。普通运行许可不能启动压测 |
| 模型 | `--allow-ai`，生成另加 `--confirm` | `ai-preview` 若选择 `via=provider` 也需模型开关。实际生成还要提供本次外发确认，可能计费 |

`--access` 可进一步限制写入、运行或压测类别。它不增加服务端授权。具体项目权限、同步来源、材料配置和对应操作的确认值需要同时成立。

### 常用的分步操作

- **修改定义**。先用 `changes-preview`，通过 `changes-get` 复核差异，再 `changes-apply` 或 `changes-discard`。提交响应丢失先用 `changes-reconcile`。导入时选明分组、新项目名或现有项目的集合与版本。冲突策略为 `skip`、`rename`、`overwrite`、`cancel`。出现 `requiresLossConfirmation` 时需独立批准同一提案的 `lossConfirmation`。
- **执行压测**。从 `stress-plans-list` 选 `planRef` 和 `version`，用 `stress-plan-get` 查看场景顺序、数据和并发。`stress-preview` 的 `mode` 为 `trial` 或 `formal`。`location.kind` 为 `local` 或 `agent`，后者需 `agentId`，可追加 `peerAgentIds`。核对目的地、并发、每秒速率和终止预算后，用 `previewId` 与 `confirmation` 调用 `stress-approve`。记下 `runId`，用一次性 `approvalId` 调用 `stress-start`。试跑也会发请求。按 `runId` 查询与停止，比较需提供 `baselineId`。
- **查看压测进度**。`stress-status` 按分片返回最近一次采样。每个场景按计划顺序列出已启动、活跃、已完成、通过、失败和中止的迭代次数。`iterationsPerSecond` 为采样时已完成次数除以已运行秒数。旧代理缺少场景采样时不要按零解读。资源观测属于执行进程。
- **接受助手建议**。个人连接配置走无项目来源的 `ai` 命令组。项目操作 `ai-preview` 默认由当前助手提供候选，使用 `ai-offer`、`ai-review` 后可丢弃，或将所选条目通过 `ai-adopt` 变成待确认的修改。采用、保存和真实运行分开。报告解读只读取已授权的既有报告。远程 MCP 不调用服务进程的个人模型。
- **受控资料**。`export-project` 的格式为 `openapi-3.0`、`openapi-3.1`、`markdown`、`html` 或 `design`。单接口还需 `apiPath` 和 `revision`。`artifact-read` 返回分段的 `contentBase64`，按字节 `nextOffset` 续读，最后核对摘要。`artifact-revoke` 撤销制品。`generate-client` 生成面向被测业务的 TypeScript HTTP 调用代码。它保留方法和路径，调用方负责认证、正文和响应验证。

### 预览集合与重跑失败项

1. 将本次选择的项目 `projectRef` 作为 `collection-preview` 的 `scopeRef`，或使用该项目下模块、目录的 `assetRef`。传入 `location` 与 `recursive`。取 `true` 包含子目录，取 `false` 只取所选层的接口。需要固定环境和版本时加 `environmentId`、`expectedRevision`。预览时收到 `collection-changed` 后重新查询、预览并确认。
2. 查看 `applicable`、`plannedRows`、`skipped` 和 `invalid`。前两项分别是适用用例数与数据驱动展开后的行数。未知行数保留为空。无效用例需要先修复，清单状态为 `invalid` 时不会签发部分执行票据。空清单也不会创建任务。
3. 清单状态为 `prepared` 时，核对所选环境、清单项和目的地，将原 `ticketId`、`binding` 及新的 `intentId` 交给 `collection-execute`。CLI 要加 `--confirm`。用 `collection-status` 查看逐项状态，按各自的运行标识读取报告。执行中遇到定义或凭据变化、分项票据过期，前面的请求可能已发送。请用原清单票据查询，保留原意图，不要整单重发。需要停止时用 `collection-stop`。收到取消请求后继续查询，直到相关任务明确结束。远程 MCP 按项准备并单独审批，SDK 使用 `collection.prepareItem` 绑定预览版次。
4. 重跑时将原运行标识数组传给 `rerun-preview`，再指定本次环境与执行位置。已通过、失效或同名但标识不同的用例不会进入新清单。检查 `skipped` 和 `changed`，重新确认后才执行，原报告保持不变。

## 输出与退出状态

`--output json` 放在子命令前，标准输出只读一个结果对象。先检查 `schemaVersion`、`status` 和 `exitCode`，再读 `data`、`error.code`、`report` 和 `safeToRetry`。不要从标准错误的本地化提示推断成败。

| 退出码 | 状态 | 处置 |
| --- | --- | --- |
| 0 | `succeeded` 或 `accepted` | 已受理时还要等待或查询，不能当作测试通过 |
| 1 | `failed` | 核对断言、响应及目标服务实际收件 |
| 2 | `rejected` | 检查参数、项目、版本、授权和确认 |
| 3 | `report_failed` | 查看原运行，用可用格式重新导出，避免重发业务请求 |
| 4 | `cancelled` | 查看已完成和未完成项 |
| 5 | `timeout` | 按原标识复查执行端 |
| 6 | `unknown` | 结果仍不确定。保留原意图和回执，不自动重试 |

## 已有命令的迁移

未在子命令前选择来源时仍使用传统入口。多数传统命令从当前目录向上查找新旧工作区清单。`apis list` 的 `apiPath` 含完整分组、项目、集合、可能的多层文件夹和接口 ID。对同一条返回路径，在集合 ID 之后截断即可取得集合路径，在项目 ID 之后截断即可取得项目路径。工作流使用已选项目路径和实际返回的工作流 ID。引用随来源和版本变化，不能用名称拼接 UUID。

| 原入口 | 继续使用或迁移 |
| --- | --- |
| `validate`、`run`、`run-workflow`、`test` | 保留原生工作区执行。`run` 仍需 `--env <环境名称>`，可选 `--reporters json,html,junit`、`--runs-dir`。自动化可改用清单或目标引用 |
| `debug`、`debug-history` | 调试按 API 完整路径和请求文件，或按已存用例的 `--case` 与 `--scope`。私有调试历史与运行报告分开 |
| `run-stress`、`run-stress-plan` | 单接口使用完整 API 路径，文件计划使用下述项目计划库。显式核准实际 `--allow-target`，按需设置预算和本机分片。多机分配走项目压测操作 |
| `import`、`export`、`export-design`、`mock` | 前台本地用法保留。需要项目版本、提案、制品或有限时长的本机服务时，使用上文项目操作 |
| `credentials`、`oauth`、`ai` | 继续使用个人配置命令组，凭据按命令提示通过安全输入提供 |
| `mcp`、`mcp-profile`、`mcp-remote` | 启动固定来源 stdio、管理独立在线登录或运行委托网关，按授权开放写入、运行、模型或压测 |
| `plugins`、`create-plugin`、`market` | 管理个人插件、生成插件工程或安装获授权的协议版本 |

### 从旧路径迁移

先在选定来源执行 `projects list`，确认分组和项目，再用该项目的 `apis list` 或 `environments list` 核对目标。旧执行命令可在本地继续使用完整 UUID 路径。若同时在命令前传 `--workspace` 和 `--project`，路径必须属于选定项目。旧套件命令自身的 `--project` 仍是 `groups/<groupId>/projects/<projectId>`。同名环境请改用项目操作和环境 ID。

`run-stress-plan <项目完整路径> --plan <文件>` 读取本项目的桌面计划，或工作区下 `.apicc/stress-plans/<groupId>/<projectId>/<名称>.json` 的原始计划或已保存计划。相对计划路径从进程当前目录解析。原来放在临时目录或 `.apicc` 根下的文件没有项目归属，先核对目标和负载，再保存到本项目计划库。旧调试的 `--request` 从工作区根目录解析，例如 `.apicc/request.json`。执行文件不能借用其他项目、链接或工作区外目录。导入资料、基线报告及自定义输出仍按各自规则处理。

在线配置不执行本地旧路径。先选择在线项目，再通过 `cases list` 或 `operations call stress-plans-list` 获取在线目标引用，重新预览和授权。

## 操作索引

每项列出参数名，包含可选项及互斥选项。没有项目引用时只能调用工作区级导入操作。团队、发布、调度和规范定期检查依赖在线服务。手动同步同时支持本地和在线来源。本机调试、私有历史删除和本地 Mock 需要本地来源。项目可用性与输入诊断以实际命令结果为准。

### 工作区和项目

| 操作 | 权限 | 用途 | 可用输入字段 |
| --- | --- | --- | --- |
| `workspace-groups-list` | read | 列出本地工作区的可用分组，允许尚无项目 | `offset`、`limit` |
| `workspace-import-preview` | read | 选择已有分组或明确命名新分组，预览 OpenAPI 或集合导入的新项目 | `format`、`content`、`groupId`、`groupName`、`projectName` |
| `workspace-import-apply` | write | 确认新建项目，存在损失时还需确认本次损失 | `proposalId`、`confirmation`、`lossConfirmation` |
| `workspace-import-discard` | write | 丢弃此次新建项目预览，不写工作区 | `proposalId` |
| `capabilities` | read | 核对所选项目、连接授权、执行位置和实际 Node / V8 运行时。执行前仍会核验实时权限 | 无 |

### 执行清单、失败重跑和历史

| 操作 | 权限 | 用途 | 可用输入字段 |
| --- | --- | --- | --- |
| `collection-preview` | read | 核对指定项目、模块或目录的版本、有效和无效用例、环境与执行位置 | `environmentId`、`location`、`scopeRef`、`recursive`、`expectedRevision` |
| `rerun-preview` | read | 只选择本项目已失败且仍存在的目标，重核版本和参数后另行批准 | `environmentId`、`location`、`runIds` |
| `collection-execute` | run | 批准并提交已核对的固定清单 | `ticketId`、`intentId`、`binding` |
| `collection-status` | read | 查询清单及各项报告 | `ticketId` |
| `collection-discard` | run | 放弃未提交的清单 | `ticketId` |
| `collection-stop` | run | 停止提交并取消本清单仍在执行的任务 | `ticketId` |
| `suite-preview` | read | 核对测试套件的实际用例、数据行和工作流范围 | `inputs`、`maxConcurrency`、`timeoutMs`、`datasetId`、`targetRef`、`location`、`environmentId` |
| `workflow-preview` | read | 核对工作流输入、并发、超时、子流程和草稿授权范围 | `inputs`、`maxConcurrency`、`timeoutMs`、`datasetId`、`targetRef`、`location`、`environmentId` |
| `history-list` | read | `origin` 选 `runs` 查运行、`private-debug` 配合 `assetRef` 查本地接口或用例、`local-stress` 查本机压测。后两者用 `offset` 续页，远程只查已授权运行 | `origin`、`name`、`kind`、`actor`、`location`、`agent`、`state`、`verdict`、`from`、`to`、`assetRef`、`offset`、`limit`、`cursor` |
| `history-get` | read | 查看私有调试的执行摘要和断言结论，不返回请求或响应正文 | `assetRef`、`historyId` |
| `history-delete` | write | 仅清理指定接口或用例的一条本机私有调试历史 | `assetRef`、`historyId` |

### 提案和材料

| 操作 | 权限 | 用途 | 可用输入字段 |
| --- | --- | --- | --- |
| `changes-materials` | write | 列出项目在指定位置的已有材料。凭据索引与文件元数据仍需运行前校验 | `location` |
| `changes-dataset` | write | 按列和行导出指定数据集，隐藏敏感值 | `id`、`offset`、`limit` |
| `changes-environment` | write | 查看环境继承后非敏感变量、模块地址及其来源 | `id` |
| `changes-preview` | write | 按项目版本预览业务变更。可用 previousProposalId 重新计算原提案 | `revision`、`edits`、`previousProposalId`、`sourceProjectRef`、`sourceRevision` |
| `changes-apply` | write | 以提案 ID 和本次确认值应用变更，重读验证，不运行接口 | `proposalId`、`confirmation` |
| `changes-list` | write | 查看当前主体在这个项目里的提案 | 无 |
| `changes-get` | write | 恢复指定提案，查看原始版本、差异和当前状态 | `proposalId` |
| `changes-discard` | write | 放弃提案，不修改正式项目 | `proposalId` |
| `changes-reconcile` | write | 重读项目核对写入结果，不重复发送写入 | `proposalId` |
| `materials-list` | read | 列出项目材料的受控引用、可用版本和绑定状态 | 无 |
| `materials-preview` | write | 预览默认绑定变化。已经固定的任务、快照和计划不变 | `action`、`path`、`expectedVersion`、`selection` |
| `materials-bind` | write | 按预览和预期版本绑定或解除项目内声明的附件路径 | `action`、`path`、`expectedVersion`、`selection`、`confirmation` |
| `materials-maintain` | write | CLI 专用。通过受控标准输入轮换凭据或写入 Base64 附件，删除须核对版本 | `kind`、`action`、`materialRef`、`expectedVersion`、`attachmentKind` |

### 压测

| 操作 | 权限 | 用途 | 可用输入字段 |
| --- | --- | --- | --- |
| `stress-plans-list` | read | 按名称查找项目压测计划，区分来源、版本和可用状态 | `name`、`offset`、`limit` |
| `stress-plan-get` | read | 读取计划的场景顺序、负载、数据来源及同 Key 依赖 | `planRef`、`version` |
| `stress-preview` | read | 核对实际目标、材料、授权预算和分配。本次预览不发送业务请求 | `planRef`、`version`、`mode`、`environmentId`、`location`、`workerCount`、`timeoutMs` |
| `stress-approve` | stress | 按已核对的预览确认本次试跑或正式压力负载，授权只能使用一次 | `previewId`、`confirmation` |
| `stress-start` | stress | 实际发送请求。试跑结束后不会启动正式计划 | `approvalId` |
| `stress-status` | read | 查询本次压测进度及可用的分片、场景和汇总 | `runId` |
| `stress-stop` | stress | 停止此压测的所有所属分片，保留每个分片的确认状态 | `runId` |
| `stress-compare` | read | 比较本项目压测及历史基线的业务迭代、请求和延迟 | `runId`、`baselineId` |

### 模型与助手

| 操作 | 权限 | 用途 | 可用输入字段 |
| --- | --- | --- | --- |
| `ai-preview` | read | 预览来源、用途、模型预算、证据和排除项。默认由当前助手提供候选，不另发模型请求 | `purpose`、`via`、`apiId`、`caseId`、`scope`、`basis`、`reportId`、`caseIndex`、`evidence`、`bodies`、`excludeFields`、`limit`、`instruction`、`modelProfile`、`insecureLocalTest`、`showContent` |
| `ai-generate` | read | 还需 `--allow-ai --confirm`，确认外发预览后按已授权预算调用模型。可能产生费用，不保存或运行业务接口 | `previewId`、`confirmation` |
| `ai-offer` | read | 接收外部助手按预览格式生成的候选，校验依据与结构，不连接其他模型 | `previewId`、`candidate` |
| `ai-review` | read | 检查原候选、断言依据或报告解读。平台事实独立列出 | `candidateId` |
| `ai-discard` | write | 丢弃候选，保留项目和报告原状 | `candidateId` |
| `ai-adopt` | write | 将人工选定的用例或断言转为待确认的项目变更草稿。保存和运行需另行授权 | `candidateId`、`confirmation`、`indices`、`confirmJudgment` |

### 项目协作和文档

| 操作 | 权限 | 用途 | 可用输入字段 |
| --- | --- | --- | --- |
| `team-access` | read | 核对当前项目、登录主体、有效角色及授权范围 | 无 |
| `team-members` | read | 按名称查找当前仍有项目访问权限的成员，返回可区分的成员编号 | `name`、`offset`、`limit` |
| `team-job` | read | 核验指定任务的提交主体、执行代理及授权来源，不会重新提交 | `jobId` |
| `documents-read` | read | 按项目、模块、目录或接口查看已保存的说明和版本 | `scope`、`offset`、`limit` |
| `documents-export` | read | 仅导出所选范围的已保存说明和版本，按 nextOffset 续取 | `scope`、`offset`、`limit` |
| `documents-preview` | write | 预览所选项目、模块、目录或接口的说明变更。使用 changes-apply 确认写入 | `revision`、`scope`、`text` |

### 分享与 Mock

| 操作 | 权限 | 用途 | 可用输入字段 |
| --- | --- | --- | --- |
| `publication-preview` | write | 预览固定资料、归档报告或默认停用的共享 Mock。发布与分享分别确认 | `title`、`source`、`includeEvidence` |
| `publication-discard` | write | 撤销指定待发布预览 | `previewId` |
| `publication-confirm` | write | 按预览摘要和策略版本发布固定副本。不会自动分享 | `previewId`、`candidateDigest`、`expectedPolicyRevision`、`confirmation` |
| `publication-status` | read | 按原操作编号查询发布或授权状态，不重新提交 | `kind`、`intentId` |
| `publications-list` | read | 分页查看已发布资料、报告和共享 Mock 版本 | `limit`、`cursor`、`kind` |
| `publication-get` | read | 核验固定副本的版本、范围和原执行 | `publicationId` |
| `publication-grants` | read | 查看指定副本的受众、权限、状态和有效期，隐藏链接密钥 | `limit`、`cursor`、`publicationId` |
| `publication-member` | write | 预览后确认给指定在职成员的链接，接收者须登录且仍有权访问。重试沿用原 `intentId`，重新签发用新值 | `publicationId`、`expectedRevision`、`confirmation`、`durationMs`、`intentId`、`recipientId` |
| `publication-external` | write | 预览后确认限时外部链接。本人登录管理台一次性领取，不发送消息。重试沿用原 `intentId`，重新签发用新值 | `publicationId`、`expectedRevision`、`confirmation`、`durationMs`、`intentId` |
| `publication-revoke` | write | 按版本撤销一个链接或删除一个指定副本，先预览后确认 | `publicationId`、`expectedRevision`、`confirmation`、`grantId`、`cursor` |
| `mock-state` | write | 按发布版本启用或停用共享 Mock，先预览后确认 | `publicationId`、`expectedRevision`、`confirmation`、`enabled` |
| `mock-trial` | read | 通过服务端对已启用的固定 Mock 方案试调用，仅返回匹配与响应摘要 | `publicationId`、`method`、`path`、`body`、`headers` |
| `mock-start` | run | 按已保存的项目规则在本机回环地址启动 Mock。限时运行，端口 0 自动分配 | `port`、`durationSeconds`、`contractIds` |
| `mock-status` | read | 查询本项目 Mock 实例的端口、最近收件数和到期时间 | `instanceId` |
| `mock-probe` | run | 向本项目已启动的回环实例发送相对路径请求，核对匹配规则、示例和响应摘要 | `path`、`method`、`headers`、`body`、`instanceId` |
| `mock-stop` | run | 只停止本项目原回执指向的 Mock 服务并释放端口 | `instanceId` |

### 调度与通知

| 操作 | 权限 | 用途 | 可用输入字段 |
| --- | --- | --- | --- |
| `schedules-list` | read | 分页查看选定项目的定时计划、代理及固定快照 | `limit`、`beforeId` |
| `schedule-get` | read | 查看指定计划版本及生效状态 | `scheduleId` |
| `schedule-options` | read | 核对调度服务状态、项目策略和本人管理权限 | 无 |
| `schedule-preview` | read | 按指定时区和日历规则计算后续触发时间，不执行任务 | `rule`、`afterUtc` |
| `schedule-save` | write | 为套件或工作流固定代理快照。确认时回填 execution.snapshotId，新建默认暂停 | `name`、`rule`、`policies`、`notifications`、`execution`、`confirmation` |
| `schedule-update` | write | 预期版本下独立启停或修订计划，刷新时显式传 execution，确认须沿用快照 | `name`、`rule`、`policies`、`notifications`、`scheduleId`、`expectedVersion`、`enabled`、`execution`、`confirmation` |
| `schedule-history` | read | 查看每次触发的原计划修订、任务、执行、报告状态和跳过原因 | `limit`、`beforeId`、`scheduleId`、`missedBeforeId` |
| `notification-history` | read | 按原计划核对通知与触发记录及送达状态 | `limit`、`beforeId`、`scheduleId`、`sourceBeforeId` |
| `notifications-list` | read | 只列出当前项目通知和原始来源 | `limit`、`beforeId` |
| `notification-read` | write | 仅把本人指定的项目通知标记为已读 | `notificationId` |

### 修订和同步

本地 CLI 与 stdio 的手动同步需由可信启动者预先设置 `APITERN_SYNC_ORIGINS`。按协议、主机和显式端口列出获准来源，多个用逗号分隔，例如 `https://specs.example.test:443,ssh://git.example.test:22`。只填写实际获准地址。允许访问来源并不授予凭据。SSH、需要身份认证或网络配置的 stdio 同步，应先在同一项目通过 CLI 建立有效绑定或由启动者预置受信配置。在线任务按服务端策略执行。

旧配置可继续使用 `APICC_SYNC_ORIGINS`。两个名称同时出现时原始值必须一致，冲突会在读取来源前阻止操作。AI 环境配置使用同一前缀的一整组 `APITERN_AI_BASE_URL`、`APITERN_AI_API_KEY`、`APITERN_AI_MODEL`。原有 `APICC_AI_*` 整组仍可用。两组中同一设置有冲突会拒绝使用，不会把一组的地址与另一组的密钥拼接。显式选择的个人模型档案优先。用户自己指定的令牌变量名仍按登记名称读取。

| 操作 | 权限 | 用途 | 可用输入字段 |
| --- | --- | --- | --- |
| `revisions-list` | read | 查找项目历史、命名检查点和变更来源，执行快照单独保留 | `version`、`actor`、`source`、`objectRef`、`from`、`to`、`offset`、`limit` |
| `revisions-pin` | write | 创建命名检查点 | `version`、`name`、`note` |
| `revisions-unpin` | write | 按版本和原名解除检查点 | `version`、`name` |
| `revisions-diff` | read | 对比两个历史版本或历史与当前项目，列出语义变化、风险和使用位置 | `version`、`toVersion` |
| `revisions-preview` | read | 只预览恢复到历史版本的范围和影响。指定 objectRef 时保留其他对象 | `version`、`objectRef` |
| `revisions-restore` | write | 仅在原基线仍有效时应用经过核对的恢复，创建新修订 | `version`、`objectRef`、`confirmation`、`revision` |
| `sync-sources` | read | 列出绑定的规范来源和状态，不显示地址或凭据 | 无 |
| `sync-configure` | write | 将 URL、Git HTTPS 或 SSH 声明绑定到当前模块。更新时核验原版本 | `revision`、`intentId`、`expectedSourceRevision`、`source` |
| `sync-disable` | write | 先查看停用影响，再用返回的 digest 确认暂停或恢复 | `sourceId`、`revision`、`resume`、`digest` |
| `sync-check` | write | 检查固定来源，创建候选，不发布定义 | `sourceId`、`revision`、`intentId`、`expectedSourceRevision` |
| `sync-status` | read | 查看在线检查状态和候选引用 | `checkId` |
| `sync-preview` | read | 按变更及冲突复核候选。确认覆盖全部选择，包含被筛选隐藏的项 | `sourceId`、`candidateId`、`entries`、`layer`、`offset`、`limit` |
| `sync-apply` | write | 按原项目版本、候选摘要和已确认的决定执行 | `revision`、`intentId`、`sourceId`、`candidateId`、`entries`、`confirmation` |
| `sync-history` | read | 查看本项目的规范同步与回滚记录 | `sourceId` |
| `sync-rollback-preview` | read | 仅查看一次同步的回滚范围 | `sourceId`、`intentId`、`historyId` |
| `sync-rollback` | write | 校验同步历史、当前版本和回滚预览后再应用 | `sourceId`、`revision`、`intentId`、`historyId`、`confirmation` |
| `sync-schedule-get` | read | 读取在线定期检查状态和最近触发 | `sourceId` |
| `sync-schedule` | write | 只定期生成检查候选，不自动覆盖项目 | `sourceId`、`expectedGeneration`、`expectedSourceRevision`、`enabled`、`rule`、`validUntilUtc` |
| `sync-policy` | read | 查看当前项目的检查策略与限制 | 无 |

### 导入、导出和生成

| 操作 | 权限 | 用途 | 可用输入字段 |
| --- | --- | --- | --- |
| `import-preview` | read | 向指定版本及集合预览导入，展示新增、冲突和损失。只读上传内容 | `format`、`content`、`revision`、`collectionId`、`policy`、`targetApiIds` |
| `import-apply` | write | 应用已确认的导入并回读，语义损失需要额外确认 | `proposalId`、`confirmation`、`lossConfirmation` |
| `import-discard` | write | 丢弃本次合并预览，项目保持不变 | `proposalId` |
| `export-project` | read | 按项目、模块、接口或标签导出脱敏设计。单接口设计需要公开定位与版本 | `revision`、`scope`、`allowLossy`、`format`、`apiPath` |
| `artifact-read` | read | 按字节偏移读取本项目的有效导出制品，内容使用 Base64，不能指定宿主路径 | `artifactId`、`offset`、`limit` |
| `artifact-revoke` | write | 撤销本主体在本项目生成的制品。批量需提供 1 到 32 个互不相同的引用，任一无效则整批拒绝 | `artifactId` 或 `artifactIds`，二选一 |
| `generate-client` | read | 从选定的公开 OpenAPI 3.1 文档生成 TypeScript 业务 HTTP 客户端 | `revision`、`scope`、`allowLossy` |

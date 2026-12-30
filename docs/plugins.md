# ApiTern 本机插件 SDK V1 与作者指南

SDK V1 开放 protocol、auth、assert、importer、reporter 五类贡献。SDK 包版本是 0.1.1-alpha，API 主版本是 1，当前宿主产品版本为 0.1.1-alpha。插件自己的 version 与 `engines.apitern` 分别声明插件版本及宿主兼容范围；不要把 API 主版本、SDK 包版本和产品版本混为一个数字。

既有内置脚本引擎、存储及其试验入口继续存在，但不属于外部 SDK V1。没有插件时本地核心功能照常工作。没有在线市场、自动安装或热重载。

## 扩展点与消费入口

| 贡献 | SDK 接口 | 实际消费 |
|---|---|---|
| protocol | ProtocolContributionV1 | 现有 http/websocket/soap；用户显式绑定后委托宿主 transport |
| auth | AuthContributionV1 | 现有 bearer/basic/apikey；用户显式绑定后生成认证补丁 |
| assert | AssertContributionV1 | 用例断言 op 使用完整贡献 ID |
| importer | ImporterContributionV1 | 现有导入入口 |
| reporter | ReporterContributionV1 | CLI 集合、工作流、套件和压测使用 `--reporters` 加完整贡献 ID |

报告器通过 `supports` 明确声明支持的 `collection`、`workflow` 和 `suite`。旧插件省略该字段时沿用集合与工作流。压测还需注册 `stress.render`，并用 `stress.versions` 区分单目标 1 与计划 2，用 `stress.evidence` 选择 `none` 或仅样本计数 `summary`。宿主会在业务发送前拒绝未声明的组合。压测视图只投影计数、完整性、工作进程、统计精度和指标，缺失维度保留为空，不向回调提供请求正文、脚本或计划输入。

作者可将解析后的 `staticManifest`、目标 `hostVersion` 和 `config` 一起传入 `checkPluginContract`，自检会在注册前核对清单与兼容范围。HTTP 导入器可从 `@apitern/plugin-sdk/importer` 引入 `createHttpImportProject` 构造草稿项目，诊断位置沿用作者的输入行。详见[完整示例](../examples/plugin-sdk-v1/README.md)。

## 生成和构建作者工程

以下示例使用 PowerShell 7、已加入 PATH 的 `apitern` 和仓库外的新作者目录。生成的模板和仓库完整示例使用相同插件 ID，请只登记其中一个。

```powershell
$authors = Join-Path $HOME 'apitern-author-projects'
apitern create-plugin apitern-plugin-demo --dir $authors
if ($LASTEXITCODE -ne 0) { throw '请核对生成目录' }
$demo = Join-Path $authors 'apitern-plugin-demo'
```

命名建议使用 apitern-plugin- 前缀，省略只警告。生成器保留包名原输入，以完整小写包名派生 `local.<包名>` 命名空间；不能构成合法 V1 命名空间的名字在写入前拒绝，不剥除字符以免撞名。目标目录存在时拒绝，不覆盖已有文件。

生成物包括 package.json、静态 apitern-plugin.json、src/index.ts、作者契约测试、tsconfig 和 README。以 apitern-plugin-demo 为例，贡献 ID 为 `local.apitern-plugin-demo/assert.has-field` 与 `local.apitern-plugin-demo/reporter.text`。单一生成元数据输出静态清单及模块 manifest；修改声明后保持二者一致。生成入口固定为 dist/index.js，不经 JSON import 改变 rootDir 或输出结构。

将 `$sdk` 设为同一版本分发包中 `npm/apitern-plugin-sdk-0.1.1-alpha.tgz` 的绝对路径。需要自己打包时，在已安装依赖的 ApiTern 仓库根目录执行以下命令。

```powershell
pnpm -C packages/plugin-sdk build
pnpm -C packages/plugin-sdk pack --pack-destination ../../local/plugin-sdk
$sdk = (Resolve-Path -LiteralPath ./local/plugin-sdk/apitern-plugin-sdk-0.1.1-alpha.tgz).Path
```

在同一 PowerShell 窗口进入作者工程，安装本地 SDK，再构建并运行契约测试。离线时请先准备第三方依赖及开发工具缓存。

```powershell
Set-Location -LiteralPath $demo
pnpm add --offline -D "$sdk"
pnpm build
pnpm test
```

SDK 的 peer 版本为 `^0.1.0 || =0.1.1-alpha`，本地作者 dev 依赖指向上述配套 tarball。构建工具沿用 TypeScript 5.9.2、Vitest 4.1.11、@types/node 26.4.0，Node >=22.19.0。本流程不执行 npm 发布。完整作者例子位于 `examples/plugin-sdk-v1`；源码只从 SDK 导入公开类型，不依赖 Core。

作者测试使用 `@apitern/plugin-sdk/testing` 的 checkPluginContract 实际执行 setup 并校验清单/注册对应，再实际调用断言。helper 不会代作者执行有副作用的 protocol/reporter；作者需自行验证回调行为。示例文本 reporter 读取 ReportView.rows，分别展示可选 logical/requestFacts；逻辑恢复通过不代表原执行行零失败。输入只来自本次运行已有 evidence 投影策略，V1 不提供新增凭据访问或输出净化算法。

## 静态清单与用户登记

包根目录必须有 apitern-plugin.json，package exports 暴露 `./apitern-plugin.json`，files 包含清单与 dist。结构示例：

```json
{
  "manifestVersion": 1,
  "id": "local.apitern-plugin-demo",
  "name": "apitern-plugin-demo",
  "version": "0.1.0",
  "apiVersion": 1,
  "engines": { "apitern": ">=0.1.0 <0.2.0 || =0.1.1-alpha" },
  "entry": "./dist/index.js",
  "capabilities": ["assert", "reporter"],
  "contributions": [
    { "kind": "assert", "id": "local.apitern-plugin-demo/assert.has-field" },
    { "kind": "reporter", "id": "local.apitern-plugin-demo/reporter.text" }
  ]
}
```

登记后，宿主会以本机用户权限执行该插件。先核对来源、清单、入口代码和构建产物。在作者工程预览登记内容，确认信任后将对应条目合并到 `~/.apicc/plugins.json` 的 `plugins` 数组，保留其他条目和绑定。

```powershell
@{ plugins = @(@{ source = (Resolve-Path -LiteralPath .).Path; config = @{} }) } | ConvertTo-Json -Depth 4
```

source 支持已安装包名、本地包根目录或 apitern-plugin.json 文件；相对路径以用户清单所在目录（通常 ~/.apicc）为基准，绝对路径按原位置使用。旧字符串登记也可指向 V1 包。只登记 dist 目录而该处没有清单会被拒绝。

已经登记的 V1 插件可保留原包名、插件 ID、`apicc-plugin.json` 和 `engines.apicc`。新插件使用 `apitern-plugin.json` 与 `engines.apitern`。同一插件只保留一个清单文件，如需两个导出名，应让它们指向同一个文件。两个引擎字段同时出现时须完全相同。清单冲突、版本不兼容或占用 `apitern.*`、`apicc.*` 保留命名空间时，宿主在执行插件模块前拒绝加载。仅改包名不会授予信任或迁移贡献 ID。

保持包名和 ID 可以保留现有绑定。已编译的旧插件若仍导入原作用域下的 SDK，需要保留原有本地依赖。迁移源码后用新 SDK 重新构建并运行契约测试。使用 `apitern plugins list --json` 核对来源、已加载和已停用列表。临时排除个人插件可用 `apitern --no-plugins plugins list`。

config 只放 configSchema.fields 声明的非敏感 string/number/boolean/enum 参数；未声明 schema 只接受空对象，未知字段或类型不符拒绝。不要把口令、token 或私钥存入 config，凭据使用宿主已有凭据入口。停用单项可用 `{ "source": "...", "enabled": false }`。

协议/认证贡献需要用户在顶层 bindings 显式选择；键名为复数 protocols/auths（内部 registry 字段不属于用户格式）：

```json
{
  "plugins": [{ "source": "C:/your/trusted-protocol-plugin", "config": {} }],
  "bindings": {
    "protocols": { "http": "example.transport/protocol.http" },
    "auths": { "bearer": "example.transport/auth.bearer" }
  }
}
```

使用上述配置前要把贡献 ID 替换成实际安装的标识。生成器的基础模板只含断言与报告器，仓库完整示例另含 `protocol.managed`、`auth.standard` 等扩展。未显式绑定时保留内置实现。

重启宿主后用 `apitern plugins list --json` 核对 `loaded` 中的来源和插件 ID，并确认 `problems` 中无相关错误。验证报告器会运行真实请求。仅在已获授权的测试工作区内按以下步骤执行，集合路径取自 [CLI 中的完整 UUID 路径](cli-automation.md#从旧路径迁移)。

```powershell
$collection = Read-Host '输入集合完整路径，止于集合 UUID'
$environment = Read-Host '输入该项目的测试环境名称'
apitern run $collection --env $environment --reporters local.apitern-plugin-demo/reporter.text
```

## 桌面导出已保存的报告

在本地运行记录打开报告，选择「插件导出」，按名称、版本和贡献标识选择兼容的报告器，再选保存位置。取消保存或关闭面板会保留原报告。宿主导出前复查项目归属和报告摘要，导出不会重新执行任务。旧记录缺少可核对的归属或摘要时无法导出。没有兼容插件时可关闭面板，完成本机登记后重启再试。

## 企业协议市场

在管理台的项目代理设置中打开「企业协议市场」。项目管理员选择声明文件、注明来源并决定是否允许离线使用，提交审核。审核中不能安装。在核对版本、操作、字段、离线范围和包摘要后批准。要用于代理，还要选择已关联到本项目的节点并确认部署。管理台记录操作人、节点、时间和包摘要，展示最近 40 次操作。

声明式协议 `apicc-rpc-v1` 复用宿主管理的 HTTP 地址、方法、正文、认证、超时、取消和断言。包声明协议名称、版本、业务操作和公开参数，不能提供脚本、传输实现、端点或凭据。可将下面的示例另存为 UTF-8 文件。

```json
{
  "format": "apicc-rpc-v1",
  "id": "orders.rpc",
  "name": "Order lookup",
  "version": "1.2.3",
  "operations": ["find", "reserve"],
  "fields": [
    { "id": "channel", "name": "Channel", "kind": "choice", "required": true, "options": ["web", "mobile"] }
  ]
}
```

字段类型支持 `choice`、`integer` 和 `token`。单包最多 32 KiB、32 个操作和 16 个字段。项目保存定义时会记录包摘要、版本、选中操作和参数。`apicc-rpc-v1` 保留原协议头，发送示例时，服务收到 `X-APICC-Protocol: orders.rpc@1.2.3`、`X-APICC-Operation: find` 和 `X-APICC-Field-channel: web`。使用企业协议时，`X-ApiTern-*` 与 `X-Apicc-*` 均为保留头，不能由请求自行添加或重写。企业协议不能叠加个人协议插件，暂不支持压测。

在桌面端打开 HTTP 请求的协议菜单，选择「企业协议与市场」。在线项目会刷新批准清单。离线项目只列出此前已同步且获准离线使用的版本。在本项目安装所需版本，选择操作和参数后应用到草稿，再保存请求。取消编辑不会写入请求，已单独确认的安装仍然有效。卸载或撤回后，原绑定继续保存在项目里，发送时明确拒绝。若要恢复普通 HTTP，需要在编辑器中明确解除绑定，检查草稿并保存。

CLI 使用独立的 `market` 子命令。线上操作传成员配置和线上项目 ID，本地操作传工作区路径和该工作区的项目 UUID。下表按任务选择命令，先替换为自己有权使用的配置、项目和摘要。

| 任务 | 命令格式 |
| --- | --- |
| 在线查询 | `apitern market list --profile team --project-id 33 --search orders` |
| 在线安装 | `apitern market install <digest> --profile team --project-id 33` |
| 本地查询 | `apitern market list --workspace ./project --project-id <uuid>` |
| 导出 | `apitern market export <digest> --file ./orders.json --workspace ./project --project-id <uuid>` |
| 离线安装 | `apitern market install <digest> --file ./orders.json --workspace ./project --project-id <uuid>` |
| 升级 | `apitern market upgrade <new-digest> --workspace ./project --project-id <uuid>` |
| 回退 | `apitern market rollback <previous-digest> --workspace ./project --project-id <uuid>` |
| 卸载 | `apitern market uninstall <digest> --workspace ./project --project-id <uuid>` |

离线导入要和本机个人身份曾经同步的批准内容逐字节相同。同一摘要有多个来源时，可按列表返回的 `--issuer` 选择授权来源。委托身份单独保存安装记录，不能为个人或其他委托安装协议。项目文件不能触发自动安装。在线本机在准备和确认启动时分别核对有效版本与项目许可，代理在准备和收到启动许可后按当前作业再次核对节点部署。撤回不改变运行中的任务或已保存的项目定义。与平台断开的离线副本，需在原在线项目重新同步后才能得知撤回。

## 诊断、升级与信任

清单版本、API、宿主范围、不支持能力和静态冲突在 import/setup 前检查；plugins list 显示可读原因与诊断 code。同步 setup 必须恰好注册声明贡献，抛错、返回 Promise 或注册无效均撤销整次贡献，避免半注册。其他插件仍可加载；任意受信插件代码造成的外部副作用无法回滚。

无清单试验插件需要新增 V1 清单、公开 SDK 的 definePlugin/context.register，迁移旧 name/version/setup 与 ctx.registry 注册方式；不能继续以 Core 内部类型作为外部契约。清单和模块 manifest 必须一致。修改插件、配置或构建产物后重启 CLI/桌面生效；`--no-plugins` 可关闭加载。

登记插件表示信任它以本机用户权限运行代码。它不是沙箱，setup 及回调可访问 Node 文件系统、网络和环境。加载器只消费用户主动登记的本机插件，不从项目、导入资产或工作区自动安装/加载；团队可分享操作说明，由每个用户主动登记。包名必须已安装，source 不会触发下载；本机摘要用于运行身份核对，不等于 npm 全依赖闭包签名或权限隔离。

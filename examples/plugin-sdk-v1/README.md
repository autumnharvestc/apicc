# apitern-plugin-demo

SDK V1 本地作者包包含受管传输、两种认证、断言、HTTP 导入和文本报告器。每项贡献以 `local.apitern-plugin-demo/` 开头。
配套 SDK 与宿主版本为 0.1.1-alpha，API 主版本为 1。清单 engines.apitern 仅额外接纳明确列出的先行版本。

## 构建与测试

在已安装依赖的 ApiTern 仓库根目录打开 PowerShell 7。把示例复制到仓库外的新目录。若已有同版本的本地分发包，可跳过构建和打包，直接将 `$sdk` 设为 `npm/apitern-plugin-sdk-0.1.1-alpha.tgz` 的绝对路径。

```powershell
$demo = Join-Path $HOME 'apitern-plugin-demo'
if (Test-Path -LiteralPath $demo) { throw '请先选择未使用的示例目录' }
Copy-Item -LiteralPath ./examples/plugin-sdk-v1 -Destination $demo -Recurse
pnpm -C packages/plugin-sdk build
pnpm -C packages/plugin-sdk pack --pack-destination ../../local/plugin-sdk
$sdk = (Resolve-Path -LiteralPath ./local/plugin-sdk/apitern-plugin-sdk-0.1.1-alpha.tgz).Path
```

在同一窗口中安装本地 `@apitern/plugin-sdk`。离线安装需要目标平台的第三方依赖和开发工具缓存。

```powershell
Set-Location -LiteralPath $demo
pnpm add --offline -D "$sdk"
pnpm build
pnpm test
```

源码只导入公开 SDK，无需 Core。构建入口为 `dist/index.js`。测试使用 `@apitern/plugin-sdk/testing` 检查静态清单与源码 manifest 一致，并实际调用断言。

## 本地登记与执行

登记表示信任该插件以本机用户权限运行。先核对 `apitern-plugin.json`、源码和构建产物，在示例目录预览登记内容。确认信任后将对应条目合并到用户级 `~/.apicc/plugins.json` 的 `plugins` 数组，保留其他条目与绑定。命令生成的同名基础模板和本示例使用相同 ID，只登记其中一个。

```powershell
@{ plugins = @(@{ source = (Resolve-Path -LiteralPath .).Path; config = @{} }) } | ConvertTo-Json -Depth 4
```

source 也可为已安装包名或 apitern-plugin.json 文件；相对路径以用户清单所在目录为基准。
本例未声明 configSchema，只接受空 config；自定义配置仅用于已声明的非敏感参数，凭据沿宿主的既有凭据入口。
修改清单/配置/构建产物后重启 CLI 或桌面生效。不会自动安装或从工作区加载插件。

用 `apitern plugins list --json` 核对 `loaded` 中的来源与 ID，并检查 `problems`。用 `apitern --no-plugins plugins list` 可临时关闭插件。以下命令会实际发送业务请求，只在获准的测试工作区执行。集合路径使用所选接口 `apiPath` 从开头截至集合 UUID 的部分。

```powershell
$collection = Read-Host '输入集合完整路径'
$environment = Read-Host '输入测试环境名称'
apitern run $collection --env $environment --reporters local.apitern-plugin-demo/reporter.text
```

单独禁用时将该条目的 `enabled` 设为 `false`，重启后用 `apitern plugins list --json` 核对 `disabled`。卸载时仅移除本项及对应绑定，保留其他条目，重启后再核对已加载和禁用列表。

## 验证各类贡献

| 贡献 | 操作及观察 |
| --- | --- |
| `protocol.managed` | 用户在 `bindings.protocols` 对 `http`、`websocket` 或 `soap` 设置完整贡献 ID。请求加入 `X-Demo-Managed: 1`，由宿主传输一次，取消或传输失败原样返回。 |
| `auth.standard` | 在 `bindings.auths` 对 `bearer`、`basic` 或 `apikey` 设置完整贡献 ID，按请求定义生成认证头或查询项。 |
| `auth.demo-signature` | 仅在隔离样例中替换 `bearer` 绑定。演示以合成令牌签署协议和 URL，无防重放设计，不用于生产系统。 |
| `assert.has-field` | 断言目标为 `bodyJson`，期望值填写字段名。区分目标不存在、类型不符和字段缺失，在有证据的失败项显示差异路径。 |
| `importer.http-lines` | 创建扩展名为 `.apitern-http` 的文件，原有 `.apicc-http` 文件也可使用。每行填写 `GET https://example.test/orders` 形式的请求。先运行 `apitern import orders.apitern-http --group orders` 预览，再附加 `--yes` 写入草稿项目。查询、片段及内嵌凭据会被拒绝。 |
| `reporter.text` | 对 `run`、`run-workflow`、`test run`、`run-stress` 和 `run-stress-plan` 传入 `--reporters local.apitern-plugin-demo/reporter.text`。普通报告分列执行行、逻辑结果和请求事实，压测分列用例行、请求、迭代和证据样本。 |

所有协议和认证绑定均须由用户明确配置。每次修改后重启宿主。仅在受控测试环境中使用合成凭据和本机服务。

登记表示信任插件以本机用户权限执行；它不是沙箱。SDK V1 只开放 protocol/auth/assert/importer/reporter，不包含既有 scriptEngine/storage 试验入口。
加载器在执行前检查静态清单、API/宿主范围和冲突；不兼容或缺清单会在 plugins list 给出诊断。setup 必须同步，失败会撤销本次贡献，避免半注册；无法回滚插件任意外部副作用。
旧无清单试验插件须迁移到 V1 静态清单、definePlugin 和 context.register；不再直接注册 Core registry。可用 --no-plugins 关闭本机插件。
本流程只本地构建、pack 和主动登记，不执行 npm 发布或自动安装。更多见 ApiTern 仓库 docs/plugins.md。

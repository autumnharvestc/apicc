# @apitern/plugin-sdk

ApiTern 本机插件的公开 SDK，包版本 0.1.1-alpha、API 主版本 1。当前宿主产品版本为 0.1.1-alpha。插件通过静态清单 `engines.apitern` 单独声明宿主兼容范围。这三个版本各有用途，不能互相替代。

本包不导入或重新导出 Core、Electron 或内部资源句柄。Node.js 要求 >=22.19.0。作者自检入口按宿主相同的 semver 规则核对版本。

## 本地作者流程

SDK 首版仅使用本地 tarball；不会自动安装或发布到 npm。在 ApiTern 仓库执行：

```powershell
pnpm -C packages/plugin-sdk build
pnpm -C packages/plugin-sdk pack --pack-destination ../../local/plugin-sdk
$sdk = (Resolve-Path -LiteralPath ./local/plugin-sdk/apitern-plugin-sdk-0.1.1-alpha.tgz).Path
apitern create-plugin apitern-plugin-demo --dir C:/your/author-projects
```

在生成的作者工程中安装实际 tarball 的绝对路径，然后构建、自检：

```powershell
pnpm add -D "$sdk"
pnpm install
pnpm build
pnpm test
```

仓库的 `examples/plugin-sdk-v1` 是相同结构的完整例子。作者包保留 SDK 的 peer/dev 依赖，不需要 Core；本地安装会将 dev 依赖解析到 tarball。

## 公开入口

`@apitern/plugin-sdk` 导出纯 DTO 类型、`definePlugin`、`validatePluginManifest`、`validatePluginConfig` 和 `validatePluginContribution`。V1 贡献类型为 protocol、auth、assert、importer、reporter；既有 scriptEngine/storage 试验 API 不属于 SDK V1。

`@apitern/plugin-sdk/testing` 提供 `checkPluginContract`。传入解析后的 `staticManifest` 以及目标 `hostVersion`，会在 setup 前核对静态声明和宿主版本，未传宿主版本时按当前安装的 SDK 包版本检查。然后执行同步 setup，校验声明与注册是否对应，返回收集到的贡献供作者测试。

`@apitern/plugin-sdk/importer` 公开 `createHttpImportProject(input: HttpImportInputV1)`，可从项目名称、模块名称、具名请求的 HTTP 方法和绝对地址生成草稿项目。地址仅接受 HTTP(S) 来源与路径。作者可以读取 `diagnostics[].path` 定位原输入，宿主对最终项目另做完整结构与引用检查。示例见 `examples/plugin-sdk-v1`。

生成包中下面的作者测试可直接执行：

```ts
import { expect } from "vitest";
import { checkPluginContract } from "@apitern/plugin-sdk/testing";
import { plugin } from "../src/index.js";

const checked = checkPluginContract(plugin, { config: {} });
expect(checked.problems).toEqual([]);
const assertion = checked.contributions.find(item => item.kind === "assert");
if (assertion?.kind !== "assert") throw new Error("示例断言未注册");
expect(assertion.evaluate({ id: 1 }, "id", { found: true, getModel: () => undefined }).pass).toBe(true);
```

## 静态清单与运行

作者包根目录需有 `apitern-plugin.json`，并通过 package exports 暴露 `./apitern-plugin.json`。其 entry 为 `./dist/index.js`，模块 manifest 必须与静态清单一致；setup 同步调用 `context.register`。生成器由同一元数据对象输出两份声明，作者测试核对一致性。

旧 V1 包仍可使用 `apicc-plugin.json` 和 `engines.apicc`。清单只有一份，若声明两个导出名应指向同一文件。若同时声明两个引擎字段，它们必须使用完全相同的范围字符串。插件 ID 不得使用 `apitern.*` 或 `apicc.*` 保留命名空间。改用新 SDK 时保留原插件和贡献 ID，确认已有绑定仍指向同一实现。

用户主动在 `~/.apicc/plugins.json` 的 plugins 中添加 `{ "source": "C:/path/to/plugin", "config": {} }`。source 支持已安装包名、本地包根目录或清单文件；相对路径以用户清单所在目录为基准。config 只容纳 configSchema 已声明的非敏感参数；未声明 schema 时只接受空对象。协议/认证仅经用户 `bindings.protocols` / `bindings.auths` 对已有 kind 显式绑定启用，默认使用内置实现。

`apitern plugins list` 显示准入诊断与贡献计数；修改后重启宿主生效。无清单的旧试验插件须补 V1 清单并迁移到公开 SDK 的 definePlugin/context.register。API、宿主范围或静态冲突在执行模块前拒绝；同步 setup 失败则撤销整次注册，诊断保留，不能回滚任意外部副作用。

文本报告器应区分 `ReportViewV1.rows`、可选的 `logical` 和 `requestFacts`。兼容入口由 `supports` 声明，缺省为集合和工作流。要支持套件，显式加入 `suite`。压测另行声明 `stress.versions`、`stress.evidence` 和 `stress.render`。版本 1 用于单目标，版本 2 用于计划。证据范围为 `none` 或 `summary`。后者只提供样本保留及截断计数，未采集的指标保留为空。

登记插件意味着信任其以你的本机用户权限执行，插件不是沙箱。不会从工作区自动安装或加载插件。完整说明见 ApiTern 仓库 `docs/plugins.md`。

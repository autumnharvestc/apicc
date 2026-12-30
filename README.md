# ApiTern

ApiTern 是一个**本地优先**的开源 API 测试平台，支持接口定义、调试、自动化测试、工作流编排、压测与设计导出。数据以 Git 友好的文本文件存于本地。本地模式无需登录。

## 特性

- **接口定义即代码资产**：纯文本 YAML/JSON 存储 + Git 优先，可 diff、可评审、可离线；SQLite 仅作可随时删除重建的索引缓存
- **接口调试与自动化测试**：用例、断言、变量提取、多环境变量集（支持派生），运行后产出 HTML 报告与运行历史；前置/后置操作（脚本）可在模块、文件夹与用例任一层级挂载，按执行路径有序生效
- **工作流编排**：把多个接口用例按 DAG 编排成端到端业务场景（如「登录 → 下单 → 查询 → 校验」），支持条件流转与生命周期管理，配套可视化设计器
- **多进程压测**：按虚拟用户、迭代或时长配置负载，同一执行位置的工作进程汇总为一份报告。在线项目可选择本机或获授权的执行代理。
- **开放生态导入**：支持开放 API 规范（OpenAPI）2.0/3.0 与集合文件 v2.1 兼容导入，导入前预览差异、不静默覆盖
- **AI 可消费的接口设计导出**：`export-design` 将接口定义与详细设计渲染为结构化 Markdown，供 AI 助手与自动化流水线消费
- **桌面端**：基于 Electron 的图形界面，接口调试、工作流设计、压测发起与报告查看均在本地完成
- **Web 管理后台**：服务端自托管 Web 控制台（SPA），与协作 API 同一进程部署，账号、工作区、成员与项目权限管理在浏览器完成

## 桌面端界面结构

从选环境、保存用例到查看任务和通知，参见[桌面工作台使用指南](docs/desktop-workbench-guide.md)。

工作台的设计样板、版本变化、分项验收和待实施的导航方案见[2026 年 12 月工作台改进归档](docs/archives/2026-12-workbench/README.md)。

- **主页**（顶栏入口）：本地服务器（本地目录）与远程服务器（自托管协作服务）的连接管理；分组与项目的创建/打开从这里进入——打开本地来源的项目即进入本地模式，打开远程团队空间的项目即进入在线模式。启动时自动恢复上次打开的项目（无记录或恢复失败则回到主页）
- **接口**：项目内按 模块（一个服务）→ 文件夹 → 接口 组织，树形层级 + 搜索；调试（请求编辑/响应查看，环境按项目记忆）与设计两个子视图
- **测试**：维护单接口用例、测试套件和数据集；本地项目可进入场景用例，在线项目可管理压测计划
- **环境**：全局变量与全局参数（Query/Header/Cookie/Body，归属项目）+ 多环境（环境变量、按模块设置的前置 URL，支持环境派生）
- **工作流 / 运行**：场景编排设计与集合/工作流运行、历史报告
- **设置**（顶栏齿轮）：插件管理

数据层级：`工作区目录 → 分组 → 项目 → 模块 → 文件夹 → 接口 → 用例`；环境归属项目，全局变量与全局参数归属项目并跨模块生效。

### 预览和导出本地接口文档

打开本地项目，在「接口」目录中选中已保存的接口，切到「设计 → 文档」查看预览。点击「导出文档」，选择 HTML 和范围。项目、模块、文件夹、接口或标签范围默认导出已保存版本。有未保存改动时，可选择「保存并导出」或「仅导出此草稿」。

用浏览器打开导出的 HTML，可离线按接口名或路径搜索，从目录跳到对应接口。窄窗下先展开目录。浏览器拒绝复制时，选中示例原文手动复制。

## 快速开始

按使用场景选择 0.1.1-alpha 的本地分发包。版本和验收范围见[当前验收状态](docs/archives/releases/0.1.1-alpha/README.md)。

| 用途 | 使用入口 |
| --- | --- |
| Windows 桌面 | 保留整个桌面目录，运行 `ApiTern-Desktop.exe`。从主页选择本地目录或登录团队空间，参阅[工作台指南](docs/desktop-workbench-guide.md) |
| Windows 便携命令行 | 只将含 `apitern.cmd`、`node.exe` 的 CLI 目录加入 PATH，运行 `apitern --version` 和 `apitern --no-plugins --output json doctor`。旧脚本仍可用 `apicc.cmd` |
| 独立 Node 工程 | 用[本地 npm 包安装说明](docs/cli-automation.md#安装本地-npm-包)安装 CLI、平台 SDK 或插件 SDK。当前不依赖 `@apitern` 作用域的公共发布 |

新工作区使用 `apitern.workspace.yaml`。已有工作区只有 `apicc.workspace.yaml` 时继续读写原文件。两个文件共存时会阻止打开，请先备份并核对哪份对应当前项目。原有 `.apicc` 私有目录保持不变。

### 从源码运行 CLI

以下步骤使用 Node.js 22.19.0 与 pnpm 11.21.0。仓库地址仍为 [autumnharvestc/apicc](https://github.com/autumnharvestc/apicc)，本地目录可自定。

```bash
git clone https://github.com/autumnharvestc/apicc.git apitern
cd apitern
pnpm install --frozen-lockfile
pnpm -C packages/plugin-sdk build
pnpm -C packages/core build
pnpm -C packages/execution build
pnpm -C packages/cli build
node packages/cli/dist/bin.js --no-plugins --help
node packages/cli/dist/bin.js --no-plugins --output json doctor
```

下文以安装后的 `apitern` 命令为例。在源码根目录可将它替换为 `node packages/cli/dist/bin.js`。

首次使用可按[CLI 快速入门与命令手册](docs/cli-automation.md)在空目录创建独立工作区，导入一个合成订单接口、查找项目与接口并导出设计。已有工作区使用 `--workspace`，在线项目使用 `--online-profile`。先运行 `projects list`，再把返回的 `projectRef` 传入 `--project`。旧命令需要完整 UUID 路径，可从 `apis list` 的 `apiPath` 获取。下文未指定来源的命令沿用本地工作区用法。

将平台接入自己的程序，可查看 [TypeScript 平台 SDK 与独立工程示例](packages/cli/platform-sdk/README.md)。扩展断言、导入或报告可参考[插件作者指南](docs/plugins.md)。导出业务接口的 TypeScript 客户端使用命令手册中的 `generate-client`。

服务端（团队协作/管理后台）支持 Docker Compose 与 k8s 一键部署（含首个管理员引导），见 [部署说明](docs/deploy.md)。

`debug` 只接受完整 API UUID 路径，并且必须指定 `--request <json-file>` 或成对的 `--case <id> --scope <scope>`；case scope 必须是当前环境下最近有效的版本。`--request` 文件必须位于工作区根目录内且符合该 API 的 `ApiRequest` 结构；CLI 不接受游离自由请求。输出为有界、安全投影 JSON，失败时退出码为 `1`。调试默认追加到本机私有历史，`--no-history` 仅跳过本次追加。

`run-stress` 会执行所选用例的完整语义：参数、数据驱动行、前置/后置操作与脚本，以及声明式和脚本断言；HTTP 200 但断言失败仍计为业务失败并使 verdict 失败。`--allow-target <origin>` 只确认精确的 HTTP(S) origin，路径变化不需要重复确认，但 scheme、host 或 port 变化必须重新确认；项目 `deniedOrigins` 始终优先，不能由该参数覆盖。压测分片仅在本机以多进程运行，尚未提供跨机器远程 agent；`--shards` 必须不大于 `--concurrency`，且当前版本只允许单 shard 使用 `--max-rps`，多 shard + RPS 上限会在发起请求前拒绝（不会静默拆分上限）。

报告中的 generator 指标描述施压端资源。若 `generator.saturated` 为 `true`，CLI 与桌面端会单独提示施压端已饱和；此时结果不能单独用于判断服务端上限。阈值违反、业务失败和分片失败都会使命令退出码为 `1`。
generator 或安全元数据不可采集时，报告会明确标记“未采集/不可用”，不会以零值伪造指标；全 shard 失败仍会落盘严格失败报告并以退出码 `1` 返回。RPS、延迟与阈值分母只包含已开始、已完成且非 aborted 的请求尝试。

### 从源码构建桌面目录版

在仓库根目录执行。首次构建需要访问依赖仓库和 Electron 发行镜像，目录版入口会准备当前 Node.js 平台和架构的 Electron，核对实际版本并构建依赖。无需先启动开发版。

```bash
pnpm install --frozen-lockfile
pnpm -C apps/desktop dist:dir
```

Windows 在 `apps/desktop/release/win-unpacked/` 中运行 `ApiTern-Desktop.exe`，保留同目录资源。创建快捷方式时可将其命名为 `ApiTern`。只有命令行目录需要加入 PATH。需要开发模式时使用 `pnpm -C apps/desktop dev`。

遇到运行时下载失败时，先检查网络和仓库 `.npmrc` 的镜像设置，执行 `pnpm -C apps/desktop prepare:electron` 确认版本、平台和架构，再重试打包。如果切换了架构，使用目标机器对应的 Node.js 重新安装依赖。离线构建前在同平台、同架构的环境准备锁文件所需依赖、已安装的 Electron 运行时和打包工具缓存。仅有 pnpm 缓存不能保证离线打包成功。

## MCP 服务器（agent 接入）

从工作区根目录启动标准流服务，握手名为 `apitern`。在线成员可将 `--workspace .` 换成 `--online-profile` 和已登录的配置名。默认只读，传入 `--allow-run` 才会开放准备、启动和取消已保存目标的工具。

```bash
apitern mcp --workspace .
```

在 [MCP 接入](docs/mcp.md)中查看宿主配置和独立示例。连接已有的 `apitern-remote` 服务时，参阅[远程授权与审批](docs/remote-automation.md)。个人模型、预算和外发确认见 [AI 与 MCP 使用说明](docs/f7e-ai-mcp.md)。

## 开发

涉及页面或离线 HTML 的设计、实现与审核，请遵循[页面展示规范](docs/ui-presentation-guidelines.md)：主视图面向用户可读，原始 JSON 次级可查；API 正文和契约编辑等必要场景保留原格式。

暂不排期的功能见[低优先级需求池](docs/backlog.md)；用户明确无限期暂缓的专项仍以[无限期延迟清单](docs/deferred-work.md)为准。

```bash
pnpm -r test   # 各包测试（vitest）
pnpm -r build  # 全量构建
```

### 目录结构

| 目录 | 说明 |
|---|---|
| `packages/core` | 领域核心：数据模型、存储、执行引擎（集合/工作流/压测）、导入器、报告器 |
| `packages/cli` | `apitern` 命令行工具、MCP 服务与平台 SDK |
| `packages/plugin-sdk` | 插件类型、清单校验与作者契约测试 |
| `apps/desktop` | Electron 桌面端（设计器 UI、压测视图） |
| `server/` | 在线协作服务端（Spring Boot + H2），运行与配置见 `server/README.md` |
| `docs/` | 设计规格与实现计划 |

## CI

推送与 PR 会自动触发四 job 门禁：三包构建与测试（core 另行类型检查，覆盖测试文件）、服务端测试（JDK 21）、品牌中立扫描、（main 分支推送时）Windows 打包冒烟，见 `.github/workflows/ci.yml`。

Windows 本地全量门禁使用 PowerShell 5 兼容入口（要求 Node 22.19+、JDK 21；服务端 Maven 测试产物写入一次性临时目录）：

```powershell
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-21.0.12'
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/test-all.ps1
```

## 许可证

项目代码采用 [MIT](LICENSE)。**ApiTern 燕鸥图标不在 MIT 授权范围内**，详见[品牌图标说明](apps/brand/README.md)。分发时请保留 [NOTICE](NOTICE) 和各组件的原始许可及署名。参阅[第三方依赖审计与再分发注意事项](docs/archives/releases/0.1.1-alpha/brand/dependency-licenses.md)。

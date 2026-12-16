<!-- 徽章：远端仓库建立后启用 [![CI](<repo>/actions/workflows/ci.yml/badge.svg)](<repo>/actions) -->

# apicc

apicc 是一个开源（MIT）的、**本地优先**的 API 全生命周期平台：接口定义、调试、自动化测试、工作流编排、压测一站式覆盖。数据以 Git 友好的文本文件存于本地，免登录的本地模式功能完备——下载即用，数据不出本机。

## 特性

- **接口定义即代码资产**：纯文本 YAML/JSON 存储 + Git 优先，可 diff、可评审、可离线；SQLite 仅作可随时删除重建的索引缓存
- **接口调试与自动化测试**：用例、断言、变量提取、多环境变量集（支持派生），运行后产出 HTML 报告与运行历史；前置/后置操作（脚本）可在模块、文件夹与用例任一层级挂载，按执行路径有序生效
- **工作流编排**：把多个接口用例按 DAG 编排成端到端业务场景（如「登录 → 下单 → 查询 → 校验」），支持条件流转与生命周期管理，配套可视化设计器
- **多进程压测**：按虚拟用户、迭代或时长配置负载，同一执行位置的工作进程汇总为一份报告。在线项目可选择本机或获授权的执行代理。
- **开放生态导入**：支持开放 API 规范（OpenAPI）2.0/3.0 与集合文件 v2.1 兼容导入，导入前预览差异、不静默覆盖
- **AI 可消费的接口设计导出**：`export-design` 将接口定义与详细设计渲染为结构化 Markdown，供 AI 助手与自动化流水线消费
- **桌面端**：基于 Electron 的图形界面，接口调试、工作流设计、压测发起与报告查看均在本地完成
- **Web 管理后台**：服务端自托管 Web 控制制台（SPA），与协作 API 同一进程部署，账号、工作区、成员与项目权限管理在浏览器完成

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

## 快速开始

环境要求：Node.js ≥ 22.19、pnpm ≥ 9。

```bash
git clone <repo-url> apicc
cd apicc
pnpm install
pnpm -r build
```

命令行入口为 `packages/cli/dist/bin.js`（下例以 `apicc` 指代，可自行设置别名）。所有命令均以本地工作区（含 `apicc.workspace.yaml` 的目录）为根。工作区本身是纯文本目录（分组 / 项目 / 集合 / 接口等层级），可手工编写、经 Git 版本化，或在桌面端中创建；层级约定见 `docs/` 下的设计规格。

服务端（团队协作/管理后台）支持 Docker Compose 与 k8s 一键部署（含首个管理员引导），见 [docs/deploy.md](docs/deploy.md)。

```bash
# 校验工作区结构
apicc validate my-workspace

# 运行集合（--env 为必填，报告默认输出到工作区根 .apicc/runs）
apicc run groups/ecommerce/projects/order-service/collections/order-api --env dev

# 运行工作流（DAG 场景）
apicc run-workflow groups/ecommerce/projects/order-service/workflows/checkout --env dev

# 本地调试一个当前环境下最近有效的用例
apicc debug groups/ecommerce/projects/order-service/apis/create-order --env dev --case ok --scope dev

# 或执行绑定到该 API 的 ApiRequest JSON 草稿；请求文件相对工作区根
apicc debug groups/ecommerce/projects/order-service/apis/create-order --root ./my-workspace \
  --request .apicc/draft-request.json --settings '{"headersTimeoutMs":500}' --no-history

# 查询/配置本机持久调试历史（--no-history 只影响单次运行，不修改此设置）
apicc debug-history config
apicc debug-history config --enabled false --days 14 --max-records 500

# 压测接口（--case 与 --concurrency 必填）：本地并发 4、共 100 次迭代（也可用 --duration 按秒数施压）
# 阈值和 --allow-target 只对本次运行生效；origin 必须与最终请求的 scheme/host/port 精确匹配
apicc run-stress groups/ecommerce/projects/order-service/apis/create-order --case ok --env dev --concurrency 4 --iterations 100 \
  --max-error-rate 0.05 --max-assertion-failure-rate 0 --max-p95-ms 500 --min-rps 1 \
  --connection-mode pooled --allow-target https://api.example.com

# 导出接口设计（Markdown，供 AI 消费）
apicc export-design groups/ecommerce/projects/order-service/apis/create-order

# 导入外部定义（默认仅预览，--yes 确认写入；--group 必填）
apicc import order-api.json --group ecommerce
```

各命令完整参数以 `apicc <command> --help` 为准。

`debug` 只接受完整 API UUID 路径，并且必须指定 `--request <json-file>` 或成对的 `--case <id> --scope <scope>`；case scope 必须是当前环境下最近有效的版本。`--request` 文件必须位于工作区根目录内且符合该 API 的 `ApiRequest` 结构；CLI 不接受游离自由请求。输出为有界、安全投影 JSON，失败时退出码为 `1`。调试默认追加到本机私有历史，`--no-history` 仅跳过本次追加。

`run-stress` 会执行所选用例的完整语义：参数、数据驱动行、前置/后置操作与脚本，以及声明式和脚本断言；HTTP 200 但断言失败仍计为业务失败并使 verdict 失败。`--allow-target <origin>` 只确认精确的 HTTP(S) origin，路径变化不需要重复确认，但 scheme、host 或 port 变化必须重新确认；项目 `deniedOrigins` 始终优先，不能由该参数覆盖。压测分片仅在本机以多进程运行，尚未提供跨机器远程 agent；`--shards` 必须不大于 `--concurrency`，且当前版本只允许单 shard 使用 `--max-rps`，多 shard + RPS 上限会在发起请求前拒绝（不会静默拆分上限）。

报告中的 generator 指标描述施压端资源。若 `generator.saturated` 为 `true`，CLI 与桌面端会单独提示施压端已饱和；此时结果不能单独用于判断服务端上限。阈值违反、业务失败和分片失败都会使命令退出码为 `1`。
generator 或安全元数据不可采集时，报告会明确标记“未采集/不可用”，不会以零值伪造指标；全 shard 失败仍会落盘严格失败报告并以退出码 `1` 返回。RPS、延迟与阈值分母只包含已开始、已完成且非 aborted 的请求尝试。

桌面端：

```bash
pnpm -C apps/desktop dev        # 开发模式（内部先构建再启动 Electron）
pnpm -C apps/desktop dist:dir   # 打包为本地目录（免安装运行）
```

## MCP 服务器（agent 接入）

`apicc mcp --workspace <工作区根>` 或 `apicc mcp --online-profile <成员来源>` 启动固定来源 stdio MCP，默认只读资产和报告。`--allow-run` 才开放已保存 case/suite/workflow 的 `prepare-run`、`start-run`、`cancel-run`；旧本地 `list-apis`、`get-api-design` 和显式开启的 `run-case` 保留兼容。个人 AI 设置、三协议、在线登录、预算、人工确认及不确定提交处置见 [AI 与 MCP 使用说明](docs/f7e-ai-mcp.md)，客户端 JSON 配置见 [MCP 接入](docs/mcp.md)。F7e 开发与验收已完成，门禁、目录包及验证限制见[阶段最终回执](docs/superpowers/plans/2026-10-30-apicc-f7e-ai-mcp.md#阶段最终回执2026-11-01)；尚未提交、合并或推送。

```bash
apicc mcp --workspace /path/to/your-workspace [--allow-run]
```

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
| `packages/cli` | 命令行工具（`apicc`） |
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

[MIT](LICENSE)

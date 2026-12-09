# CI121 入口迁移回归修复

日期：2026-12-09（Asia/Shanghai）。基线 `e7c9a060`，分支 `codex/ci121-regressions`。原日志目录：`D:/workspace/project-2/apicc/local/ci121-test.log`。本次只修改桌面测试与归档，不修改产品入口、权限、运行时或 CI 标准；未使用 superpowers skill。

## 四份任务日志与未完成项

完整原始文件的行数、SHA-256 和错误索引保留在 `local/ci121-repair/log-inventory.json`；四份汇总日志的实际任务结果和逐包统计在 `remote-results.json`。提取时排除 Node 编排测试中以 `#` 打印的模拟命令，避免把替身的“passed”当作真实 CI 阶段完成。

| CI121 任务 | 实际结果 |
|---|---|
| 品牌中立门禁 | 通过，3 个步骤命令完成 |
| 服务端测试 | 通过；Maven 2214 项，失败/错误/跳过均 0 |
| Windows 打包冒烟 | 通过；20 个步骤命令完成，包括实际目录包、renderer、IPC/Core/viewer 与 source-host 冒烟 |
| SDK 与各包 build + test | 构建、类型及生成边界已通过；递归包测试在桌面 App 的一项旧入口用例失败 |
| 部署冒烟 | 被依赖失败阻断，没有执行结果，不能按通过处理 |

包测试细分：plugin-sdk 11 项通过；Core 3064 项通过、1 项跳过；share-viewer 45 项通过；execution 973 项通过、10 项跳过；管理台 528 项通过；collaboration-runtime 168 项通过。桌面 2770 项通过、1 项失败、2 项跳过。runner-agent 仅有启动组和启动命令，无最终统计；CLI 没有测试组，均不能称为本次 CI 已通过。

## 根因与有界修复

失败用例仍查找项目工具中的 `project-connection-account`、`project-online-migrate`、`project-online-exit`。这些选择器已过期：此前已确认的 [U07 任务](audit.md) 将账户归主页连接管理，项目工具聚焦项目业务；迁移和退出按工作区作用域操作。

实际产品链路完整：

| 动作 | 当前入口与处理链 |
|---|---|
| 查看账户 | 主页服务器区 `home-server-account` → `online.openConnectionAccount` → 原账户对话框 |
| 迁移工作区 | 主页 `workspace-actions` → `online-migrate` → `online-workspace-action` → App 固定目标的 `requestOnlineWorkspaceAction` |
| 退出工作区 | 同一工作区菜单 `online-exit` → 固定目标、影响确认与取消；取消保留原会话和项目签 |

先以原 R7 用例直接复现缺少 `project-tools`。修复测试使其从在线项目返回主页并点击上述真实入口：继续核对原用户及服务器地址，实际打开迁移窗口并通过关闭按钮退出，再取消工作区退出，确认原工作区与项目签集合保持不变。原旧格式夹具仍不获得本地调试环境能力，未注入虚假的可执行项目上下文，也未把账户操作重新塞回项目菜单。

同类核查：桌面测试中三个旧选择器已无残留；合法 contract 项目通过已有协作场景验证当前项目业务菜单，旧格式夹具通过主页访问服务器/工作区操作，两种前提不混用。工作区菜单锁定目标、目标变化拒绝、退出取消与其他工作区保留的既有断言不删减。

## 本地定向验证

全部新运行使用指定 Node 22.19.0 直接执行 Vitest/tsc，不经会切换运行环境的本机 pnpm 包装器。

| 验证 | 结果 | 证据（`local/ci121-repair/`） |
|---|---|---|
| 原 R7 复现 | 选中 1 项失败，105 项未执行；失败点与 CI 一致 | `app-original-red.json` / `.log` |
| 新入口 R7 单项 | 选中 1/1 通过，105 项未执行 | `app-r7-green.json` |
| App 入口与邻接导航 | 命名选中 14/14 通过，92 项未执行；覆盖项目工具、账户、工作区取消/目标变化、主页项目发现及 6 种协作入口流 | `app-adjacent.json` / `.log` |
| 桌面含测试类型检查 | `tsc --noEmit -p apps/desktop/tsconfig.json` 退出 0 | `desktop-types-node22.log` |
| 后续未完成的 CLI 相对路径边界 | 单文件 6/6，含 validate/debug/MCP/旧 worker 入口 | `cli-paths-node22.json` / `.log` |
| 独立审核 | 原审查者核对日志、U07 设计、真实入口链、最终测试差异及证据；结论见回执 | `review.md` |

runner-agent 在本阶段无直接源码/测试改动，Core/execution 身份仍由同源构建动态取得，没有写死此次新哈希；相关构建前提在 CI121 已完成。这里只做相邻静态核查，不因此声称 runner-agent 测试通过。CLI 的本轮既有改动限相对路径解析，补验只跑对应 6 项，没有跑 CLI 整包。

## 遗漏与边界

上次定向选择没有覆盖这个仍保留旧入口契约的 R7 用例，这是回归选择的遗漏。本次沿入口迁移清单及真实职责补齐这一条，保留完整往返/取消断言，不靠删除失败用例或减覆盖使 CI 变绿。

远端已有的通过与本地新补验分别记录；本次未跑本地全量、完整门禁、Java 全套、重新打包或新镜像部署，未把 14 项选择性 App 测试描述为该文件全部 106 项通过。新的远端 CI 仍待提交推送后确认。

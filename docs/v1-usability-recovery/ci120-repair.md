# CI120 修复与后续步骤定向核对

日期：2026-12-09（Asia/Shanghai）。基线 `29fc9b93`，分支 `codex/ci120-boundaries`。原日志位于 `D:/workspace/project-2/apicc/local/ci120-test.log`；逐文件 SHA-256、行数和错误索引保留在本工作树 `local/ci120-repair/log-inventory.json`。本轮未使用 superpowers skill，没有执行本地全量、完整 CI 入口或把包测试拆开全部运行。

## 全部日志的结论

| CI 任务 | 实际结果 | 未执行部分 |
|---|---|---|
| SDK 与各包 build + test | Core typecheck 失败：新增 WebSocket 测试三处把 Promise resolve 当作 close 的错误回调 | 后续依赖构建、客户端/管理台/CLI、包测试没有执行 |
| 服务端测试 | 协作运行时 boundary/Core identity 漂移 | 尚未执行 Maven 测试 |
| Windows 打包冒烟 | 同一个 boundary 漂移 | 尚未完成后续构建、目录包和产物冒烟 |
| 品牌中立门禁 | 通过 | 无 |
| 部署冒烟 | 依赖任务失败，未运行；日志包没有该任务执行日志 | 新镜像、私有 CA 与协作/同步部署冒烟未执行 |

不是三个独立产品故障，也不是包测试已经执行后失败：三项失败任务由两个独立前置缺口阻断。GitHub 后续结果不能由这次本地检查代报通过。

## 修复及相邻路径

1. **测试类型**：先用含 `tests` 的 Core typecheck 复现三处 TS2345；关闭 WebSocketServer 的公共测试 helper 按错误回调显式 resolve/reject，保留真实关闭错误与资源等待。没有改协议取消/超时断言，也没有改变产品实现。
2. **生成物同源**：从当前 Core 重建协作依赖，再由原生成器更新 boundary。差异只有 `coreBuildIdentity`，原/新 request、response、error Schema 完全不变。独立干净输出和当前安装输出均为 211 个 JS，清单、逐文件摘要和总摘要一致，全部 LF；输入、同步和协作三种边界严格检查匹配，协作检查连续两次相同。没有归一化或绕过字节身份。
3. **未跑到的 App 清理**：独审发现旧测试的 `testing.remove()` 在新增删除确认后变成 no-op，并可能污染该文件共享的内存工作区。先增加清空选中项及资源清单无残留的断言，实际失败后将该清理明确确认为 `remove(() => true)`；保留另外的“无确认拒绝”用例及全部业务断言。新增断言曾触发隐式 any 编译错误，原始失败保留，随后以真实 store 返回类型约束测试对象，没有删除断言。

## 定向验证与证据

证据目录：`local/ci120-repair/`。各次运行分别记录，不合并成一次全量全绿。

| 范围 | 本次结果 | 证据 |
|---|---|---|
| Core 含测试类型 | 原三处错误复现；修正后通过；另以 Node 22.19 直接运行同一 tsc 通过 | `core-typecheck-red.log`、`core-typecheck-green.log`、`core-types-direct-node22.log` |
| 受影响包的测试类型/模板编译 | execution、collaboration、desktop TS/Vue、admin、CLI 通过；最后新增 App 断言再做桌面直接 Node22 类型检查 | `checks.json`、各 `*-types.log`、`desktop-types-direct-node22.log` |
| 干净 Core 与生成边界 | 211 文件完全一致，Schema 不变，三种严格检查通过 | `boundary-verification.json`、`.log`、`check-boundaries.mjs` |
| Core 协议/HTTP 相邻行为 | 5 个指定文件，59/59 | `core-node22.json` |
| 协作身份/协议/实际 RPC | 4 个指定文件，58/58 | `collaboration-node22.json` |
| 管理台会话/工作区/组织/策略 | 5 个指定文件，132/132 | `admin-node22.json` |
| App 受影响集成 | 选中 6/6；同文件其余 100 项未执行 | `app-green.json`；清理反例 `app-cleanup-red.json` |
| Java 认证、管理及运行时边界 | AuthPasswordLifecycleTest、AdminServiceTest、CollaborationRuntimeClientTest 三类，69/69 | `java-targeted.log` |
| CI 入口编排与退出行为 | 6/6；用替身执行器检查命令计划及失败停止，不运行计划中的全量命令 | `ci-entry-tests.log` |
| 当前品牌扫描 | 通过 | `brand-current.log` |
| 独立审核 | 冻结候选通过；原审查者核对原始失败、修复、相邻调用和最终证据 | `review.md` |

Core/协作/管理台/App 的上述 Vitest 定向执行、关键 tsc、干净编译及生成器均直接使用 Node 22.19。最初通过指定 pnpm 11.21 启动的包脚本被本机配置转调到 pnpm 12.8.1/Node 24.21；`checks.json` 的 `node` 仅是父进程标签，不能据此声称所有包编译使用 CI 同版本。原日志完整保留。Java 使用本机 Oracle 21.0.12；CI 为 Temurin 21.0.13，发行版和补丁差异没有消除。pnpm 冻结安装及干净 Linux 容器测试未重跑。

## 漏检原因与工作方式改进

上轮把 Core 构建通过当成充分的编译证据，遗漏了既有的含测试类型检查；Core 实现变化后，又遗漏了整个运行时身份绑定的生成物严格检查。两项均可用轻量的定向检查发现，无需本地全量。本次把这两项和入口契约变更后的测试清理核查写入 `AGENTS.md`，并明确按实际进程记录验证环境。

本次没有改 CI 标准、放宽断言、隐藏生成漂移，也没有宣称未执行的打包、部署或完整发布验收已通过。候选提交后仍需新的远端 CI 确认。

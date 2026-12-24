# @apicc/platform-sdk

Node.js 22.19 或以上。使用已安装的 apicc CLI 或已连接、已授权的 MCP 客户端。包含客户端、可执行示例、声明和许可证，运行时不依赖桌面程序。CLI 和控制服务需支持版本 1 的自动化操作。插件作者另装 `@apicc/plugin-sdk`。

```ts
import { createPlatform, cliTransport } from "@apicc/platform-sdk";

const client = createPlatform(cliTransport({
  cli: process.env.APICC_CLI_JS!, // 安装目录下的 dist/bin.js 绝对路径
  allowRun: true, // 仅在调用方已启用运行的场景打开
  workspace: process.env.APICC_WORKSPACE!
}));
const { items } = await client.projects();
const match = items.filter(p => p.projectRef === process.env.PROJECT_REF);
if (match.length !== 1) throw new Error("请先从授权项目列表选择唯一项目");
const project = client.project(match[0].projectRef);
const cases = await project.list({ kind: "case", method: "GET", name: "健康检查" });
const found = cases.items.filter(c => c.targetRef === process.env.CASE_REF);
if (found.length !== 1 || !found[0].targetRef) throw new Error("请重新查找用例");
const ticket = await project.prepare({ targetRef: found[0].targetRef, location: {kind:"local"} });
if (process.env.APPROVED === "1" && process.env.INTENT_ID) {
  const handle = await project.start(ticket.ticketId, process.env.INTENT_ID);
  const ended = await project.wait(handle.runId);
  if (ended.state === "ended") console.log(await project.report(ended.runId, "summary"));
} else await project.discard(ticket.ticketId);
```

在线调用将 `workspace` 换成 `onlineProfile`，用 `project.agents()` 找授权节点并传 `{kind:"agent", agentId}`。已连接的 MCP 客户端用 `createPlatform(mcpTransport(client))`，连接由调用方关闭。每个客户端固定一个来源，每个项目对象绑定一次引用。向后翻页沿用相同的过滤参数并追加 `cursor: page.nextCursor`。切换项目、版本或过滤条件后重新查询。

`preview(revision, edits)` 返回提案和差异。复核后用 `apply(proposalId, confirmation)`，再用 `proposal(proposalId)` 对账。CLI 默认关闭写入和压测，分别通过 `allowWrite`、`allowStress` 开启，后续仍需要业务确认和权限。可通过 `project.operation(name, args)` 调用宿主开放的具名操作。不要将凭据或响应正文放入参数或日志。

超时或中断只表示调用结束。用相同提交意图 `reconcile(intentId)` 查询原运行。显式取消使用 `cancel(runId)` 并复查终态。查询、等待或重新导出都不会自动重跑。本机执行依赖原进程，已接纳的代理任务由服务端管理。

## 在独立项目安装

从已安装依赖的源码根目录运行 `node packages/cli/scripts/pack-platform.mjs <输出目录>`，把生成的 tgz 交给调用方。调用方在自己的 Node 工程运行 `npm install ./apicc-platform-sdk-0.1.0.tgz`。SDK 不会自动安装 CLI。cliTransport 需要另行安装配套 CLI，mcpTransport 只需调用方提供已经建立连接的 MCP 客户端。两者的项目和运行方法相同。

## 增加反例并验证

随包子路径 `@apicc/platform-sdk/negative-suite` 导出 `regression`。它在同一份变更提案中创建一个异常状态码用例和一个引用该用例的新套件。先调用 `client.projects()` 选择唯一项目，再通过 `project.list({kind:"api"})` 核对模块、请求方法、路径并选定一个 `assetRef`。各页都要沿用原查询。CLI 传输须显式启用 `allowWrite` 和 `allowRun`。

在授权的隔离项目中，可以用下面的函数验证一个按约定返回 404 的订单地址。调用方传入已选项目、接口引用、本次测试服务地址和两个复核函数。保存提交意图后再调函数。

```ts
import type { ProjectClient } from "@apicc/platform-sdk";
import { regression } from "@apicc/platform-sdk/negative-suite";

type Review = Pick<Parameters<typeof regression>[1], "approveChange" | "approveRun">;
export async function verifyMissingOrder(project: ProjectClient, apiRef: string,
    baseUrl: string, intentId: string, review: Review) {
  return regression(project, {
    apiRef, expectedStatus: 404, location: {kind:"local"}, intentId,
    request: {
      protocol: "http", method: "GET", baseUrl, path: "/orders/absent",
      pathParams: [], query: [], headers: [], cookies: [],
      auth: {kind:"none"}, body: {kind:"none"}
    },
    approveChange: review.approveChange, approveRun: review.approveRun
  });
}
```

- `approveChange` 收到提案号与字段变更，返回 false 保留未提交草稿。复核时保存该提案号。
- `approveRun` 收到执行预览，检查实际位置、环境和用例数。拒绝启动时返回已保存的套件号，不发请求。
- 完成后查 `report.items` 的通过与失败数。测试期望与 HTTP 状态一致也需要检查其他断言。查看失败明细用 `project.report(runId, "failures")`。
- 如果已有其他人保存，读取 `project.proposal(proposalId)` 的状态、原始版本、现版本和变更。冲突时重新核对差异。没有确认写入结果时先 `project.operation("changes-reconcile", {proposalId})`。没有确认执行结果时先 `project.reconcile(intentId)`。重复调用完整示例会创建新提案，不能用它重试不确定的写入。

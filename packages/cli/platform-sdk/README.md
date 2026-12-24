# @apicc/platform-sdk

Node.js 22.19 或以上。使用已安装的 apicc CLI 或已连接、已授权的 MCP 客户端。包中只有平台客户端、声明和许可证，运行时不依赖桌面程序。CLI 和控制服务需支持版本 1 的自动化操作。插件作者另装 `@apicc/plugin-sdk`。

```ts
import { createPlatform, cliTransport } from "@apicc/platform-sdk";

const client = createPlatform(cliTransport({
  cli: process.env.APICC_CLI_JS!, // 安装目录下的 dist/bin.js 绝对路径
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

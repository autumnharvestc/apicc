# @apitern/platform-sdk

Node.js 22.19 或以上。使用已安装的 ApiTern CLI 或已连接、已授权的 MCP 客户端。包含客户端、可执行示例、声明和许可证，运行时不依赖桌面程序。CLI 和控制服务需支持版本 1 的自动化操作。插件作者另装 `@apitern/plugin-sdk`。

示例中的接口为“健康检查”，请求为 `GET /health`，用例名可以是“正常响应”。先用 `client.projects()` 选定 `PROJECT_REF`，再在该项目的 `project.list({kind:"case"})` 各页核对模块、接口和用例，取所需 `targetRef` 作为 `CASE_REF`。用例查询的 `name` 匹配用例名，接口名在 `apiName`。下例用小页演示跨页查找，首次运行不设 `APPROVED`，只预览并释放票据。

```ts
import { createPlatform, cliTransport, PlatformError } from "@apitern/platform-sdk";

const client = createPlatform(cliTransport({
  cli: process.env.APITERN_CLI_JS!, // 安装目录下的 dist/bin.js 绝对路径
  allowRun: true, // 仅在调用方已启用运行的场景打开
  workspace: process.env.APITERN_WORKSPACE!
}));
async function select<T>(
  read: (cursor?: string) => Promise<{items:T[], nextCursor?:string, revision?:string}>,
  match: (row:T) => boolean
) {
  let cursor: string | undefined;
  do {
    const page = await read(cursor);
    const item = page.items.find(match);
    if (item) return {item, revision:page.revision};
    cursor = page.nextCursor;
  } while (cursor);
  throw new Error("请核对授权来源与所选引用");
}
const owner = await select(cursor => client.projects({cursor}), p => p.projectRef === process.env.PROJECT_REF);
const project = client.project(owner.item.projectRef);
const selected = await select(
  cursor => project.list({ kind:"case", method:"GET", path:"/health", limit:1, cursor }),
  c => c.apiName === "健康检查" && c.path === "/health" && Boolean(c.targetRef) && c.targetRef === process.env.CASE_REF
);
console.log(owner.item.name, selected.item.directory, selected.item.apiName, selected.item.name);
const ticket = await project.prepare({
  targetRef:selected.item.targetRef!, expectedRevision:selected.revision, location:{kind:"local"}
});
if (process.env.APPROVED === "1" && process.env.INTENT_ID) {
  const intent = process.env.INTENT_ID;
  const handle = await project.start(ticket.ticketId, intent).catch(error => {
    if (!(error instanceof PlatformError) || error.code !== "failed") throw error;
    return project.reconcile(intent);
  });
  const ended = await project.wait(handle.runId);
  if (ended.state === "ended") console.log(await project.report(ended.runId, "summary"));
  else console.log("请按原意图查询", intent, ended.state);
} else await project.discard(ticket.ticketId);
```

在线调用将 `workspace` 换成 `onlineProfile`，用 `project.agents()` 找授权节点并传 `{kind:"agent", agentId}`。已连接的 MCP 客户端用 `createPlatform(mcpTransport(client))`，连接由调用方关闭。每个客户端固定一个来源，每个项目对象绑定一次引用。向后翻页沿用相同的过滤参数并追加 `cursor: page.nextCursor`。切换项目、版本或过滤条件后重新查询。

`preview(revision, edits)` 返回提案和差异。复核后用 `apply(proposalId, confirmation)`，再用 `proposal(proposalId)` 对账。CLI 默认关闭写入和压测，分别通过 `allowWrite`、`allowStress` 开启，后续仍需要业务确认和权限。可通过 `project.operation(name, args)` 调用宿主开放的具名操作。不要将凭据或响应正文放入参数或日志。

超时或中断只表示调用结束。用相同提交意图 `reconcile(intentId)` 查询原运行。显式取消使用 `cancel(runId)` 并复查终态。查询、等待或重新导出都不会自动重跑。本机执行依赖原进程，已接纳的代理任务由服务端管理。

## 在独立项目安装

从已安装依赖的源码根目录运行 `node packages/cli/scripts/pack-platform.mjs <输出目录>`，把生成的 tgz 交给调用方。调用方在自己的 Node 工程运行 `npm install --offline ./apitern-platform-sdk-0.1.1-alpha.tgz`。SDK 不会自动安装 CLI。cliTransport 需要另行安装配套 CLI，mcpTransport 只需调用方提供已经建立连接的 MCP 客户端。两者的项目和运行方法相同。

## 版本、授权与恢复

| 边界 | 支持条件 | 不匹配时 |
| --- | --- | --- |
| 平台 SDK 0.1.1-alpha | Node.js 22.19.0 起，CLI JSON 或 MCP 结构化回执 schemaVersion 1 | 旧版缺少结构化回执会得到 `invalid_receipt` 或 `protocol_version`。升级配套 CLI 或 MCP 宿主，重新列出项目。 |
| 服务与执行 | 在线通过已连接宿主访问服务，先查询 `capabilities`，再按项目检查代理与运行时 | CLI、服务与代理应使用同一交付版本。旧版只读命令能列资产不代表能执行。切换匹配的运行时并重新预览。 |
| 插件 | 插件作者另装 `@apitern/plugin-sdk` 0.1.1-alpha，插件 API 主版本 1 | 不匹配时停用插件，回到上一份兼容制品并复查绑定。插件包不能代替平台包。 |

CLI 传输在创建时固定工作区绝对路径。默认只读，`allowRun` 同时控制准备、发起、取消和丢弃票据。只开 AI、写入或压测权限不会授予普通运行权限。远程 MCP 的能力以服务的项目授权和逐次审批为准。

`PlatformError.code` 优先采用工具回执的稳定错误码，MCP 版本 1 的错误回执若只有文字且无有效错误码，返回 `tool_error`。缺少结构化回执、版本缺失或不匹配时返回 `invalid_receipt`。原工具回执的安全字段保留在 `error.receipt?.data`。预览阶段收到 `collection-changed` 或 `revision_conflict` 应重新查询并核对版本。遇到 `report-budget` 可读回执里的首条失败，按 `section="failures"`、`limit=1` 和 `nextCursor` 继续读。超时或通信中断可能没有回执，只用原意图对账。

整单提交后，`collection-changed`、`mcp-ticket-expired` 和 `mcp-material-changed` 都可能发生在前面几项已经执行之后。保留原 `ticketId` 和 `intentId`，调用 `project.collection.status(ticketId)` 核对整单。若状态为 `unknown`，从 `error.receipt?.data` 查看已登记的分项及剩余数量，不要换意图重发。收到 `receipt_too_large` 时，先提高宿主的输出预算再查询同一清单。

工作流带输入时，先调用 `project.previewPlan("workflow", target)`，再把同一份输入和所需的草稿批准值交给 `prepare`。CLI 每个调用都是独立进程，要用 `startWithInputs(ticketId, intentId, inputs)` 重新提供原输入。MCP 由原宿主保有输入，使用 `start(ticketId, intentId)`。

批量执行先用 `project.collection.preview({scopeRef, recursive:true, expectedRevision, location, environmentId})`。范围可用当前项目引用或当前项目的模块、目录资产引用。检查 `invalidCount` 和 `invalid`，空清单或无效清单不能执行。仅对核准且有效的条目调用 `project.collection.prepareItem(plan, index)`。远程启动须按项审批。退出或中止后先查已提交项，不重放整批。

## 增加反例并验证

随包子路径 `@apitern/platform-sdk/negative-suite` 导出 `regression`。它在同一份变更提案中创建一个异常状态码用例和一个引用该用例的新套件。先调用 `client.projects()` 选择唯一项目，再通过 `project.list({kind:"api"})` 核对模块、请求方法、路径并选定一个 `assetRef`。各页都要沿用原查询。CLI 传输须显式启用 `allowWrite` 和 `allowRun`。

在授权的隔离项目中，可以用下面的函数验证一个按约定返回 404 的订单地址。调用方传入已选项目、接口引用、本次测试服务地址和两个复核函数。保存提交意图后再调函数。

```ts
import type { ProjectClient } from "@apitern/platform-sdk";
import { regression } from "@apitern/platform-sdk/negative-suite";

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

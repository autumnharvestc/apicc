# 交付物、代理和自动化 · 源码审查依据

[集中清单](README.md) · [逐项路径](coverage.md) · [后续实机结果](verification.md)

2026-12-27，`5ca09483`。下文保留第一步源码审查的局部结论和反例设计。优先级、关联项合并和后续实测以集中清单为准。代码编号对应清单中同字母前缀与数字，交付包路径为包内相对位置。

复核 `ef7eec1c` 至 `5ca09483` 的当前实现。对照 [用例矩阵](coverage.md) 和 `docs/archives/releases/0.1.1-alpha/requirements.md`，只追踪源码与公开交付说明。没有启动实例、执行测试、读取用户会话、校验真实归档或对外请求。下文“源码确认”表示可以从实现定位的行为，“影响推断”和复验步骤不代表实机已发生。ZQ 是本次独审的局部编号，未替换已有 RA 或协作问题。优先验证 ZQ07、ZQ01 和 ZQ08。

## 产品和部署问题

### ZQ07　高优先　OP-7　注册成功无法确认配置的节点与实际登记节点相同

**源码确认**　`apps/runner-agent/src/config.ts:5-15` 分开加载控制地址、节点编号和身份文件。`apps/runner-agent/src/bootstrap.ts:44-58`、`apps/runner-agent/src/bootstrap.ts:67-75` 给本地监督器传配置中的编号，注册请求发送会话和运行时信息，回包只核注册状态、会话和服务地址。`packages/execution/src/contract/runtime.ts:7-13` 的请求和响应均无节点编号。`server/src/main/java/com/autumnharvestc/server/execution/jobs/RunnerController.java:16-20`、`server/src/main/java/com/autumnharvestc/server/execution/jobs/RunnerControlService.java:34-52` 按服务已认证的节点登记。`apps/runner-agent/src/ledger.ts:54-66` 账本按本地编号校验，`apps/runner-agent/src/supervisor.ts:89-94`、`apps/runner-agent/src/supervisor.ts:123-138` 接收普通任务，`packages/execution/src/contract/task.ts:35-48` 的任务信封没有直接绑定部署节点编号。`apps/runner-agent/src/debugSessions.ts:10-16` 仅对带调试会话的任务另核编号。

**影响推断**　恢复或重装时，同一控制端的两个节点错配了身份文件和配置编号，可能出现服务登记在乙、磁盘账本仍属于甲的情况。节点选择与实际执行位置有偏差风险。服务端仍按已认证节点鉴权，没有证明额外权限或已有任务重复执行。

**建议及复验**　在协议中传递并校验登记节点 ID，在开始轮询、补传或接收任务前拒绝身份不一致。隔离同服的两台合成节点，分别对照正确挂载和部署材料错配，先验注册与节点状态、业务收件为零，再检查日志与恢复后的账本归属。不要记录身份文件内容。

### ZQ01　高优先　Z14、Z15、7.4　重复个人登录会遗留旧服务会话

**源码确认**　`packages/cli/src/mcp/profiles.ts:154-173`、`packages/cli/src/mcp/profiles.ts:187-206` 写入新一代个人配置后只删除旧代的系统凭据。旧连接由 `packages/cli/src/mcp/profiles.ts:226-238` 检测到配置变化后自行失效。`server/src/main/java/com/autumnharvestc/server/auth/AuthService.java:101-105`、`server/src/main/java/com/autumnharvestc/server/auth/AuthService.java:136-142` 每次登录新建独立会话，`server/src/main/java/com/autumnharvestc/server/store/TokenRepo.java:78-86`、`server/src/main/java/com/autumnharvestc/server/store/TokenRepo.java:195-208` 按独立设备跟踪。显式注销 `packages/cli/src/mcp/profiles.ts:297-311` 已经只能定位当前代。

**影响推断**　用户按相同名称重新登录，即使最终注销，旧会话仍可能在服务端显示活跃，直至过期或另行撤销。CI169 每场创建不同子目录，普通成功路径不会触发同名覆盖。另有自动发现配置在注销前仍需 `packages/cli/src/mcp/profiles.ts:276-294` 完成项目发现，发现失败可能导致未发出注销请求但本地已删除，现有代码会通知未确认。

**建议及复验**　仅对 CLI 自建的本机托管会话，替换前明确退出或保留可追踪的旧设备清理路径。外部令牌与委托配置单独处理。用自有合成账号同名登录两次后注销，再从独立设备页逐项核对两个设备的状态。给自动发现接口制造临时不可用，确认退出仍可送达或有准确恢复指引。

### ZQ08　中优先　OP-7　代理冷启动阶段的瞬时断网会终止进程

**源码确认**　`apps/runner-agent/src/bootstrap.ts:68-90` 进入控制循环前依次等待两次注册，第二次用于处理配置变化。首次异常会直接进入清理。`apps/runner-agent/src/main.ts:3-12` 捕获启动失败后返回失败码。`apps/runner-agent/src/transport/control.ts:14-23` 和 `apps/runner-agent/src/outbox.ts:6-14` 的重连、补传循环尚未建立。`deploy/runner-agent/compose.yml:23-37` 仅指定等待控制端健康，未设自动重启。该边界独立于旧项 RA-31 的登记顺序。

**影响推断及复验**　已登记代理带原账本重启时，若控制端刚通过健康探测后短暂不可用，代理可能一直离线直至运维重新拉起。比对启动前短断、完成注册后短断和永久配置错误，核进程状态、控制台原因、既有报告与真实收件次数。建议仅对可恢复的启动期错误退避重试并允许停止，永久错误给可定位且已脱敏的诊断。

### ZQ02　中优先　Z16、Z19　管理台显示的授权状态可能落后于实际权限

**源码确认**　`apps/admin-web/src/views/AutomationView.vue:204-248`、`apps/admin-web/src/views/AutomationView.vue:297-316` 按网页当前渲染时刻判断撤销、到期或有效，未见到期计时更新。`server/src/main/java/com/autumnharvestc/server/automation/AutomationController.java:101-112` 返回签发时存储的动作和工具。`server/src/main/java/com/autumnharvestc/server/automation/AutomationAccess.java:142-156` 再按成员、委托方、关联分组等计算生效权限，`packages/cli/src/mcp/remote.ts:142-151` 据此限制实际工具。页面已说明成员和委托方会限制权限，未单列生效结果。

**影响推断及复验**　打开页面停留至过期，或成员被降级后仅刷新授权列表，仍可能看到“有效”和原许可工具。没有证据表明实际连接可绕过限制。建议区分签发时范围和当前生效范围，使到期时间自动刷新。短期授权到期及角色变化前后，分别对照静置、刷新、重新列工具和访问审计。

### ZQ09　中优先　OP-1、OP-2　代理配套 Compose 强制保留管理员初始密码

**源码确认**　`docs/deploy.md:34-41` 建议首次激活后移除部署凭据，`docs/deploy.md:128` 也提到移除初始口令。`deploy/runner-agent/compose.yml:12-16` 每次渲染都要求填写管理员密码，没有传激活码的对应项。`server/src/main/java/com/autumnharvestc/server/auth/AdminBootstrap.java:56-65` 在已有启用管理员时直接进入已有账号路径，重建无需初始口令。默认 Compose 和代理配套 Compose 的首次使用条件不相同。

**影响推断及复验**　在配套示例中完成首次引导后移除初始口令，常规 Compose 配置解析和重建都可能因必填插值被阻断。保留口令会形成长期部署依赖。建议将一次性引导参数与正常启动分离，明确恢复流程。分别用空卷、激活后同卷、还原卷验证删除初始口令后仍可重建，原账号和项目不变。该问题与登记顺序独立。

### ZQ10　中优先　PK-3、Z3　SDK 指南按用例名筛选，实际示范条件是接口名

**源码确认**　`packages/cli/platform-sdk/README.md:26-34` 和 `验收包/sdk/README.md:26-34` 都在查询用例时固定名称为“健康检查”，再按目标引用选择。`packages/cli/src/automation/catalog.ts:42-47`、`packages/cli/src/automation/catalog.ts:68-75` 对用例的 name 匹配已保存用例名，接口名另存为 apiName。`验收包/cli-portable/run-sample.mjs:34-36` 使用方法、路径及 apiName 找目标。

**边界与复验**　接口名为“健康检查”、用例名为“正常响应”时，即使提供了正确目标引用，公开 SDK 示例也会在准备前查无匹配。未读取夹具业务定义，不断言当前模板恰好满足该反例。建议用方法、路径缩小范围，再对照接口名和已选引用。对照用例同名、不同名和两个模块的同一路径，核对完整分页与零误发。

### ZQ11　中优先　PK-6、PK-7　独立交付分包未见根许可文本的统一纳入步骤

**源码确认**　根 `LICENSE:1-13` 有项目版权和许可文本。平台 SDK 的 `packages/cli/scripts/pack-platform.mjs:14-16` 显式复制，插件 SDK 的 `packages/plugin-sdk/package.json:2-11` 显式包含。普通 CLI 的 `packages/cli/package.json:2-10`、Core 的 `packages/core/package.json:2-5` 和执行包的 `packages/execution/package.json:2-5` 仅声明 dist。桌面 `apps/desktop/electron-builder.yml:12-39` 列明程序、预加载依赖和阅读器。控制端 `Dockerfile:38-50`、代理 `Dockerfile.agent:24-32` 未显式复制项目根 LICENSE。

**未证与复验**　以上是打包输入差异，不足以断定最终包必然缺件，未作法律结论。正式封装可能另有补充步骤。建议逐份检查实际可下载分包、镜像和外层交付目录，区分项目自身与依赖许可。核对每个独立入口可离线查到对应许可说明，不能只查看源码根目录。

### ZQ12　说明缺口　OP-6、EXT-3　回环 HTTP 登录和在线功能有不同前提

**源码确认**　`docs/deploy.md:43-47` 允许本机 HTTP 回环验证登录及进入工作区。`apps/desktop/src/shared/online/contract.ts:151-158` 接受 HTTP 和 HTTPS。`apps/desktop/src/main/online/session.ts:194-209` 与 `packages/execution/src/client/memberHttp.ts:38-44` 对执行上下文严格要求 HTTPS。压测、修订和协作分别见 `apps/desktop/src/main/online/execution.ts:68-74`、`apps/desktop/src/main/online/revisions.ts:8-13`、`apps/desktop/src/main/online/collaboration.ts:107-117`。`packages/cli/src/mcp/profiles.ts:62-65` 也拒绝在 HTTP 上登录 MCP。`apps/desktop/src/renderer/src/i18n/zh-CN.json:2876` 有协作端提示。

**复验建议**　受信 HTTPS 和默认回环 HTTP 分别验证登录、打开定义、版本读取、准备执行、协作与 MCP 建档，记录每项准确提示和拒绝后的零增量。明确快速开始的 HTTP 适用范围和切换受信入口的方法。保留证书及协议校验。与 RA-30 的集群浏览器路径不同。

## 合成验收夹具的证据边界

以下只针对 CI169 的启动器和自检脚本，用户发行包需单独取证。夹具定位见 `验收包/README.md:1-15`。

### ZQ03　中优先　Z8、Z12　自选目录可能改查首个项目，空列表也可报对照成功

**源码确认**　`验收包/cli-portable/read-mcp.mjs:53-61` 只取前 10 个项目，本地按名称找不到时取首项。显式提供本地目录时不要求有任何资产。`验收包/cli-portable/read-mcp.mjs:64-84` 仅在资产非空时检查详情、版本和关系，即使为空也可打印对照通过。项目有资产时也只核对首项，无法单独证明修改过的定义已保存。

**复验建议**　把合成验收项目改名、移到第 11 个或保留一个空项目。记录所选完整引用、旧版本和改动资产引用，依次比对只改未保存和保存后。找不到明确项目时要求选择，空页和跳过项应显示“未核对”，避免沿用首项成功文案。

### ZQ04　中优先　Z5、Z7、Z9、Z14、Z19　部分否定断言可能误计通过

**源码确认**　`验收包/cli-portable/run-sample.mjs:37-41` 对跨项目拒绝只排除 timeout 和 invalid_receipt 两类错误。`packages/cli/src/platform/index.ts:218-224` 还可返回 tool_error 等无关错误。`验收包/cli-portable/read-mcp.mjs:47-51` 只比较八个禁用名称，未遍历确认全部工具属性与可执行权限。`验收包/cli-portable/remote-check.mjs:33-55` 仅要求含 list-assets 且集合不超出许可，缺少 capabilities 仍能通过。撤销前已关闭连接。

**复验建议**　用隔离假返回逐项注入非权限错误、额外写工具、遗漏能力工具，核对自检应失败。正常实机分别验证原项目回读、只读调用、精确工具集合、已连接期间撤销和撤销后的新连接。现有脚本没有证明出现了真实越权。

### ZQ05　中优先　Z20、OP-8　回收失败与干净退出显示相同

**源码确认**　`验收包/online-kit.mjs:123-145` 逐项清理，对停止、移除容器、卷、网络和关闭远程入口的异常主要记录日志。`验收包/online-kit.mjs:152-155` 在 docker run 成功后才把名字纳入回收列表。`验收包/online-kit.mjs:465-471` 控制台输入中断时继续运行，`验收包/online-kit.mjs:489-500` 正常停止流程末尾统一打印“已停止”。

**影响推断及复验**　部分资源移除失败时用户可能误以为所有服务已经结束。区分正常 Q、输入断开和合成清理失败，复核本场服务地址不可用，原会话目录重试失败，对应容器、网络、卷为零。建议汇总失败项目、打印本场前缀、保留失败退出码，不自动操作其他场次。

### ZQ06　中优先　1.2、PK-6　验收器没有核对多余文件或已加载镜像身份

**源码确认**　`验收包/verify-files.cmd:4-8` 调用 `验收包/verify-files.mjs:5-23`，逐行读取清单、限制路径、计算列出文件的摘要并统计错误。未枚举现场目录与清单求差，也未要求关键文件集合完整或清单路径唯一。`验收包/load-images.cmd:3-13` 只检查导入退出码，`验收包/online-kit.mjs:19-21`、`验收包/online-kit.mjs:101-108` 按标签查镜像是否存在，未比较本场预期镜像 ID。

**复验建议**　将干净交付目录与首次运行后产生的允许目录分开盘点。隔离副本分别多放一份无害文件、漏一行、重复一行，验证能识别差异。镜像导入后比对预期 ID、平台和构建来源。既有 `docs/archives/releases/0.1.1-alpha/evidence.md:12` 已记载一次额外人工比对，脚本本身不能重复提供全部证明。

## 交付与安装路径逐项补查

| 编号 | 可定位的交付或运行链路 | 待核对边界 |
| --- | --- | --- |
| PK-1 | `apps/desktop/package.json:2-10`、`packages/cli/package.json:2-10`、`packages/cli/platform-sdk/package.json:2-10` 和 `server/pom.xml:16` 提供各自版本。 | 目标制品未在本次独审中获取。沿用 RA-18，另核镜像、便携 Node 和插件宿主版本。 |
| PK-2 | `packages/cli/scripts/pack-platform.mjs:9-22` 隔离编译并离线打包，`packages/cli/tests/platform-artifact.test.ts:12-17` 也匹配归档名。 | 保留 RA-11，预发布名须连同归档验证条件一起核。 |
| PK-3 | `packages/cli/platform-sdk/package.json:5-10` 定义两个出口和声明文件。`packages/cli/src/platform/index.ts:1-6`、`packages/cli/src/platform/index.ts:239-245` 使用内建库和外部 CLI 绝对路径，`packages/cli/src/platform/negative-suite.ts:27-68` 分开变更及执行审批。 | 空项目同时验证两出口的类型和运行。测试 `packages/cli/tests/platform-artifact.test.ts:18-23` 确认可导入，不足以验证完整反例流程。复核拒绝变更、拒绝执行和批准后的四项证据。 |
| PK-4 | `packages/cli/src/bin.ts:1-12` 以独立入口返回命令状态，`packages/cli/package.json:5-25` 依赖三个工作区包。`packages/execution/package.json:19-29` 构建生成身份和宿主资源，`packages/execution/src/buildIdentity.ts:23-27` 在运行时读取。 | 清洁消费者核依赖版本展开、原生模块、动态资源和登录注销。便携包装器禁用插件并注入独立目录，不能代替普通 CLI 安装。 |
| PK-5 | `apps/desktop/package.json:18-23` 准备依赖及目录版，`apps/desktop/electron-builder.yml:29-51` 解包原生资源和阅读器，`apps/desktop/src/main/main.ts:183-197` 仅显式注入时切验收根。 | 中文空格路径、普通新配置、关进程重开、版本升级和回退各核一次，保留旧工作区与配置副本。既有启动和协议问题分别跟 RA-29、RA-26。 |
| PK-6 | `验收包/README.md:96-114` 声明自检、构建记录与便携工具，`验收包/verify-files.mjs:6-23` 计算所列文件摘要。 | 见 ZQ06。最终分发包未验，不把清单自检计作目录零残留。 |
| PK-7 | `README.md:35-48`、`README.md:65-68`、`README.md:113` 说明源码启动、目录打包及项目许可。 | 分包归档、签名状态、安装前提、保留数据、卸载和旧版恢复分别取证。见 ZQ11 及 RA-18。 |
| OP-1 | `deploy/docker-compose.yml:7-22` 挂载配置与卷，`server/src/main/java/com/autumnharvestc/server/auth/AdminBootstrap.java:53-96` 引导管理员，`server/src/main/java/com/autumnharvestc/server/store/UserRepo.java:174-183` 给待激活账号设 30 分钟期限，`server/src/main/java/com/autumnharvestc/server/auth/AuthController.java:109-115` 接受激活。 | 在空库比较无凭据、超时更换激活码、激活后登录及关闭注册。代理配套示例另见 ZQ09。 |
| OP-2 | `server/src/main/java/com/autumnharvestc/server/auth/AuthService.java:170-183` 激活后完成改密，`server/src/main/java/com/autumnharvestc/server/store/UserRepo.java:159-161` 清空待激活标记，`server/src/main/java/com/autumnharvestc/server/auth/AdminBootstrap.java:62-65` 不重建已有管理员。 | 原卷移除引导凭据后重建，核用户、权限、项目和历史。若没有已启用管理员会走重新引导分支。 |
| OP-3 | `deploy/docker-compose.yml:13-20` 绑定容器和逻辑卷，`Dockerfile:47-56` 强制容器 H2 位于 /data。 | 沿用 RA-09，应以实际挂载信息对照卷和非空数据。 |
| OP-4 | `server/src/main/resources/application.yml:11-14` 每次运行初始化，`server/src/main/resources/schema.sql:40-48` 和 `server/src/main/resources/schema.sql:524-527` 涉及增列和列类型调整。 | 同版空卷还原、旧库副本前向升级、按旧版程序和旧快照回退三种分别核验。保留原程序、控制库、独立主密钥、证书和代理账本的对应关系。 |
| OP-5 | `deploy/k8s/deployment.yaml:10-12`、`deploy/k8s/deployment.yaml:28-50`、`deploy/k8s/deployment.yaml:59-62` 为单副本、重建策略、镜像本地标签和持久卷。`deploy/k8s/README.md:21-23` 用导入镜像后重启升级。 | 沿用 RA-30，另核实际运行镜像 ID、受信入口、替换后旧数据与回退。不以 Pod 就绪推断业务恢复。 |
| OP-6 | `apps/desktop/src/main/online/session.ts:376-403` 区分密码和企业身份，`apps/desktop/src/main/online/client.ts:288-293` 使用登录接口。 | 对照默认 HTTP、受信 HTTPS 和证书错误，见 ZQ12。 |
| OP-7 | `Dockerfile.agent:24-34` 用普通用户运行，`apps/runner-agent/src/ledger.ts:54-80`、`apps/runner-agent/src/ledger.ts:190-198` 绑定账本和原执行意图，`apps/runner-agent/src/supervisor.ts:67-94` 恢复去重，`apps/runner-agent/src/outbox.ts:6-14` 循环补传。 | 见 ZQ07、ZQ08。登记后断线、启动前断线、提交临界点和报告待回执分开验，核原执行标识、代理实际位置、零回退和无重复收件。 |
| OP-8 | `验收包/online-kit.mjs:123-145`、`验收包/online-kit.mjs:452-500` 仅清理本场记录的对象，保留会话目录。 | 见 ZQ05。核实停止和释放，收尾范围限定自有对象，禁止把用户数据或其他场次当残留清理。 |
| EXT-1 | Z1–Z6。`packages/cli/src/automation/scope.ts:16-54` 由来源、项目和版本共同约束引用。 | 主项目、对照、原项目重读，依赖受损工作流和查询零任务。 |
| EXT-2 | Z7–Z8。`packages/cli/src/mcp/sourceTools.ts:91-114`、`packages/cli/src/platform/index.ts:209-230` 适配结构化回执。 | 同项目相同页及翻页投影、关闭句柄和接入范围，见 ZQ03、ZQ04。 |
| EXT-3 | Z14–Z15。`packages/cli/src/mcp/onlineSource.ts:113-127`、`packages/cli/src/mcp/profiles.ts:297-311` 查询和退出。 | 操作系统安全存储、设备失效和同名覆盖，见 ZQ01。 |
| EXT-4 | Z9–Z11。`packages/cli/src/platform/index.ts:124-160` 绑定准备、启动、回查和等待。 | 以四项实际证据核对撤回、确定执行、响应中断及原意图回查。 |
| EXT-5 | Z13–Z20。`packages/cli/src/mcp/remote.ts:258-275` 严格区分入口及连接身份。 | 精确授权清单、撤销后的新旧连接与断网，见 ZQ02、ZQ04。 |
| EXT-6 | `docs/cli-automation.md:13-91` 在空目录建立清单，`packages/cli/src/automation/transferImport.ts:104-135` 校验提案、持久化并重读，`packages/cli/src/automation/cli.ts:206-236` 检查确认并用独占新建方式输出。 | 用常规分发包照抄手册，核接口、文档摘要及拒绝覆盖。`docs/archives/releases/0.1.1-alpha/evidence.md:128` 已有便携结果，本次未重跑。 |
| EXT-7 | `examples/plugin-sdk-v1/README.md:24-40` 从用户清单登记，`packages/cli/src/main.ts:700-714` 和 `packages/core/src/plugins/runtime.ts:53-72` 控制宿主载入。 | 用户级隔离环境验证加载、禁用和重新打开。`验收包/cli-portable/cli-launch.mjs:6-8` 已禁插件，不适合证明正常加载。预发布兼容性沿用 RA-12。 |

## 独审结论

可明确追踪项目范围绑定、执行票据、回查与授权撤销。现有样例偏向正常路径，`packages/cli/tests/mcp-profiles.test.ts:65-70` 覆盖旧绑定失效，`packages/cli/tests/mcp-profiles.test.ts:92-100` 覆盖显式注销，缺少上述两步合并后的旧设备状态证据。`apps/runner-agent/tests/bootstrap-tls.test.ts:10-27` 覆盖独立 CA 与注册，仍需错配节点和冷启动断网反例。以上仅阅读测试文本，没有执行。没有目标发行物和独立复验记录，不能将源码核对或 CI169 合成包结果记作 0.1.1-alpha 发布验收。

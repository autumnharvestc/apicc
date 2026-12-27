# 协作、同步、版本和管理 · 源码审查依据

[集中清单](README.md) · [逐项路径](coverage.md) · [后续实机结果](verification.md)

2026-12-27，`5ca09483`。下文保留第一步源码审查的局部结论和反例设计。优先级、关联项合并和后续实测以集中清单为准。代码编号对应清单中同字母前缀与数字，交付包路径为包内相对位置。

2026-12-27。对照 ef7eec1c 至 5ca09483 的改动及调用链，按功能分段阅读当前源码。编号对应同目录 coverage.md 和 docs/archives/releases/0.1.1-alpha/cases.md，企业身份另核 requirements.md 第 75 行。以下编号供主审去重，不替代正式问题号。个别逻辑在区间起点已存在，未将所有发现归因为本轮新增。未运行测试或启动实例，未联网、读取私有资料或连接真实身份提供方。以下源码结论只描述显式处理逻辑，用户可见结果与后果须另行取证。

## 优点和放行判断

- `apps/desktop/src/main/online/collaborativeSave.ts:112-156` 把明确版本冲突和写入未知分开。只在明确版本冲突时重新取基线，回执不明优先查证。`apps/desktop/src/main/online/pendingSharing.ts:9-39` 为分享写入仅保存有限操作元数据，用独占创建避免相同目标重放。
- `server/src/main/java/com/autumnharvestc/server/sync/SyncApplicationService.java:50-80` 在准备及最终提交核对同一份候选、来源、授权、策略和版本，将调度检查与资产写入分离。`apps/admin-web/src/views/CollaborationView.vue:284-304` 按筛选只导出有限的审计元数据。
- **结论为修复并复验后再评估。** 本专项未新增已证实的严重越权、数据丢失或失控发包结论。优先核验CO05 的绑定范围、04 的计划停用、01 的草稿恢复和 13 的身份解绑。既有 RA-01 至 RA-36 不在本表重复立项。

## 需优先复核

### CO05　F2、4.8　本次运行的附件可能进入长期计划

**源码确认。** `apps/desktop/src/renderer/src/i18n/zh-CN.json:31` 说明仅下一次成功提交的运行使用。`apps/desktop/src/renderer/src/stores/onlineExecution.ts:690-708` 把个人覆盖与默认值合并在同一选择中，`apps/desktop/src/renderer/src/stores/onlineExecution.ts:837-858` 只在普通运行收到成功回执后重置。`apps/desktop/src/renderer/src/components/online/OnlineRunRecordsHost.vue:33-34` 和 `apps/desktop/src/renderer/src/components/online/OnlineRunRecordsHost.vue:342` 传同一个执行状态给计划。`apps/desktop/src/renderer/src/components/online/OnlineSchedulesPanel.vue:246-265` 准备新计划、刷新快照时直接传这份路径表，未分辨临时覆盖。`apps/desktop/src/main/online/scheduling.ts:118-125` 仅保留所选目标实际依赖并验证版本，`apps/desktop/src/renderer/src/stores/onlineSchedules.ts:247-261` 新建后直接保存准备结果。`server/src/main/java/com/autumnharvestc/server/execution/scheduling/ScheduleService.java:19-32` 校验并持久化计划，`server/src/main/java/com/autumnharvestc/server/execution/scheduling/ScheduleOccurrenceService.java:96` 后续采用该计划的材料。

新建计划的 `apps/desktop/src/renderer/src/components/online/OnlineSchedulesPanel.vue:346` 材料表单只列凭据策略，`server/src/main/java/com/autumnharvestc/server/execution/scheduling/ScheduleMaterialService.java:31-40` 固定计划引用与路径。

**影响推断。** 对匹配实际依赖的路径，临时覆盖可能成为后续多次定时运行的固定选择，同时保留在下一次手动运行中。这里只涉及已经上传且获准使用的材料。新建时计划默认暂停，未证明已有自动调用、项目默认被改写或其他成员获得权限。

**建议与复核。** 计划应默认从项目默认值或原计划快照独立取材。若要带入临时附件，提交前单独核对路径、引用、版本和长期影响。合成套件真实使用路径 P，项目默认 A、本次运行 B，在同一项目中直接新建暂停计划，读取保存后的绑定和本次选择。取消、换项目、存为默认和刷新既有计划各自核对。先查暂停态即可判断有无持久化。既有 `apps/desktop/tests/renderer/stores/onlineExecution.test.ts:38-56` 检查普通提交后回默认，`apps/desktop/tests/renderer/components/OnlineSchedulesPanel.test.ts:482` 测暂停保存，二者未证明同一临时绑定跨入口的结果。

### CO04　Y7、6.4　停用定时检查会携带未保存的规则

**源码确认。** `apps/desktop/src/renderer/src/components/sync/SyncPanel.vue:119-143` 为自定义规则保存编辑副本，`apps/desktop/src/renderer/src/components/sync/SyncPanel.vue:390-400` 将当前编辑规则提交给启用和停用两个动作。`server/src/main/java/com/autumnharvestc/server/sync/SyncScheduleService.java:56-74` 在停用前仍校验新规则，并把该规则写回来源。`apps/desktop/src/renderer/src/stores/synchronization.ts:468-475` 写入出错后读取服务状态，若代数未增加则可能统一报结果不确定。

**影响推断。** 当前仍在运行的计划，用户只改了一半的规则可能阻止停用。另一合法草稿则会在停用时改写已保存设置。停用不等于应用新规则，错误提示应直接说明计划当前是否仍启用。

**建议与复核。** 停用时按已保存的授权代数和规则处理，保留独立编辑草稿。拒绝与回执未知分开提示。用每分钟运行的合成来源分别留空自定义表达式、换成另一有效表达式再停用，核对授权代数、实际规则、跨分钟检查计数和项目版本。最后恢复合法表达式并停用。`apps/desktop/tests/renderer/components/sync/SyncPanel.test.ts:371` 检查授权展示，`server/src/test/java/com/autumnharvestc/server/sync/SyncScheduleLifecycleTest.java:56` 检查停用代数，需覆盖半编辑状态。

### CO01　L3、L4　无关项目的状态变化会阻止原项目恢复

**源码确认。** `apps/desktop/src/main/online/session.ts:128-142` 到期清树，`apps/desktop/src/main/online/session.ts:284-301` 重新读取整个工作区可见的项目。`apps/desktop/src/renderer/src/stores/online.ts:654-665` 对原账号在该服务器的每个驻留工作区、每个旧项目逐项匹配项目 ID、组和角色。任何一项不符就拒绝，`apps/desktop/src/renderer/src/stores/online.ts:678-685` 才解除整站锁。`apps/desktop/src/renderer/src/i18n/zh-CN.json:2220` 提示联系管理员或退出。原项目本身失权时隔离符合预期。

**影响推断。** A 的权限、位置都未改变，B 仅曾在同一棵树可见，B 移组或角色调整也可能使 A 无法重登处理草稿。退出会清空驻留编辑。未证明会自动删除草稿，此处也不涉及旧版快照读取。

**建议与复核。** 逐项目隔离失败的上下文，让已复核的 A 保留恢复入口。双项目原账号只编辑 A，过期时另一管理员只改变 B，重登后核 A 的可见性、草稿、定义及零业务收件，再单独确认真正失权的 B 不可用。

### CO02　V2　版本比较看不到说明的具体变化

**源码确认。** `packages/execution/src/client/revisionChanges.ts:63-78` 虽将 metadata.description 识别为描述变化，却给两侧都返回同一占位。`apps/desktop/src/renderer/src/components/ProjectRevisions.vue:333-338` 只在两侧文本不相等时显示前后内容。只改说明的相邻版本能列出字段和变化类别，无法在比较区辨认 A 和 B。

**建议与复核。** 在已授权的说明字段安全展示有界差异，保留敏感字段遮罩和省略提示。依次仅保存 V-169-A 与 V-169-B，两端分别比较，检查无需进入写操作即可区分两段说明。已有 `apps/desktop/tests/main/revisionChanges.test.ts:13-21` 关注稳定 ID 和版本路径，第 131 至 136 行检查草稿修改，均不能证明比较内容可读。

### CO03　V4、V5　恢复候选仅存在于版本弹窗

**源码确认。** `apps/desktop/src/renderer/src/components/ProjectRevisions.vue:92-95` 清空候选，`apps/desktop/src/renderer/src/components/ProjectRevisions.vue:157-182` 在面板内生成临时项目，`apps/desktop/src/renderer/src/components/ProjectRevisions.vue:277-289` 提供取消和保存为新修订。`apps/desktop/src/renderer/src/components/ProjectRevisions.vue:194-202` 点保存后直接调用 restore，随后通知工作台刷新。`apps/desktop/src/main/session.ts:2450-2470` 和 `apps/desktop/src/main/online/revisions.ts:39-49` 走正式恢复写入。未找到把该候选交回接口编辑器而仍保持未保存的操作。

**影响与建议。** 弹窗内可核对和取消，尚不能满足原案“切回接口核对 A 草稿、正式仍为 B”。增加明确的恢复到编辑器操作并保留基线，或者单独确认产品只支持弹窗草稿后修订说明。禁止把确认保存当作验收草稿。两端对照取消、返回接口页、主动保存三次的版本与其他对象是否变化。

### CO07　H9、G6、5.4　下载选项可能与实际生效权限不符

**源码确认。** `server/src/main/java/com/autumnharvestc/server/collaboration/grants/GrantService.java:103-122` 仅关闭下载不会使整条阅读授权失效，`server/src/main/java/com/autumnharvestc/server/collaboration/grants/GrantService.java:54-79` 读取时按原授权和当前策略共同限制下载。`server/src/main/java/com/autumnharvestc/server/collaboration/grants/GrantService.java:183-204` 分别返回授权及有效限制，`server/src/main/java/com/autumnharvestc/server/collaboration/grants/GrantService.java:340-349` 行内字段仍是原始授权值。`apps/admin-web/src/api/operations.ts:120-130` 只取原始值，`apps/admin-web/src/views/OperationsView.vue:237-241` 直接显示允许或禁止。`apps/desktop/src/renderer/src/components/online/CollaborationPanel.vue:338-353` 与 `apps/desktop/src/renderer/src/components/online/CollaborationPanel.vue:389-394` 分别显示策略和授权值，加载副本时 `apps/desktop/src/renderer/src/stores/collaboration.ts:380-414` 未必重新读取已选授权。

**影响推断。** 运维人员可看到“允许下载”，同一时刻分享页实际仅允许阅读。没有发现下载入口绕过策略的证据。若只刷新副本，同一授权的限制还可能停留在旧版。

**建议与复核。** 分开标注授权原值、生效值和限制来源。刷新已选副本时提示重新加载策略或联动读取，注意明确一次性访问信息的保留边界。先创建可下载授权，再仅收紧下载，核对阅读、下载、管理总览和桌面重新打开的结果，再恢复与撤销。既有 `apps/admin-web/tests/views/OperationsView.test.ts:84-105` 检查跨页数量，未证明授权值和策略相反时的展示。

### CO09　G5　运维总览无法区分无权和读取失败

**源码确认。** `apps/admin-web/src/api/operations.ts:45-57` 将 401、403 抛给外层，`apps/admin-web/src/views/OperationsView.vue:60-76` 捕获后只留下板块名，将所有失败归为同一条检查范围、权限或网络的提示。空数据及无匹配计划另有文案。`apps/admin-web/src/api/operations.ts:63-103` 读取计划和异常历史，未覆盖未归属计划的一般在线执行列表。

**建议与复核。** 至少为已确认拒绝、加载失败、没有记录、筛选无匹配分别提供可操作状态。用有记录的定时任务检查输入不存在名称再清空，分别核权限拒绝和网络失败。若以普通执行完成原步骤，须明确对应的管理入口。

### CO13　TEAM-14　未找到独立解除企业身份绑定的入口

**源码确认。** `apps/admin-web/src/views/SecurityView.vue:92-113` 提供绑定及提供方注销。`server/src/main/java/com/autumnharvestc/server/auth/IdentityController.java:58-77` 开始登录或绑定，`server/src/main/java/com/autumnharvestc/server/auth/IdentityController.java:146-164` 提供注销、目录同步与映射查询。`server/src/main/java/com/autumnharvestc/server/auth/EnterpriseAccounts.java:57-87` 以已绑定主体或显式绑定建关联，`server/src/main/java/com/autumnharvestc/server/auth/EnterpriseAccounts.java:93-120` 在离职和重入时更新关联状态、成员和设备。检查服务主代码里 external_identity 的使用，未找到解除现有绑定的写操作，也未在被审管理端找到对应操作。

**回调与退出。** `server/src/main/java/com/autumnharvestc/server/auth/IdentityController.java:103-143` 区分浏览器建会话与桌面票据交换，`server/src/main/java/com/autumnharvestc/server/auth/WebSessions.java:57-63` 建立新网页会话时撤销旧设备。`apps/desktop/src/main/online/session.ts:361-373` 与 `apps/desktop/src/main/online/enterprise.ts:110-120` 收到提供方注销响应后先清本地态，再尝试唤起注销页。提供方未实际退出的情况仍应区分。

**边界与建议。** 若要求解除账号与提供方的长期关联，当前证据缺少可操作路径。目录停用、注销设备、撤回工作区权限各有独立效果。先明确解绑的业务定义，若需独立解绑，需具备再次验证、可用替代登录、明确影响、旧设备失效和审计。实际提供方回调、注销、解绑及再次登录均未实测。

## 其他差异与待核实风险

### CO06　H8、5.7　成员上传后的原记录定位范围未明确

`apps/desktop/src/main/online/collaboration.ts:230-260` 在本机按项目和报告取内容，上传的是受限投影。`server/src/main/java/com/autumnharvestc/server/collaboration/artifacts/RemainingArtifacts.java:61-62` 保留成员上传 ID，`server/src/main/java/com/autumnharvestc/server/collaboration/artifacts/RemainingArtifacts.java:82-89` 来源查询只给文档范围或服务端报告快照。`apps/desktop/src/renderer/src/components/online/CollaborationPanel.vue:321-325` 和 `apps/desktop/src/renderer/src/components/online/SharedHistoryPanel.vue:126-131` 都未给成员上传展示直接回原定义的入口。源码确认的是该入口限制，尚未排除通过工作台导航返回原记录。建议分开验证关闭面板返回、从固定副本回查成员上传、原机器重新定位本地运行。跨设备不应公开本地文件路径。

### CO08　H10、5.4　分享页使用完整链接，未见手输访问信息入口

`apps/desktop/src/main/online/collaboration.ts:127-140` 与 `apps/admin-web/src/views/CollaborationView.vue:120-128` 复制含访问信息的完整链接。`apps/share-viewer/src/fragment.ts:2-9` 从片段取值，`apps/share-viewer/src/client.ts:3-7` 缺值即拒绝，`apps/share-viewer/src/App.vue:134-173` 可输入搜索词，失败提示重新取得有效链接。原案“在页面输入访问密钥”与可见入口不符。建议明确完整链接方式，必要时补独立手输入口。实机分别核裸链接、完整链接、过期或撤销和下载。不得在记录中保存完整外链。

### CO10　TEAM-14　同一浏览器同时发起两次企业登录

`server/src/main/java/com/autumnharvestc/server/auth/IdentityController.java:87-112` 为每次授权分别存待办，但回调关联使用同名、同路径 Cookie。若第二次登录先覆盖该值，第一个回调可能按校验失败返回。`apps/desktop/src/main/online/enterprise.ts:17-60` 仅接收本机回调，`apps/desktop/src/main/online/enterprise.ts:65-77` 总超时 180 秒。`server/src/main/java/com/autumnharvestc/server/auth/IdentityController.java:129-132` 校验未通过且未持有可用桌面定位时回登录页。推断较早桌面请求可能等到取消或超时。并发窗口尚未实测，未见错误登录到另一主体的证据。建议兼顾并行登录的独立绑定与及时失败反馈，保留错误关联拒绝。`server/src/test/java/com/autumnharvestc/server/auth/EnterpriseIdentityTest.java:125-140` 按每个流程分别携带 Cookie，不等于同一浏览器实际并发。

### CO11　G9　验证器取消的服务结果未确认

`apps/admin-web/src/components/FactorPanel.vue:30-38` 立即清界面材料，将服务取消作为异步请求并忽略错误。`server/src/main/java/com/autumnharvestc/server/auth/LocalFactors.java:112-137` 待绑定项按用户保存，清除只匹配用户和会话，最长五分钟有效。源码确认界面能立即清除，未证实取消失败时远端状态，也未证实同一会话快速重开导致迟到取消影响新设置。建议每一轮绑定关联独立操作身份并在后台跟踪取消结果，保留立即隐藏材料。以隔离只读账号核“开始、取消、马上再开始”的提示与第二次确认。

### CO12　V7　本地恢复后历史记录失败仍可能显示成功

`apps/desktop/src/main/session.ts:2466-2470` 本地先单独保护旧版，提交定义后只返回项目。`packages/core/src/storage/writeJournal.ts:707-732` 先提交定义，再尽力追加历史，失败会被吸收。`packages/core/src/storage/projectRevisions.ts:92-104` 重新观察未带来源时可归为外部变化，容量不足也会拒绝。`apps/desktop/src/renderer/src/components/ProjectRevisions.vue:194-201` 重读列表后直接提示已写入新修订。推断历史存储不可用时可能出现定义已恢复、恢复来源未记录或与容量警告并存。建议将定义提交、旧版保护、新修订落库分别报告。仅在故障注入条件下核恢复记录和来源，不因历史失败再次提交定义。

### CO14　H1、H7　确认在途时的取消预览可能掩盖提交结果

`apps/desktop/src/renderer/src/components/online/PublicationPreview.vue:103-107` 确认提交期间会禁用发布，取消预览仍可点。`apps/desktop/src/renderer/src/stores/collaboration.ts:113-142` 只向原代数返回结果，`apps/desktop/src/renderer/src/stores/collaboration.ts:462-467` 取消会立即推进代数、清除候选与忙碌状态。`apps/desktop/src/main/online/collaboration.ts:167-176` 对已经尝试发布的候选不会撤销已发写入，`apps/desktop/src/main/online/collaboration.ts:189-205` 可能保留未决记录供重新打开时查证。`apps/desktop/src/main/online/pendingSharing.ts:23-33` 对同一目标保留阻止重放的保护。

已明确发布后，点取消预览可能关闭界面而服务仍完成提交。该时序与未确认时取消不同，不据此认定重复发布。建议在发出后明确显示处理中和可查证入口，重开时按同一意图回读。`apps/desktop/tests/renderer/components/PublicationPreview.test.ts:115-125` 现有发布与取消分开测试，需在同一延迟回执上核对固定副本、未决项、再次打开和零重复执行。

## 审查限制

用户界面只核对了可见分支、字段语义、单位、本地化、选项状态和异常处理。窗口尺寸、焦点、系统注册、真实服务收件、存储回读、跨设备时序、真实企业身份提供方、完整门禁和远端 CI 均无本次新增实测结论。对应的 65 项逐项操作及剩余证据见同目录 coverage.md。

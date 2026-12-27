# 接口、目录和模型 · 源码审查依据

[集中清单](README.md) · [逐项路径](coverage.md) · [后续实机结果](verification.md)

2026-12-27，`5ca09483`。下文保留第一步源码审查的局部结论和反例设计。优先级、关联项合并和后续实测以集中清单为准。代码编号对应清单中同字母前缀与数字，交付包路径为包内相对位置。

以 `ef7eec1c..5ca09483` 为审查范围，行号取自 `5ca09483`。逐项路径见 [审查矩阵](coverage.md)。本报告核对候选当前行为，未把所有问题归因于该区间的修改。仅审源码、用例和已有规范。没有执行测试、启动应用、访问真实项目或联网。

**结论**　建议先复核 D01–D04、D07 和 D12 后再评估发版。操作切换、草稿状态和预览与执行的差异可能影响数据、执行对象或用户判断。未发现有证据足以认定已造成实机损害的紧急事件。

**证据口径**　“已确认”指可从代码确定缺失的判断或错误的数据流。“疑似”指实际触发、端到端后果或验收口径仍需验证。两类均未实测。下列操作是建议的复核步骤。引用现有测试只说明覆盖点，不代表本次执行成功。

**已有保护**　正式接口保存前校验控件错误，在线关闭确认校验缓冲和版本，按请求与按用例执行各自构建快照。`apps/desktop/src/renderer/src/stores/design.ts:323-329`、`apps/desktop/src/renderer/src/components/OnlineRequestTabs.vue:122-137`、`packages/core/src/debug/service.ts:97-133` 可作为相邻路径的对照。用例原验收条件和 RA-01 至 RA-36 既有结论不变。

## 高优先级

### D01　T6 切回 GraphQL 操作时发送的变量会沿用上个操作

**已确认，共用请求体编辑器。** `scripts/ci160-contract-practice.mjs:23-25` 的 Search 与 Detail 分别使用 qty 和 id。`apps/desktop/src/renderer/src/components/HttpBodyEditor.vue:110-115` 把操作名和变量直接绑定到一对独立字段。`apps/desktop/src/renderer/src/components/GraphqlRules.vue:15-17,39-53` 仅按操作名分开规则，`packages/core/src/contract/request.ts:143-147` 只有一个变量字符串。`packages/core/src/request/body.ts:29-43` 把该字符串解析为对象，与当前操作名一起发送。

**反例与影响**　从 Search 的 qty=4 切 Detail，把变量完整替成仅含 id 的合法对象，再回 Search。编辑器未保存各操作变量副本，当前对象仍只有 id。直接调试默认 Search，或只切规则不改变量，均无法发现。请检查切回后的原文及收件中的 operation、qty 和 id，草稿未保存时重读原定义，历史应只增加一次。已有 `apps/desktop/tests/renderer/components/requestContractRules.test.ts:51-62` 核对按名区分的约束。

**建议**　按当前编辑对象和操作名保留变量草稿，包括无效原文。切换时恢复对应对象，发送及正常保存只采用所选操作，放弃时一并清理。对照 `docs/archives/2026-12-workbench/openapi-testing/asset-body-editing/requirements.md:43`。

### D02　4.10、T13 在线空白请求切回无正文后可以直接关闭并丢掉隐藏编辑

**已确认，在线新建 HTTP 请求。** `apps/desktop/src/renderer/src/stores/onlineDirectory.ts:28-38,136-147` 创建空白 GET，请求名为空。`apps/desktop/src/renderer/src/components/OnlineApiEditor.vue:426-432` 与 `apps/desktop/src/renderer/src/components/HttpBodyEditor.vue:41-44` 通过 `apps/desktop/src/renderer/src/lib/requestBody.ts:96-128` 缓存切换前正文及控件原文，并从活跃控件移走。回到初始正文后，序列化请求等于基线。`apps/desktop/src/renderer/src/stores/assetDrafts.ts:33-44` 中 `hasInactiveProtocolEdits` 只看已离开的协议。当前协议的隐藏正文未参与新建请求的 dirty 计算。`apps/desktop/src/renderer/src/components/OnlineRequestTabs.vue:46-48,135-144,160-166` 对 clean 条目直接关闭，`apps/desktop/src/renderer/src/stores/onlineDirectory.ts:72-85` 删除草稿。

**反例与影响**　保留初始名称、方法、地址和目标，切 JSON 输入独有标记，切回无正文，先尝试切回 JSON 验证标记仍在，再切无正文关签。预期有“保留/放弃”机会，检查能否不经确认丢失内容。填写名称、另改 URL 或直接停在 JSON 都会使现有条件命中。已保存在线资产和本地自由签另查了活动协议正文，见 `apps/desktop/src/renderer/src/stores/assetDrafts.ts:41-44`、`apps/desktop/src/renderer/src/stores/editor.ts:83-86`。此项只针对单个新建请求本身的 dirty 来源，不重复 RA-23 的多标签清单问题。

**建议**　新请求亦检查 `hasAlternateBody(this.request)`，关闭、切换归属及保存回执统一核对隐藏正文状态。对照 `apps/desktop/tests/renderer/stores/onlineDirectory.test.ts:80-122` 补正文切换和恢复后完全改回的正反例。

### D03　I7、R5、R6 本地自由请求和接口副本的无效契约输入可绕过另存校验

**已确认，旧值写入的实机结果待核。** `apps/desktop/src/renderer/src/components/SchemaEditor.vue:35,88-91,237-245` 解析对象示例时若 JSON 非法只登记原文和错误，保留上个有效模型。`apps/desktop/src/renderer/src/components/RequestEditor.vue:917-922,983-988` 对自由请求不传草稿、忽略控件的更新、清除与迁移。`apps/desktop/src/renderer/src/App.vue:549-562` 把接口副本也建为自由请求。`apps/desktop/src/renderer/src/components/RequestEditor.vue:422-441`、`apps/desktop/src/renderer/src/App.vue:2422-2464` 只校验地址、恢复字段、归属和可序列化请求。`apps/desktop/src/main/session.ts:1355-1403` 在主进程仅能解析提交的有效模型，无法感知未收到的无效原文。`apps/desktop/src/renderer/src/stores/design.ts:323-329` 正式接口另有保护。

**反例与影响**　复制带 JSON 对象契约的临时接口，先填合法示例，随后把对象示例改为单个左方括号，保留错误提示。目标、URL、名称均有效时尝试另存。验证是否仍可显示“已保存”、重开为旧示例或切签就丢失原文。另以正式接口及无效 URL 对照。此处是接口自身结构草稿，和 RA-13 的用例请求覆盖执行不同。

**建议**　自由会话按 draftId 与 generation 保存控件原文。关签提示、另存、回执合并都检查原文及版本，无效时定位错误字段并阻止写入。

### D04　2.9、R7 本地删除时遗漏压测侧库直接引用

**已确认缺少侧库检查，疑似留下失效目标。** `apps/desktop/src/main/session.ts:425-435,1457-1459,1622,1642-1650,2083-2119` 对移除用例、接口、文件夹、模块查工作流及套件。`apps/desktop/src/main/stressPlans.ts:64-65,89-102` 中本地计划存放在单独的库。`apps/desktop/src/main/session.ts:643,1952-1961,1991-1998` 用显式列表检查删除工作流和跨模块移动，包含场景级 target。上述删除接口和用例的分支没有同等查库。`apps/desktop/src/main/online/directory.ts:48-76,148-149` 在线路径另有计划检查。

**反例与影响**　只在可丢弃项目中建立单接口用例，令其仅被本地已保存压测计划直接引用，不能有流程或套件引用。分别试计划主目标、场景目标。取消删除应完全不变，确认时观察是否拒绝并列明所涉计划。若允许，重读目录、计划定义和目标解析结果，无需运行压测。流程引用、套件引用或在线删除能形成对照。本项检查被删接口对调用方的影响，RA-14 检查删除非当前计划自身的草稿。

**建议**　在同一写入前置检查中按项目、模块、接口及用例身份核对侧库与内嵌计划，覆盖批量保存移除用例及目录递归删除，查库失败时保留源定义。

### D07　R8 跨项目复制误把本次响应提取器当作请求前已有变量

**已确认，实际收件目标待核。** `packages/execution/src/client/directoryTransfer.ts:17-25,61-72,138-149` 对每个用例把参数、数据集列和提取器输出名并入同一集合。所有用例均有同名项时，默认请求里的同名模板直接原样返回，跳过变量映射。在 `apps/desktop/src/renderer/src/directoryPreview.ts:103-115` 和 `apps/desktop/src/renderer/src/directoryTools.ts:282-305` 的预览与确认路径上都会遇到该判断。`packages/core/src/runner/caseExecutor.ts:305-315,399-407,569-581,606-615` 先读已有变量并构造、发送请求，收到响应后才计算本次提取。`packages/core/src/runner/runner.ts:252-268` 还会使用环境、模块和项目变量。

**反例与影响**　在双隔离项目里用固定回环地址和无敏感内容的查询项 `probe={{marker}}`。源接口只有一条用例，无同名参数、数据集、上次提取值或前置写入，仅声明响应提取器 marker。目标项目设置 marker 与 mappedMarker 两个不同合成值。勾选携带用例，先预览取消，再实际复制。复核是否缺少显式映射、目标模板是否仍绑定同名键，首次运行是否收到未经选择的目标值。移除提取器应恢复映射。另用普通调试对照，`packages/core/src/debug/service.ts:102-116` 普通请求不携带用例参数。若模板用于地址，影响可能扩大，验证只需查询标记。

**建议**　将发送前输入、本次响应输出和独立调试的可用变量分别计算。不能证明已绑定时要求映射或阻止提交。对照 `docs/archives/2026-12-workbench/api-copy/requirements.md:51` 和 `apps/desktop/tests/main/directoryTransfer.test.ts:32-58,72-102`。

### D12　A4、2.2、I9 本地调试结果的旧版本提示使用了另一个环境值

**已确认，限本地请求签。** `apps/desktop/src/renderer/src/App.vue:557,582,2331-2344,4325` 在新签标记采用项目底栏环境，选择写入项目映射。`apps/desktop/src/renderer/src/stores/debug.ts:271-282` 新签自身的 selectedEnvironmentId 初值为空。`apps/desktop/src/renderer/src/components/RequestEditor.vue:531-542,580-596` 把底栏值作为覆盖传给发送，仅更新已采用标记。`apps/desktop/src/renderer/src/stores/debug.ts:475-476,505,527-535` 用实际环境生成 sentVersion。`apps/desktop/src/renderer/src/lib/requestVersion.ts:17-22` 把环境位纳入比较。`apps/desktop/src/renderer/src/App.vue:3070-3076,4371` 却始终用标签旧值进行当前版本比较。`apps/desktop/src/renderer/src/components/ResponseViewer.vue:209-211,494-508` 由此显示“上次结果 · 请求或执行设置已修改”并隐藏当前结果的结论标签。

**反例与影响**　新开接口签，选环境 E 后发送，不改任何字段。发出版本含 E，当前比较仍以空环境计算，可能立即标旧。反向用固定回环地址、无环境发一次，切到 E 不发，显示可能仍当作当前结果。既有历史恢复签的环境可能碰巧相同，已保存用例分支不生成该版本号，均不足以排除问题。核对当前响应、展开及折叠状态、收件与历史环境，避免误判为实际发错请求。已有 `apps/desktop/tests/renderer/components/responseEvidence.test.ts:52-63` 仅覆盖结果组件呈现。

**建议**　发送、预览与结果比较共用当前实际环境的选择逻辑，保留旧签一次性选择上个环境的分支。在线对照 `apps/desktop/src/renderer/src/components/online/OnlineProjectAssets.vue:649-656`。

## 应修正或明确边界

### D05　T5 文本原文没有当前值超长提示

**已确认，提示缺失。** `scripts/ci160-contract-practice.mjs:21-22` 设置枚举和长度。`apps/desktop/src/renderer/src/components/HttpBodyEditor.vue:86-100` 仅在 JSON 类型挂载字段值检查，文本域直接双向绑定原文。`apps/desktop/src/renderer/src/components/TextRules.vue:28-49` 只读规则模型，`packages/core/src/request/body.ts:27-28` 直接展开模板。显示约束和编辑约束自身不能告知当前输入已经超长。

**复核与建议**　比较 ab、abcde 和 abcdef 三次的输入提示与实际字节。超长需就地提示且能保留六字节负例。建议复用 `apps/desktop/src/renderer/src/components/ConstraintField.vue:72-77` 的值校验方式，模板未解析时说明无法判定，保持用户输入。

### D06　T9 文件约束展示与已选文件没有自动比对

**已确认没有自动比对，是否构成验收缺口待定。** `apps/desktop/src/renderer/src/components/BodyFileField.vue:11-20,30-38,52-65` 显示所选文件名、可得大小、手工媒体类型和在线绝对路径错误。`apps/desktop/src/renderer/src/components/UploadRules.vue:22-35,51-89,121-130` 校验限制值本身。`apps/desktop/src/renderer/src/components/ConstraintField.vue:72-77` 排除文件。`packages/core/src/http/body.ts:115-128`、`packages/core/src/http/files.ts:55-66,135-150` 再检查读取及传输边界。受控样例、手输路径和已选择文件可获得的大小信息不同。

**复核与建议**　逐个选择 short.bin、long.bin、empty.bin、wrong.txt，再试无权读取的文件。区分有意构造的业务越界和读取失败，前者保留真实内容，后者零收件。建议已知值展示具体偏差，未知值标为待运行核对。若只约定人工核对，应明确该验收口径。

### D09　I7、A3、2.4 本地关闭确认不区分对象，取消任务失败仍可驱逐页签

**已确认弹窗内容及错误分支，取消后任务是否继续未实测。** `apps/desktop/src/renderer/src/App.vue:243-271,4532-4538` 丢弃对象 ID、数量和具体状态。`apps/desktop/src/renderer/src/i18n/zh-CN.json:1050` 单复数共用笼统文本。`apps/desktop/src/renderer/src/stores/requestTabs.ts:132-162` 确认后只检查标签对象身份，取消异常仅写日志，随后驱逐。`apps/desktop/src/renderer/src/stores/debug.ts:132-150,569-572` 会返回取消结果，`apps/desktop/src/renderer/src/App.vue:261` 不转交，`apps/desktop/src/renderer/src/components/RequestEditor.vue:608-620` 在显式点击取消时会处理未确认和错误。对照 `docs/ui-presentation-guidelines.md:33`。

**复核与建议**　开 A、B 两签改不同字段，从非当前签关闭，观察能否辨认将丢弃的对象并取消。用单请求慢回显对照“取消”与“放弃并关闭”两条路径，关注拒绝取消或在途失败时的控制权。此处仅审单请求和关闭确认，模块运行问题仍按 RA-02。建议显示名称、影响、运行状态与数量，确认后复查内容版本，取消未确认时保留可定位的运行入口。

### D10　R11、R12 同层完全同名请求头的来源跳转可能定位到被覆盖行

**已确认索引错位条件，表单持久化和焦点待验。** `apps/desktop/src/renderer/src/stores/containerSettings.ts:227-235` 先检查非空名称和换行。`packages/core/src/request/containerSettings.ts:145-158` 对同层头以规范化名称只取最后一行。`apps/desktop/src/renderer/src/components/EffectiveSettings.vue:90-108` 依据有效列表中出现的次数回查原始列表。若两行同名，有效列表只出现一次，第一次回查指向原列表首行。`apps/desktop/src/renderer/src/stores/containerSettings.ts:140-148` 接收字段位置。

**复核与建议**　同一模块依次填 X-Fixture=first、X-Fixture=second，移除下层覆盖，从继承预览点来源，看是否聚焦 first，实发核对 second。不同层各一行不能触发。让有效行携带源数据行号或稳定标识，勿由去重后的出现次数推回原行。

### D11　R20 本地直接改契约未接入保存前的用例影响预览

**已确认当前入口差异，需核对发版用例是否要求外部同步。** `apps/desktop/src/renderer/src/components/ContractTestPlan.vue:123-134` 只读取已保存 snapshot，`apps/desktop/src/renderer/src/stores/editor.ts:373-397` 追加已选择的候选。`apps/desktop/src/renderer/src/components/sync/SyncDiffView.vue:93-97` 的影响预览属于同步。`packages/core/src/sync/testImpact.ts:155-211` 依据旧输入的边界角色生成单个建议，原上界 100 改为上界 50，只会给该例建议 50。旧值为 above 才有按步长建议 51 的分支。

**复核与建议**　只保留上界 100 和无关的合法手写用例，在设计里改 50 未保存时查影响入口。另从同步预览同一差异，再对照已有 101 的项目。保存后重新生成边界候选能产生新例，无法替代保存前对 100 失效、50 和 51 的同场核对。建议为直接编辑接入影响对照，或明确分开同步与重新生成用例的操作，保留原验收要求和手写保护。

### D15　I4 本地载入用例请求后，旧契约错误可能留在已不可见的控件中

**已确认覆盖前未检查或清理控件，疑似阻塞随后保存。** `apps/desktop/src/renderer/src/components/RequestLinkedCases.vue:56-64,74-97` 关注磁盘、用例状态和历史还原参数，普通分支直接替换整个请求。`apps/desktop/src/renderer/src/components/LinkedCaseDialog.vue:65-92` 按序列化字段比较。`apps/desktop/src/renderer/src/components/RequestEditor.vue:723-729,983-988` 载入后只清反馈，正式请求的控件错误登记在 `apps/desktop/src/renderer/src/stores/design.ts:14-22,133-151,323-347` 的同一会话下，保存检查所有请求前缀错误。替换整个请求未经过 `apps/desktop/src/renderer/src/components/HttpBodyEditor.vue:41-44` 的切换逻辑。在线 `apps/desktop/src/renderer/src/components/online/OnlineProjectAssets.vue:355-357` 会先检查草稿。

**复核与建议**　在正式接口中给对象示例留无效 JSON，选择正文为文本的覆盖用例。先取消应保留原文，再确认载入后试保存，查看是否被已经不可见的结构错误阻止。仅改普通路径时该错误不存在。建议明确列出会被替换的原文并在同版本确认后一起处理，或先要求修正或放弃。取消时保留原文，未主动发送不得增加请求或历史。

## 易用性与操作说明

### D08　T18、T19 新建模型或组件的“取消”直接丢弃

**已确认交互差异，属于易用性风险。** `apps/desktop/src/renderer/src/components/ProjectAssetsPanel.vue:464-476,574,636` 对新建且允许删除的单个草稿直接执行 forget，已保存对象的常规放弃则先确认对象和版本。`apps/desktop/src/renderer/src/components/ProjectAssetsPanel.vue:582,646` 在冲突或校验失败时的恢复按钮也直接重置。T18、T19 本就允许主动放弃，未发现取消会写入正式定义的证据。

**复核与建议**　用两个同名且内容不同的新模型，切换后单击取消，确认能否辨认和挽回误选，检查另一个项目及已保存版本。按 `docs/ui-presentation-guidelines.md:33` 考虑对已改内容明确标出“放弃新建模型/组件”、对象及保留入口。

### D13　2.7 项目资产或目录没有用例所写的本地文档预览入口

**已确认所审菜单与步骤不符。** `apps/desktop/src/renderer/src/components/SideTree.vue:248-262,355-383` 的目录菜单和 `apps/desktop/src/renderer/src/App.vue:2176-2190,4085-4095,4280-4299` 的项目工具未见本地文档预览动作。`apps/desktop/src/renderer/src/components/DesignPanel.vue:145-149,182-199,278-294,321-334` 从正式接口的“设计”切至文档，另有按项目、模块、文件夹、接口和标签导出以及单份草稿导出。在线分享是另一条操作。

**复核与建议**　先按 2.7 原步骤试菜单。再通过“接口 → 选正式接口 → 设计 → 文档/导出”生成离线 HTML，打开检查搜索、目录、锚点和复制。确认发版要求后补入口或修正用例路径，分别记录两个入口结果。

### D14　2.7 离线文档的复制回退会把返回 false 显示为成功

**已确认条件分支，浏览器触发范围待验。** `packages/core/src/design/document.ts:268-290` 在无 Clipboard API 时插入临时文本域，忽略 `document.execCommand("copy")` 的布尔结果。返回 false 且未抛出异常时仍显示“已复制”。抛错则可能在清理临时文本域之前进入 catch。

**复核与建议**　离线打开导出文件，在允许复制和不支持异步剪贴板且复制受限两种环境点按钮，用合成内容比对真实粘贴结果。应检查回退返回值，在 finally 清理临时节点，并提供可选中原文的失败提示。

## 后续验证顺序

1. 在可丢弃项目先核 D02、D03、D15 的切换、关签、取消与保存路径，随后核 D04 引用保护。全程检查零意外写入、业务收件及历史。
2. 用隔离回环夹具和不同标记核 D01、D07、D12。默认请求、未保存草稿及用例覆盖分别核对界面、收件、重读定义和历史。按适用范围区分本地、在线本机与在线代理。
3. 补齐提示、跳转、同步、导出、输入法、可读性及窄窗边界。对“未实测”保留原用例状态。此审查不包含本地增量、全量、实机验收或远端 CI 的新结论。

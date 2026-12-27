# 测试、AI、环境、设置和主页 · 源码审查依据

[集中清单](README.md) · [逐项路径](coverage.md) · [后续实机结果](verification.md)

2026-12-27，`5ca09483`。下文保留第一步源码审查的局部结论和反例设计。优先级、关联项合并和后续实测以集中清单为准。代码编号对应清单中同字母前缀与数字，交付包路径为包内相对位置。

对照 `ef7eec1c..5ca09483`，按当前版本行号核对 49 条操作，范围及逐项定位见同目录 `coverage.md`。本文件仅提供源码审查和建议复现步骤。未启动测试或实例，未调模型，未核发布夹具、桌面像素、文件实存或业务收件。U 编号用于本次交接，不代表正式发布问题编号。既有 RA-01 至 RA-36 不重复计数。

## 已核实的保护

- 主进程验证 AI 预览 ID 和选择，消费一次后清空，并在获取结果前后复核来源和授权。建议脚本要独立勾选，在线采纳还检查脚本权限。`apps/desktop/src/main/ai/runtime.ts:318–345`，`apps/desktop/src/renderer/src/stores/ai.ts:777–802`，`apps/desktop/src/renderer/src/ai/adoption.ts:11–24`。
- 单行测试明确传递从零开始的行索引，Core 在执行与重放时保留它。UI 汇总同断言下多个失败样本，给出一基行号、期望和实测。`apps/desktop/src/renderer/src/execution/launch.ts:12–20`，`packages/core/src/debug/service.ts:121–124,304`，`packages/core/src/debug/replay.ts:46–55`，`apps/desktop/src/renderer/src/components/AssertionEditor.vue:23–35,132–141`。
- 正式 API 协作保存带旧基线和目标，独立读取当前版本再作差异判断。测试资产采用另一套整体保存流程，影响见 U02。`apps/desktop/src/renderer/src/stores/online.ts:1045–1077`，`apps/desktop/src/main/online/collaborativeSave.ts:112–145`。

## 高影响，优先验证可能引起额外收件或覆盖他人数据的路径

### U01　Q10 和 Q3　本地测试页预览过的套件执行时可使用已变化的外接文件

**源码确认。** `apps/desktop/src/renderer/src/components/SuitePanel.vue:29–35,77–81,210–214` 预览并展示次数，但测试页运行只交运行选项。`apps/desktop/src/renderer/src/stores/testing.ts:431–454,504–509` 仅从另一个可选参数取 `expectedDataDigest`。`apps/desktop/src/main/testing.ts:38–49,79–98` 预览返回摘要，执行重新准备数据，只在请求携带预期摘要时拒绝变化。`packages/core/src/testing/data.ts:235–253,268–287` 每次准备重新读取外接文件并计算摘要。`apps/desktop/src/renderer/src/components/LocalRunLaunch.vue:226–231` 的运行中心入口则在启动前重新预览、比较并传摘要。

**推断与复验。** 本地临时用例从独立 CSV 读取一行，建只含该用例且无外层数据集的套件。测试页预览 1 次后，保持其他定义不变，仅把相同路径的文件追加至 2 行，再点运行。有按 2 行发出请求的风险。也应各测总数不变只换内容、文件缺失和运行页对照组。查看原预览是否仍在、收件先后、执行 ID、结果行和定义摘要。在线材料走另一条装载路径，不能外推。

**建议。** 在测试页为已展示的预览保留项目、套件、选项及摘要。运行带该摘要，发现不一致时中止，更新范围并重新请求用户确认。现有 `apps/desktop/tests/renderer/components/testingCenter.test.ts:265–284,439–445` 检查预览和迟到响应，另加外接文件换值且行数不变的集成反例。

### U02　A7、Q11、Q13　在线应用项目更新后，测试资产旧草稿可能覆盖他人已保存的修改

**源码确认。** `apps/desktop/src/renderer/src/components/online/OnlineProjectUpdates.vue:102–106,135–140` 提供应用更新。`apps/desktop/src/renderer/src/stores/onlineExecution.ts:136–146,285,423–430` 的脏判断针对整项目，单独选中的数据集、套件是 `apps/desktop/src/renderer/src/stores/testing.ts:226–266` 中复制的对象。应用更新后，`apps/desktop/src/renderer/src/stores/onlineProjectAdapter.ts:496–503`、`apps/desktop/src/renderer/src/stores/testing.ts:353–371` 对已变更对象的脏草稿没有更新其原基线，也没有建立冲突。随后 `apps/desktop/src/renderer/src/stores/testing.ts:283–297` 传出旧上下文，`apps/desktop/src/renderer/src/stores/onlineProjectAdapter.ts:49–60,245–247` 只比项目身份，替换整个同 ID 资产。`apps/desktop/src/renderer/src/stores/onlineExecution.ts:754–762` 实际提交当前项目版本。`apps/desktop/src/main/online/execution.ts:301–319` 读回并比较的已是应用更新后的版本。服务端仍核版本，见 `server/src/main/java/com/autumnharvestc/server/execution/assets/ProjectAssetsService.java:126–139`。

**推断与复验。** 两窗口同一临时数据集，A 改名称未保存，B 改某单元格并保存。A 查看并应用更新，在原编辑器直接保存，第三次读回核 B 的内容。套件改条目顺序单列一轮。对照组为 A 不应用更新直接保存，应出现冲突。还应核对同字段冲突、只读、重复点击和不相关资产变化。此风险不能据此扩展为正式接口 5.1 或 5.2 失败，也不能断言已发生覆盖。

**建议。** 基于旧资产快照比对最新目标，目标或依赖变化时保留冲突草稿并阻止盲写。只在目标确实未变或用户完成显式合并之后推进基线，服务端版本检查保留。`apps/desktop/src/renderer/src/stores/onlineProjectAdapter.ts:222–226`、`apps/desktop/src/renderer/src/components/EnvPanel.vue:276–312,455–504` 中的全局变量及环境也采用整体写入，应单独检查并发，暂不另判已复现。

## 需优先复核，草稿保留、保存与导出

### U03　A6、A7　在线他人删除正在编辑的数据集或套件后，返回测试页会清空草稿

**源码确认。** `apps/desktop/src/renderer/src/components/online/OnlineProjectAssets.vue:284–303` 切回模块时获取最新目录，`apps/desktop/src/renderer/src/stores/onlineProjectAdapter.ts:507–513` 调用 `apps/desktop/src/renderer/src/stores/testing.ts:212–224`。除正在新建外，已选资产在最新列表消失会被直接置空，同时清理快照、无效单元格、冲突及结果，没有调用 `retain()`。停放项目恢复时 `apps/desktop/src/renderer/src/stores/testing.ts:184–205` 也会先删缓存再因找不到对象返回。现有 `apps/desktop/tests/renderer/components/testingCenter.test.ts:163–180` 构造过脏数据集，只断言消失、不可选和错误，没有断言未保存内容仍能取回。

**推断与复验。** A 将独立无引用临时资产名称改成可识别值，B 删除该资产，A 切运行再回测试，核未保存列表、顶部提示与可恢复文本。再做切项目及锁定重登对照。不可再操作原对象和保留用户输入应同时满足。

**建议。** 让列表失选，另保留按项目、成员、对象 ID 隔离的冲突副本，禁止自动重建原对象。提供明确放弃或在权限允许时另存。

### U04　M10　普通编辑器仍允许将已绑定字段改为常量

**源码确认。** `apps/desktop/src/shared/ai/generation.ts:260–262` 拒绝 AI 对同一字段再次采用常量。`apps/desktop/src/renderer/src/components/CasePanel.vue:765–788` 限制继承、复制等操作，表单与原文编辑的禁用条件未检查绑定。`apps/desktop/src/renderer/src/components/CaseRequestFields.vue:86–95` 直接改值、删除或批量替换。`packages/core/src/domain/common.ts:20–26,37–50` 的结构校验分别接受请求覆盖与绑定。`apps/desktop/src/main/session.ts:1585–1628` 和 `apps/desktop/src/renderer/src/stores/onlineProjectAdapter.ts:364–385` 未见对应的目标一致性检查。`packages/core/src/testing/data.ts:56–86,240–243` 与 `packages/core/src/testing/boundRequest.ts:80–94` 在准备执行时会拒绝已失效模板。

**推断与复验。** 先创建可运行绑定，分别用普通表单、批量编辑、原文编辑修改绑定字段后保存重开，检查是否出现仍显示绑定、请求却为常量的状态。用 AI 重叠覆盖作拒绝对照。现有执行保护意味着不能据此声称常量已发出。取消解除应恢复原状，确认解除后应清除完整覆盖及设置。

**建议。** 对已绑定目标在编辑时提示，保存前复用一致性检查，允许独立未绑定字段修改，并保留明确解除流程。

### U07　Q8、M6、M11　断言高级选项和提取默认值的无效输入随切换消失

**源码确认。** `apps/desktop/src/renderer/src/components/AssertionEditor.vue:17–18,75–86,143–149` 与 `apps/desktop/src/renderer/src/components/ExtractionEditor.vue:10–22,45–51,83–86` 只保存上一次解析成功的值，失败时仅组件内留错误消息。`apps/desktop/src/renderer/src/components/CasePanel.vue:250–257,810–819` 按用例身份重建子组件并重置错误，只有请求覆盖从共享缓冲区取回原文。`apps/desktop/src/renderer/src/stores/cases.ts:73–81,255–285` 未把这两类原文草稿传递给保存动作。该问题限定在断言和提取编辑器切换，区别于已有的在线启动中心无效请求覆盖。

**推断与复验。** 两端分别在断言 options 和提取默认值粘贴不完整 JSON，切换用例再返回，检查原文、错误、未保存项、保存按钮和最终定义。若控件重绘更早恢复旧值，也要记录准确时点。尚未证实提交了旧内容。

**建议。** 按会话、用例、作用域、行 ID 和字段保存原始输入与错误，离开时可找回，修正或明确放弃前限制保存。

### U10　Q13　CSV 导出把继承的对象成员当成用户列数据

**源码确认。** `packages/core/src/testing/model.ts:52–62` 允许普通非空列名及缺字段。`apps/desktop/src/renderer/src/components/DatasetPanel.vue:153–171` 使用自有字段判断。`apps/desktop/src/main/datasetExchange.ts:8–11` 用 `name in row` 检查存在性。当普通对象未自带 `toString` 或 `constructor` 列时，此检查仍可为真。对应函数序列化得到 undefined，传入单元格转义函数后调用 `.replace` 会失败。两端入口分别为 `apps/desktop/src/main/testing.ts:72–77`、`apps/desktop/src/main/online/execution.ts:348–355`。

**待实测。** 复用 `apps/desktop/tests/renderer/components/testingCenter.test.ts:181–191` 的两行合法样例。第一行含这两列且分别为 0 与 false，第二行是空对象。先按 JSON 导入、保存并重开，再分别导出 CSV 与 JSON。现有测试只核预览和单元格，未验证下载。需核实际导出对象类型、错误细节、第二行是否为空及旧文件是否已失效。

**建议。** 使用 `Object.hasOwn(row, name)` 判断，仅对实际存在的值编码，保留 CSV 的缺失值语义和 JSON 的类型语义。

### U11　Q19　本地网络草稿参与主页检查，退出问答却未使用它

**源码确认。** `apps/desktop/src/renderer/src/components/TopBar.vue:166–179` 以项目为键缓存网络组件。`apps/desktop/src/renderer/src/components/NetworkSettings.vue:151–157` 上报脏状态和忙状态。`apps/desktop/src/renderer/src/App.vue:225–227,1024–1043` 将这些状态用于主页删除与移动，但其退出汇总 `apps/desktop/src/renderer/src/App.vue:475–493,1881–1916`、`apps/desktop/src/renderer/src/stores/tabs.ts:521–545` 没有纳入该集合。`apps/desktop/src/main/quitGuard.ts:92–105` 收到无草稿即可销毁窗口。

**推断与复验。** 仅创建未保存的临时网络配置，不用凭据，关闭设置并重开应可恢复。此后关闭抽屉、尝试退出应用，核是否有保留入口。与同项目仅修改套件时的退出提示对照。此风险针对网络编辑器的退出，不能由 Mock 关签现象或取消退出后的服务状态推断。是否需要跨退出保留设置草稿取决于产品承诺，至少应明确退出会丢弃哪些输入。

**建议。** 复用已上报的网络状态参与退出复核，区分保存中和未保存。密码和私钥原文继续按现有安全边界清理。

## 交互与验收边界

### U05　Q7　本地任务列表无法从标题区分全量与单行

`packages/core/src/debug/history.ts:715–735` 保存了所选行索引，但 `packages/core/src/debug/history.ts:199–200` 的任务投影删除了它。`apps/desktop/src/renderer/src/components/LocalRunRecords.vue:70–78,119–125` 只拼接接口和用例名。`apps/desktop/src/renderer/src/components/DebugHistory.vue:491–496` 仍显示行号，`apps/desktop/src/renderer/src/components/online/OnlineRunRecordsHost.vue:103–119` 也保留。建议本地任务摘要携带可选行索引并展示一基行号。复核同一用例连续运行全量、第 1 行、第 2 行后是否无需逐项打开即可区分。这里没有证据表明重放选错行。

### U06　Q10　清单中的取消预览缺少对应控件

`apps/desktop/src/renderer/src/components/SuitePanel.vue:29–35,77–81,210–214,278–292` 提供预览、执行和在途取消，范围结果直接插入页中。离页及编辑使预览失效。未看到独立关闭范围预览动作。建议提供收起或清除预览，或把清单中的取消明确为离开预览且不执行。应在同一页验证重复预览零收件。此项属于步骤与产品语义差距。

### U08　M1、7.1　连接测试只证明协议调用成功

`apps/desktop/src/main/ai/runtime.ts:238–249` 发出要求返回布尔成功值的探测，等待调用完成后未读取返回的业务文本。`packages/core/src/ai/invocation.ts:210–227`、`packages/core/src/ai/protocols/chatCompletions.ts:26–39` 确认协议完整终止并返回文本。`apps/desktop/src/renderer/src/i18n/zh-CN.json:2045` 的文案是“连接成功”，满足连通性提示。若要用它证明结构化输出能力，应在隔离替身返回非空但不符合预期的内容，再区分连通、流结束和结构验证。此项是测试口径限制，未判为阻断缺陷。

### U09　Q12　大于 100 行时导入预览缺少可见的截断说明

`apps/desktop/src/renderer/src/components/DatasetPanel.vue:87–94,329–333` 展示完整预计行数，表格只渲染前 100 行。`apps/desktop/src/renderer/src/i18n/zh-CN.json:172,805` 存在前 100 行的文案，实际调用的是只展示前后行数的另一条。建议增加“仅预览前 100 行，共 N 行，应用全部 N 行”，对追加与替换分别核 100、101 行及最后一行。两行发布样例不触达此边界。

### U12　M1、M2、M6、7.2　未编辑的接口仍可能被标为未保存草稿

`apps/desktop/src/renderer/src/stores/ai.ts:460–472` 的常规建议入口即使未改动也附带当前编辑器副本，`apps/desktop/src/renderer/src/components/CasePanel.vue:137–145` 的字段生成同样传入。`apps/desktop/src/main/ai/sources.ts:164–168` 验证版本后转交，`packages/core/src/ai/context.ts:185–201` 只要存在副本即设置 `unsaved`，`apps/desktop/src/main/ai/runtime.ts:33–40` 向前端传递。`apps/desktop/src/renderer/src/components/ai/AiOutboundPreview.vue:33–39` 按它显示“未保存草稿”或“已保存来源”。建议分开标“当前编辑器”和“与已保存内容不同”，在干净、修改、改回、已保存用例覆盖四种状态下核对标签和实际外发范围。未发现因此自动发送或写入的证据。

## 其他复核范围与建议

- Q20 需先核实际验收启动器。已读的 `scripts/f7e-acceptance.mjs:128` 使用隔离目录。`apps/desktop/src/main/main.ts:256–270` 指向隔离用户目录，`apps/desktop/src/main/plugins/runtime.ts:13–17` 的插件加载默认开启。仅此不能证明发布工具已显式关闭插件，也没有证据显示加载过日常用户插件。应核实际启动配置和插件运行列表。
- A7 原文未给出临时授权类别。本次按分享授权追踪，撤销前必须保留具体对象、版本、确认与取消的操作证据。若验收实际指自动化授权，应改走 `apps/admin-web/src/views/AutomationView.vue:193–194,316` 和 `server/src/main/java/com/autumnharvestc/server/automation/AutomationController.java:95–97`，两个入口不能共用证据。
- 建议先核 U01 和 U02 的副作用，再核 U03、U04、U10、U11、U07。使用隔离测试资产、可区分值和执行标识。同一个场景记录界面、实收、定义、历史，保持本地、在线本机、在线代理证据独立。涉及业务零收件的路径须计数，模型调用与业务接口收件分开统计。

## 评估

**建议暂缓合并作为发布候选。** U01、U02 存在明确的跨层校验缺口，优先取得动态反例或排除证据。其他项需按严重程度定向复核。以上判断只适用于本次源码范围，没有补记实机通过、增量通过、完整门禁或远端 CI。

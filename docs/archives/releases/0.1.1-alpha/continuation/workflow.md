# 工作流、证据和导航 · 源码审查依据

[集中清单](README.md) · [逐项路径](coverage.md) · [后续实机结果](verification.md)

2026-12-27，`5ca09483`。下文保留第一步源码审查的局部结论和反例设计。优先级、关联项合并和后续实测以集中清单为准。代码编号对应清单中同字母前缀与数字，交付包路径为包内相对位置。

审查区间 `ef7eec1c..5ca09483`，引用行号取候选 `5ca09483`。逐项见 [审查矩阵](coverage.md)。以下聚焦当前版本可见风险，不把既有问题全部归为本轮引入。未启动应用、读取真实用户记录、发包、执行测试或联网。已确认指静态数据流、条件、回执或缺少保护有明确依据。疑似指实际后果或触发需要另验。所有复验说明均为建议。

**结论**　建议优先复核 WQ03、WQ10、WQ11 可能引发的非预期执行，随后是 WQ01、WQ02、WQ04 的运行归属、结论与取消。未从源码认定实际发生错误收件。没有将本报告用于关闭 RA-01 至 RA-36 或覆盖原有证据。

**已有保护**　`apps/desktop/src/main/workflow.ts:84-104` 按窗口、根目录、调用号和流程校验取消。`packages/core/src/workflow/v2Runner.ts:153-236,376-391` 将并行分支及重试尝试隔离，完成或取消后才汇合。`apps/desktop/src/renderer/src/execution/debugVerdict.ts:3-10` 对数据驱动用例检查所有行。`packages/core/src/report/console.ts:12-64`、`apps/desktop/src/main/online/execution.ts:118-128` 分别处理敏感字段和代理脚本准入。保留这些边界并用实际收件验证。

## 需要优先确认的执行和存档路径

### WQ03　W9、W11、W6 画布属性校验失败时仍可运行或保存上次有效值

**已确认，工作流设计器共用。** `apps/desktop/src/renderer/src/components/WfControlFields.vue:18-24,38-47,100,198-202,282` 解析延时、字面量及引用路径。失败仅在组件内设置 error，未向外发出错误原文或无效状态。`apps/desktop/src/renderer/src/components/WfPropertyPanel.vue:95-112` 随节点 ID 重新挂载属性控件。`apps/desktop/src/renderer/src/stores/workflowDesign.ts:72-75,233-241,272-292,386-400` 用可序列化的 workflow 判脏、提交和执行。`apps/desktop/src/renderer/src/components/WfDesigner.vue:460-474,1044-1050,1100-1106` 的 inputErrors 只覆盖本次运行输入，不覆盖节点属性错误。`apps/desktop/src/main/session.ts:1903-1915` 和 `apps/desktop/src/main/workflow.ts:24-38` 收到的仍是有效模型或已保存定义。

**复核**　用隔离副本把 07 延时 15000 毫秒清空或改负数并失焦。只改非法值时，观察错误提示、未保存清单和运行按钮。若仍可运行，须以本地合成服务记录核对是否执行上次延时并发出后续健康检查。另在“画布练习”先合法改名，再改非法延时后保存，检查是否保留旧数值。切换节点或项目核原文是否消失。对比 W3 非法流程输入已能阻止运行。

**建议**　按流程、节点和字段保存未解析原文，统一纳入修改、保存、发布、关闭和运行检查，允许显式放弃。防止错误发生时执行上个版本。范围为画布属性，RA-13 的用例请求覆盖另查。

### WQ10　3.2、N5 证据定位只带到用例，行选择器仍是全部行

**已确认定位缺少行传递，业务次数待核。** `apps/desktop/src/renderer/src/components/CaseEvidencePanel.vue:103-104,199-200` 发送完整 evidence.identity。`apps/desktop/src/renderer/src/App.vue:1808-1849` 只把 caseId 和 scope 写入选择，`apps/desktop/src/renderer/src/App.vue:3525-3537` 将相同的两项记入导航。在线 `apps/desktop/src/renderer/src/components/online/OnlineProjectAssets.vue:168-210` 同样只用用例定位。`apps/desktop/src/renderer/src/components/CasePanel.vue:272-274,695-703` 初始及切换后 rowValue 为空，运行时空字符串转 undefined。`packages/core/src/runner/runner.ts:235-239,259-262` 未选行时遍历全组。

**复核**　从失败套件展开第 2 行 beta，点定位，观察行选择器，记录定位本身的零增量。若显示全部行，明确观察点击普通运行是否收到 alpha、beta 两条。另从原证据点“重跑当前行”，`apps/desktop/src/main/testing.ts:174-180` 在数据源未变时应只发 beta。不能把两个入口的结果混用。套件外层行和用例自带数据行还要分开判断。

**建议**　当前数据源和行仍匹配时定位到相同的行。无法确认时显示原行、当前范围并要求重新选择，避免静默扩大执行范围。

### WQ11　3.2 历史首行数据源已移除时，重跑可能退回普通请求

**已确认索引 0 与其他索引处理不一致，实际发送待验。** `apps/desktop/src/renderer/src/components/CaseEvidencePanel.vue:47-64` 对已记录的 rowIndex=0 仍显示“重跑当前行”。`apps/desktop/src/main/testing.ts:124-150` 按当前用例判断可用性，没有检查目标行存在性。`packages/core/src/testing/data.ts:245-253` 对无驱动用例返回不含 sourceKey 的选择。`apps/desktop/src/main/testing.ts:161-179` 在无来源时只拒绝大于 0 的行索引，索引 0 会把 preparedRowIndex 变为 undefined。`packages/core/src/runner/runner.ts:235-239,259-266` 无驱动时仍用一组空行参数执行。`packages/core/src/runner/runner.ts:299-308`、`packages/core/src/report/evidence.ts:430-435,448-457` 还会为普通无数据驱动的请求传内部循环索引 0，容易与真实第 1 行混淆。

**复核**　只用固定回环地址的合成用例。设无驱动时有不同的默认标记，保存两行结果。移除用例级驱动并保存，保留合法可执行的默认请求。在原报告分别检查第 1 和第 2 行重跑。版本变化提醒不能代替“该行已不存在”。核对是否第一行退到默认标记、第二行被拒绝，保存定义不应再变化。对照原本没有数据驱动的普通用例。

**建议**　保存证据时显式区分数据行和普通请求。按行重跑时包括第 1 行在内都要验证驱动与范围，原行不可用时禁止执行。普通请求保留独立的重跑入口。

### WQ01　3.2、3.8 本地重跑文件缺少项目归属凭据，难以从历史回到同一执行

**已确认。** `apps/desktop/src/main/ipc.ts:356-357,510` 的当前桌面路径创建测试控制器时未提供额外存储实现。`apps/desktop/src/main/testing.ts:101-113` 常规套件写入 JSON 后写 scope，并返回 archiveFile。`apps/desktop/src/main/testing.ts:181-186` 重跑仅写 rerun 文件，未传项目，也未写 scope 或回传归档文件名。`apps/desktop/src/main/runs.ts:65-73,134-148` 依赖对应文件生成 archiveProject 和 archiveDigest。`apps/desktop/src/renderer/src/components/LocalRunRecords.vue:62-79,144-175,198-203` 根据身份和摘要恢复详情，缺摘要时后退恢复条件不成立。`apps/desktop/src/renderer/src/stores/run.ts:139-159` 在从归档触发的重跑完成后不替换当前报告。

**复核**　从常规套件重跑第 2 行并检查一次收件，再切任务记录。比较两份 JSON 的配套归属、能否定位、离开后后退及同项目历史可用性。若项目 ID 唯一仍可能显示在列表，不能据此认定报告可定位。另测同工作区同项目 ID 冲突时的旧记录分组。普通套件报告作对照。

**建议**　复用正式归档写入及来源校验，明确报告实际保存结果，回传文件名，并为重跑结果提供独立的打开入口。

### WQ02　W4 分组执行时切环境或离开画布，成功组可被写成失败

**已确认错误分支，建议先用本地延时夹具。** `apps/desktop/src/renderer/src/components/WfDesigner.vue:388-418` 捕获流程版本、环境和组件挂载状态。等待单组结果后若 active() 为假，直接标记 failed 并退出循环，尚未读取真实 verdict 也没有记录 archiveFile。`apps/desktop/src/renderer/src/stores/workflowDesign.ts:407-426` 仍向调用者返回真实结果。`apps/desktop/src/renderer/src/App.vue:4520-4522` 与 `apps/desktop/src/renderer/src/components/ProjectStatusBar.vue:63-66,81` 本地底栏没有使用本地流程的 running 标志。离开画布时组件卸载也会使 active() 为假。`apps/desktop/src/renderer/src/components/WfDesigner.vue:1151-1154` 无 record 的状态按钮不可打开。

**复核**　给无业务请求的 05 临时副本加短延时，记两组，先运行应通过的 alpha。完成前切底栏环境或切测试栏目。比较任务记录、原组标签及单组入口。未启动组应单独注明取消，已执行组保留实际结论。再用不切页和主动停止作对照。

**建议**　区分是否继续下一组、是否向当前视图回写以及已完成组的真实结果。按原组和执行号保存已知结论，缺最终凭据时明确未确认。

### WQ04　3.2、N5 从套件报告重跑后失去取消入口，结果区仍按套件解释

**已确认本地套件页逻辑，显示效果需实测。** `apps/desktop/src/renderer/src/stores/testing.ts:55-64,446-464` 整套运行会设置 runningSuiteId，单行 `apps/desktop/src/renderer/src/stores/testing.ts:469-480` 只设置 running，未填写 runningSuiteId。`apps/desktop/src/renderer/src/components/SuitePanel.vue:47-68,211-214` 以 currentSuiteRunning 控制状态和取消按钮，false 不会回退到 running。`apps/desktop/src/main/testing.ts:196-199` 已有独立的证据取消接口。重跑结束后 `apps/desktop/src/renderer/src/stores/testing.ts:476` 以单次结果覆盖原套件结果，`apps/desktop/src/renderer/src/components/SuitePanel.vue:36-41,293-306` 仍读取 suite.verdict、suite.entries 和原套件计数。普通按行执行 `apps/desktop/src/main/testing.ts:174-180` 是 CollectionRunner 结果，不含套件详情。

**复核**　用有明确延时的单行证据，在套件页直接重跑。检查是否显示运行中、可停止入口和最终真实行数，重跑后有无“未运行”、空条目、旧套件结论被覆盖。对照原套件直接运行、任务记录重跑和正常取消三条路径。

**建议**　给单行重跑独立运行身份和控件，沿用 cancelEvidence。保留原套件摘要，显示所重跑的行、环境与最终结论。

## 其他改进与边界

### WQ05　N1、W12 只读设计器把“查看用例”也设为不可交互

**已确认控件结构，权限范围待实机核对。** `apps/desktop/src/renderer/src/components/WfDesigner.vue:705-723,1273-1288` 给整个属性区域添加 inert。`apps/desktop/src/renderer/src/components/WfPropertyPanel.vue:107-112` 的“查看用例”在该区域内。旁边的只读替代按钮只处理子流程、并行分支和策略引用。已取得读取接口与用例权限的只读成员，即使解析出 boundCase，也无法从该按钮跳转。

**复核与建议**　用可读设计和用例的只读身份，比较鼠标、Tab、报告定位和编辑成员的结果。将只读查看动作独立放到 inert 之外，沿用目标权限检查。导航不应执行流程。

### WQ06　W9 节点搜索未屏蔽中文输入法选词时的回车

**已确认缺少组合输入保护，实际触发依赖平台。** `apps/desktop/src/renderer/src/components/WfDesigner.vue:784-792,851-864,1297-1307` 直接用回车添加首个候选。若组字尚未写入 query，空搜索的首项是请求节点。对照 `apps/desktop/src/renderer/src/components/CommandPalette.vue:76-80` 已排除 isComposing 和键码 229。

**复核与建议**　用系统中文输入法输入“延时”并按回车选词，核对是否误插入请求节点或关闭菜单。仅明确选择后新增，Esc 退出无修改。复用命令面板的组合输入检查。

### WQ07　N11、N12 底栏单项放弃仅核对键和标题，未绑定内容版本

**已确认校验边界，过期确认是否可由实际交互触发待验。** `apps/desktop/src/renderer/src/components/WorkbenchDrafts.vue:12-20,28-45` 保存选中条目，只在 owner 改变时清除。`apps/desktop/src/renderer/src/App.vue:4050-4054` 重新按 key、blocked 和 title 查找当前项后执行当前 discard。`apps/desktop/src/renderer/src/App.vue:3883-3899` 流程节点名可变但工作流标题不变，`apps/desktop/src/renderer/src/App.vue:3965-3980` 同名用例的编辑内容亦可变。更改标题和冲突时有部分保护，不能覆盖同标题的新版内容。

**复核与建议**　在可控的迟到回执或外部刷新场景中先打开“放弃”，再使同对象的可放弃内容改变，检查旧确认是否失效。另查取消及冲突时保留原文。为确认保存对象、代际和内容版本，按 `docs/ui-presentation-guidelines.md:33` 在变化后重新确认。

### WQ08　N9 在同一计划栏目连续后退时，历史位置与实际选中计划可能不一致

**已确认缺少同栏目同步分支，实机复现待核。** `apps/desktop/src/renderer/src/App.vue:3544-3550,3760-3772` 将 scheduleId 作为历史身份，恢复时复制工作台位置，只有任务记录另递增 recordRestore。`apps/desktop/src/renderer/src/components/online/OnlineRunRecordsHost.vue:342` 同一栏目复用计划组件。`apps/desktop/src/renderer/src/components/online/OnlineSchedulesPanel.vue:170-188,199-204,234,288-302` 的自动加载只监听执行上下文和可见性，且仅未选计划时才按保存 ID 查询。显式点击才调用 inspectSchedule。`apps/desktop/src/renderer/src/stores/onlineSchedules.ts:147-168` 实际详情和历史依据 store.selected。`apps/desktop/src/renderer/src/components/online/OnlineSchedulesPanel.vue:386-396,435` 内层历史还有自己的滚动区，保存的是外层列表与详情滚动。

**复核与建议**　同一项目先选计划 A，再选计划 B，直接顶栏后退，比较标题、选中行、打开历史所查计划及目标执行号。再走原 N9 的计划→任务报告→后退，观察内层历史滚动。不要在身份未核实时修改任何计划。应在历史恢复时按选中的真实计划 ID 重新核验并恢复历史选中项。

### WQ09　N10 通知跨页移动后可能把仍可访问的旧通知判为不可用

**已确认按旧页数查找，实机结果待验。** `apps/desktop/src/renderer/src/components/online/OnlineNotificationsPanel.vue:28-34,58-85` 只恢复到先前记下的页数，查无 eventId 即报不可用。`apps/desktop/src/renderer/src/stores/onlineSchedules.ts:173-184` 每页 25 条，新通知可能把原页末记录推到下一页。`apps/desktop/src/renderer/src/components/online/OnlineRunRecordsHost.vue:222-251` 已保存原事件和上下文。

**复核与建议**　利用已有分页通知选择第 25 条，打开执行。在同一工作区后来已有一条新通知时再返回，比较报错与下一页可访问的原 ID。无新事件、已删除事件分别对照。建议按事件身份定位或在有界分页中继续查找，明确区分尚未加载与真正不可用。

### WQ12　N2、N3 工作流历史条目多于可回读的报告快照

**已确认保留上限，属于范围边界。** `apps/desktop/src/renderer/src/stores/navigation.ts:34-57` 保留最多 60 个访问位置，`apps/desktop/src/renderer/src/stores/navigationReports.ts:5-23` 每个工作台位置仅保留两份结果。`apps/desktop/src/renderer/src/App.vue:3653-3658` 在报告被淘汰后拒绝恢复，不会主动从已保存任务记录重读。`apps/desktop/src/renderer/src/components/WfResultDrawer.vue:109-130` 对展开状态另有八份上限。`apps/desktop/src/renderer/src/components/WorkbenchNavigation.vue:20-28` 抽屉打开时会屏蔽全局后退快捷键。

**复核与建议**　依次运行三次，每次都从报告定位到用例以保留报告历史。关闭遮罩后在下拉中查看第一条是否仍可选。核对提示与任务记录能否按同一执行号找回。保留内存上限，可为已淘汰报告增加明确提示和按精确身份只读回查。此项不直接判定原 N2 单次回退失败。

### WQ13　3.1 数据集导入折叠会清空未应用原文

**已确认交互，是否应立即取消需核对口径。** `apps/desktop/src/renderer/src/stores/testing.ts:85-92` 把数据集导入原文计为未保存内容。`apps/desktop/src/renderer/src/components/DatasetPanel.vue:101-106,322-333` 在收起导入区域时调用与显式取消相同的处理，清原文、预览和选定文件。`apps/desktop/src/renderer/src/stores/testing.ts:325-345` 只有应用动作才改动表格，因此收起不会写入正式定义。另见 `apps/desktop/src/renderer/src/components/DatasetPanel.vue:333` 预览单元格无条件将每个值序列化，字符串、对象和数组的实际阅读效果需现场核对。

**复核与建议**　用手输 CSV、导入文件及嵌套 JSON 样例分别预览，收起再展开，核原文、预览、脏标记和已保存行。建议把收起与取消分开，保留明确的清稿操作。预览保留字段类型与原始样例，长对象可提供摘要和展开查看。

## 复验安排

1. 先用隔离数据核 WQ03、WQ10、WQ11。普通运行、直接重跑、定位后运行分别看界面选择与真实收件，失效输入核零增量。
2. 复查分组时切环境、证据重跑停止和新文件归属。记录每次真实运行号及重开摘要，区分测试页、任务记录和调试历史。
3. 补齐只读查看、输入法、通知分页、计划返回、导入折叠和多份报告回读。每项对照保存定义及历史，记录未测和异常，不将本报告作为本地测试、实机或远端 CI 结果。

# 2026 年 12 月工作台改进归档

2026-12-16 补记 `feature/improve-261213` 自 `4f7a391` 后至 `a4a0a75` 的改进，后续专题按各自基线续记至 2027-01-01。按专题列出用户能做什么、为什么这样设计、怎样复核和已知限制。日常操作见[桌面工作台使用指南](../../desktop-workbench-guide.md)。

| 专题 | 可追溯的变更 | 状态 |
| --- | --- | --- |
| [AI 配置、生成、审阅和采用](ai-review-and-adoption/README.md) · [样板](ai-review-and-adoption/samples/README.md) · [逐项清单](ai-review-and-adoption/requirements.md) · [进度](ai-review-and-adoption/evidence.md) | 2027-01-01，基线 `52c1461b` | [实施与分模式复验](ai-review-and-adoption/implementation.md)。含[业务入口与往返](ai-review-and-adoption/navigation.md)、[报告分析](ai-review-and-adoption/reports.md)、[压测编排](ai-review-and-adoption/plans.md)。保留 V7，2027-01-02 补齐[真实生成与采用复验](ai-review-and-adoption/real-model.md)。 |
| [应用设置、项目导航、连接与登录](settings-and-sessions/README.md) · [样板](settings-and-sessions/samples/README.md) · [需求](settings-and-sessions/requirements.md) · [进度](settings-and-sessions/evidence.md) | 2026-12-31，基线 `e740cefd` | [实施和验收](settings-and-sessions/rollout.md) · [实机对照](settings-and-sessions/client-implementation.md)。个人模型管理、项目网络、图标及工具、连接、登录与设备恢复。2027-01-01 核对完毕，231 项、292 条路径，代码至 `3b148df1` |
| [个人 AI 设置与供应商管理](ai-settings-175/README.md) · [范围](ai-settings-175/requirements.md) · [验收](ai-settings-175/evidence.md) | 2026-12-31，基线 `75cdd119` | 首轮 21 项已完成本地核验。后续新样板与补项另列上行 |
| [CI164 后的 SDK、CLI 与 MCP](ci164-automation/README.md) · [覆盖反查](ci164-automation/coverage.md) · [项目隔离和命令示例](ci164-automation/project-scope.md) · [需求](ci164-automation/requirements.md) · [进度](ci164-automation/evidence.md) | 2026-12-25，基线 `0863db7d` | 七批实施和逐项验收完成。47 组、413 个编号、659 条路径，未关闭 0 条。[验收范围与限制](ci164-automation/progress.md#交付复核) |
| [CI163 后五批计划](ci163-collaboration/README.md) · [协作分工](ci163-collaboration/collaboration.md) · [需求](ci163-collaboration/requirements.md) · [进度](ci163-collaboration/evidence.md) | 2026-12-22，基线 `2b341a22` | 2026-12-24 已分批实现并复核 39 组，191 项、295 条路径。[实施与验证](ci163-collaboration/progress.md)。另有[四组后续评估](../../backlog.md#ci163-collaboration-low) |
| [管理台、企业身份与 AI 反查](ci160-governance-ai/follow-up/README.md) · [五批范围](ci160-governance-ai/follow-up/requirements.md) · [逐入口进度](ci160-governance-ai/follow-up/evidence.md) | 2026-12-21，基线 `0dcfdcc4` | 五批待办与[三项低优先级需求](../../backlog.md#governance-ai-low)分别追踪。原六批的结项只覆盖当时清单 |
| [CI160 后管理台、统一身份与 AI](ci160-governance-ai/README.md) · [需求](ci160-governance-ai/requirements.md) · [进度](ci160-governance-ai/evidence.md) | 2026-12-19，基线 `4e8f9390` | 2026-12-20 完成六批本地实施，68 项、108 条适用路径。含契约练习、实机证据与增量验证边界 |
| [CI159 后四轮问题与建议对照](openapi-testing/coverage.md) · [项目资产与请求体交互](openapi-testing/asset-body-editing/README.md) · [逐项需求](openapi-testing/asset-body-editing/requirements.md) · [分模式进度](openapi-testing/asset-body-editing/evidence.md) | 2026-12-19，基线 `ef2abf56` | 本次补登 36 项、75 条路径。与下方三轮合计 114 项、251 条路径。[实施结果与验证边界](openapi-testing/implementation.md) |
| [紧凑 Schema 与响应契约](openapi-testing/schema-responses/README.md) · [逐项需求](openapi-testing/schema-responses/requirements.md) · [分模式进度](openapi-testing/schema-responses/evidence.md) | 2026-12-19，CI159，基线 `ef2abf56` | 按方案 C 实施，26 项、54 条路径已核验。另附[项目资产和请求体复查](openapi-testing/schema-responses/review.md) |
| [请求参数与请求体契约完善](openapi-testing/request-body-constraints/README.md) · [新增需求](openapi-testing/request-body-constraints/requirements.md) · [分模式进度](openapi-testing/request-body-constraints/evidence.md) | 2026-12-19，CI159，基线 `ef2abf56` | P1～P3 已实施并核验。八种请求体对照、四个问题和扩展建议，共新增 36 项、86 条路径。下方路径与查询参数清单另计 |
| [路径参数与查询参数的取值约束](openapi-testing/parameter-constraints/README.md) · [逐项需求](openapi-testing/parameter-constraints/requirements.md) · [分模式进度](openapi-testing/parameter-constraints/evidence.md) | 2026-12-19，CI159，基线 `ef2abf56` | P1 已实施并核验。参数摘要、按类型编辑、越界提示和快捷取值，独立于前轮契约验收 |
| [目录管理及本轮实施计划](directory/README.md) · [排序移动需求](directory/requirements.md) · [验收记录](directory/evidence.md) · [集成结论](directory/verification.md) | 2026-12-18，基线 `d334fa7` | 2026-12-19 四个专题共 132 项、290 条验收路径已核对，限制和增量状态见集成结论 |
| [接口与用例复制](api-copy/README.md) · [逐项需求](api-copy/requirements.md) · [分模式验收](api-copy/evidence.md) | 2026-12-18，基线 `d334fa7` · P1 三项、P2 三项 | 六项方向共 33 项、72 条路径已核对，跨项目仅同工作区或同一在线会话。移动与排序另按目录管理专题验收 |
| [OpenAPI 契约、用例与断言](openapi-testing/README.md) · [逐项需求](openapi-testing/requirements.md) · [分模式验收](openapi-testing/evidence.md) | 2026-12-18，基线 `d334fa7` · [可复核的导入样例](openapi-testing/baseline.openapi.json) | 五项方向已接入，38 项、85 条路径已核对。含生成、响应断言、三版本同步、导出和人工采用 |
| [模块与文件夹设置](container-settings/README.md) · [逐项需求](container-settings/requirements.md) · [验收记录](container-settings/evidence.md) | 2026-12-18，CI154 后，基线 `d334fa7` | 37 项、83 条路径已核对。含双端设置和本地、在线本机、代理执行 |
| [操作文案与确认](#操作文案与确认) | `1990097` | 已实施。保留额外后果、确认对象和作用范围 |
| [压测计划与执行](stress.md) | `5f4040c` 至 `8f4ec2b`、`277cc25`、`3a25cd6` | 已实施。含六页样板、双代理分配、独立负载和订单分阶段实测 |
| [接口调试、设计和控制台](api-console.md) | `9fed2fc` 至 `d43fd1f` | 已实施。分开核对选择、收件、写入、历史与脚本日志 |
| [工作流格式、编排和执行](workflow.md) | `8f9945e` 至 `a6841ac`，回归补充 `166733b` | 已实施。旧格式不再接收，保留原文件 |
| [欠项清单](closure/requirements.md) · [逐项证据](closure/evidence.md) | 2026-12-18，CI152 后，基线 d9d4c75d | 按编号及适用模式分别核对 |
| [测试、环境、设置与主页](testing-quality.md) | 12 月 18 日，基线 `02ba8ad` | 审查结论、六项优先问题、[五批实施与验证](testing-implementation.md)，含隔离实机、独审及工作区写入补验 |
| [运行中心与执行目标](run-center.md) | 12 月 17 日，CI148 后，基线 `af8774d` | 四批改进，跟踪 R1–R10 及分模式复核 |
| [工作流列表与使用位置](workflow.md#工作流列表与使用位置) | 12 月 17 日，基线 `5d9a52fc` | 已实施。附第二版样板、本地与在线实机对照、引用定位及草稿保护记录 |
| [工作流结果与历史报告](workflow-results.md) | `7893856`、`a4a0a75` | 已实施。两张主样板、四张交互状态图、七个场景及后续发现 |
| [增量验证与 CI 复盘](verification.md) | `c448a9c` 至 `a4a0a75` 中的验证改进 | 已实施。区分历史抽查、未执行项与远端任务 |
| [导航和未保存项定稿](../../superpowers/specs/2026-12-16-workbench-navigation-design.md) · [四项优先问题与 22 条路径](navigation-review.md) | 审查基线 `a4a0a75`，首批 `55ec557` | [前两批](navigation-implementation.md) · [12 月 17 日逐项复验](navigation-followup.md)。桌面、管理与阅读导航，按路径区分实测范围与未测边界 |

## 怎样使用记录

- 复核某个功能时先看专题中的操作、版本和实测范围。文中的数值来自当时的合成服务或定向回归。不同批次、模式、独立会话的计数不能拼成单次执行。本文没有重新执行这些测试，也没有给出整版发布结论。
- 本地指本地工作区。在线本机指在线项目由客户端执行，在线代理指在线项目交由获授权的代理执行。相同项目环境不代表相同执行位置。控制端接收任务、代理领取、目标服务收件和报告回看分别核对。
- 视觉样板用于确定布局、层次和交互。图片中的业务数字为示例。后续审查发现的例外单列在对应专题中。已有的「返回运行结果」等旧图仅供历史比对，下一轮跨资源导航以[新定稿](../../superpowers/specs/2026-12-16-workbench-navigation-design.md)为准。
- 版本号可在此分支用 `git show --stat <提交号>` 查询。原始日志、会话、未筛选截图和执行材料留在本机。这里保留脱敏后的复核条件、代表性结果与限制，换工作区也能查阅。

## 操作文案与确认

`1990097` 将客户端和管理台的按钮、菜单与确认操作统一到[页面展示规范](../../ui-presentation-guidelines.md)。当时核对客户端 101 处、管理台 39 处控件和中英文绑定。这个数字指源码检查范围，未逐页实测全部控件。

| 操作 | 设计决定与复核方法 |
| --- | --- |
| 保存与退出 | 标题已说明对象时用「保存」。提交中只禁用对应区域。确认丢弃前能取消，旧确认不能关闭新的编辑对象。已有两次独立桌面验收分别只新增一份接口文件。 |
| 冲突与重试 | 在线文件冲突必须归原接口。切签后迟到的 409 不得覆盖另一接口。修复复验覆盖未提交输入、冲突归属与再次提交。 |
| 撤销、轮换、授权 | 明确操作对象和影响。确认前零写入，防止重复确认。版本或对象改变使原确认失效。压测区分「仅本次运行」与「信任目标并运行」。 |
| 定时任务 | 查看设置不改变启用状态，暂停和重新启用分别由用户操作，重新启用需要确认。 |

后续归档按[项目协作约定](../../../AGENTS.md)随改进更新。现行操作规则见[接口验证约束](../../api-workbench-verification.md)和[增量验证说明](../../affected-verification.md)。

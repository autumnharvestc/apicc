# 从 OpenAPI 契约生成测试用例和断言

2026-12-18 · `feature/improve-261213` · 基线 d334fa7（[CI154](https://github.com/autumnharvestc/apicc/actions/runs/50262932532)） · **2026-12-19 已核对 38 个编号、85 条路径，分模式结果见证据表**

[工作台索引](../README.md) · [需求及验收条件](requirements.md) · [分模式验收记录](evidence.md) · [导入样例](baseline.openapi.json)

2026-12-19 归档复核 · [CI159 后四轮对照](coverage.md) · [项目资产与请求体交互](asset-body-editing/README.md) · [逐项需求](asset-body-editing/requirements.md) · [分模式进度](asset-body-editing/evidence.md)。八组复查问题和表格附带建议已按原编号实施，四份清单的 114 项、251 条路径见[实施与验收](implementation.md)。

2026-12-19 后续 · [紧凑 Schema 与响应契约方案 C](schema-responses/README.md) · [逐项需求](schema-responses/requirements.md) · [项目资产和请求体复查](schema-responses/review.md)。已按方案 C 实施，[分模式验收](schema-responses/evidence.md)。

2026-12-19 后续 P1 · [路径参数与查询参数的取值约束](parameter-constraints/README.md) · [分模式进度](parameter-constraints/evidence.md)。CI159 后单独登记，已实施并核验。前轮 38 项的验收范围保持不变。

2026-12-19 范围补充 · [请求参数与请求体契约完善](request-body-constraints/README.md) · [新增需求](request-body-constraints/requirements.md) · [分模式进度](request-body-constraints/evidence.md)。请求头、Cookie 和八类请求体的操作、传输与回读见[实机核对](request-body-constraints/matrix-verification.md)。此前对非 JSON 正文生成和表单往返的限制按新增清单跟踪，原有记录保留。

目标是让用户设计接口或导入规范后，直接利用已有约束建立可解释、可复现的基础测试。规范更新时，用户能判断哪些用例受影响，保留自己编写的业务逻辑。基础生成和断言在未配置 AI、离线或模型不可用时仍应工作。

## 一、依据与边界

OpenAPI 可以给出参数与正文的结构、允许值、多个具名示例，以及按状态码和媒体类型组织的响应定义。OpenAPI 3.1 的 Schema 以 JSON Schema 2020-12 为基础。参阅 [Parameter Object](https://spec.openapis.org/oas/v3.1.1.html#parameter-object)、[Schema Object](https://spec.openapis.org/oas/v3.1.1.html#schema-object)、[Example Object](https://spec.openapis.org/oas/v3.1.1.html#example-object)、[Responses Object](https://spec.openapis.org/oas/v3.1.1.html#responses-object) 和 [JSON Schema 校验关键字](https://json-schema.org/draft/2020-12/json-schema-validation)。

| 信息来源 | 平台如何使用 | 必须保留的界限 |
| --- | --- | --- |
| 明示契约 | 读取类型、字段是否必需、数值与长度范围、枚举、模式、集合约束及响应结构 | 只对有依据的字段建立规则。未声明的限制不能自行添加 |
| 示例和默认值 | 作为候选输入种子，保留可用的名称、值及归属，校验与约束是否相容 | 示例不保证有效，也不会穷尽取值。默认值不代表必填或服务端实际补值。请求和响应示例同名也不能自动配对 |
| 规则推导 | 得出某个输入对指定约束合法或非法，提供正常、边界和异常候选 | 契约合法不保证业务成功。输入越界也无法单凭这一点断定接口返回 400、422 或某个业务码 |
| 人工确认或已明确绑定的预期 | 将确认的状态码、响应结构和业务判断纳入可执行断言 | 区分契约事实、规则推导、历史观测、AI 建议和人工决定。一次真实响应不能自动成为正确答案 |

OpenAPI 标准没有通用的可执行测试用例对象，也没有自动绑定输入示例与响应预期、断言、前后置脚本、响应提取、变量传递或数据驱动运行的标准测试语义。平台继续使用现有用例、套件、数据集和工作流承载这些内容。第三方 `x-` 扩展可能含有专有定义，互操作性需单独评估。本轮不承诺通用导入或导出任意工具的测试资产，不执行规范内的外来脚本。

## 二、基线复核

2026-12-18 在 Node 22.19.0 下，以同一份 [GET /orders 样例](baseline.openapi.json) 做两次独立的 Core 内存核对。样例的 `quantity` 为必填整数，默认 10，两个具名示例的值为 1、100。`status` 为枚举，`keyword` 有长度和正则限制。声明 200、400 两种响应，没有指定哪个输入对应哪个状态码。

1. 普通导入调用 [openapiImporter.parse](../../../../packages/core/src/import/openapi.ts)，读取首个模块首个接口的请求、响应、用例与诊断。
2. 同步调用 [normalizeSyncSource](../../../../packages/core/src/sync/normalize.ts)，以空身份映射、URL 来源及同一文本作为输入，再用 [decodeContractProjectFiles](../../../../packages/core/src/storage/contractFiles.ts) 重读输出。文件解码问题为 0。没有联网拉取来源、应用项目变更或实际发送接口请求。

| 检查项 | 普通导入 | 同步规范化并解码 |
| --- | --- | --- |
| `quantity` | 整数、必填、默认 10、示例值 1 和 100 | 相同 |
| `status` 和 `keyword` | 前者保留 paid、open，后者只保留字符串类型 | 相同 |
| 响应定义 | 200、400 | 200、400 |
| 丢失约束 | minimum、maximum、minLength、maxLength、pattern | 相同 |
| 诊断及用例 | 5 条 `SCHEMA_KEYWORD_UNSUPPORTED`，0 条用例 | 相同 |

两条入口复用 [OpenAPI 映射](../../../../packages/core/src/import/contractOpenapi.ts)和 [Schema 映射](../../../../packages/core/src/import/schemaMapping.ts)。基线映射能识别一批关键字，但[内部 Schema](../../../../packages/core/src/contract/schemaNode.ts)及转换只保留部分语义。样例证明上述五项会丢失，其他关键字仍需分别验证。既有[规范同步合并](../../../../packages/core/src/sync/mapping.ts)保护目标用例，保留这一原则。零用例仅描述此次导入结果，后续生成仍须由用户选择。

## 三、实施顺序

按[逐项追踪规则](../../../requirements-tracking.md)冻结 38 个编号、85 条分模式路径，按编号关联设计、实施与实测记录。

| 优先级 | 方向 | 需求编号 | 验收路径 |
| --- | --- | --- | ---: |
| P1 | 约束读写与导入同步 | CON-1 至 CON-12 | 24 |
| P1 | 规则生成单接口用例 | CASE-1 至 CASE-12 | 30 |
| P1 | 规则生成响应断言 | ASSERT-1 至 ASSERT-5 | 13 |
| P2 | 规范变化与测试影响 | SYNC-1 至 SYNC-5 | 10 |
| P2 | AI 补充业务场景 | AI-1 至 AI-4 | 8 |

初始[范围摘要](scope.sha256)为 `5b61640b06f64b5689ab2de2353147becd61c0ad7b3f4838e3dd19b1c5e4b759`。后续变更需逐项说明差异，避免调整范围时遗漏原建议。

### 1. P1 · 补齐契约约束

接口设计、普通导入、外部规范同步、存储重读、文档及导出使用一致的约束含义。覆盖路径、查询、请求头、Cookie、请求体、响应体和可复用模型中适用的字段，包括嵌套对象、数组元素和内部引用。

| 维度 | 关键字 | 核对重点 |
| --- | --- | --- |
| 类型与存在性 | `type`、`required`、可空语义 | 参数必填、请求体必填和对象必需属性分别处理。字段缺失、空串、显式 null、零和 false 不混淆 |
| 离散值 | `enum` | 保留真实类型，不把数字、布尔与同文本字符串混为一类 |
| 数值 | `minimum`、`maximum`、`exclusiveMinimum`、`exclusiveMaximum`、`multipleOf` | 分清开闭区间、整数与小数及倍数约束。转换时按源版本解释排他边界 |
| 字符串 | `minLength`、`maxLength`、`pattern` | 长度、字符与模式是否同时满足。复杂模式无法安全处理时提示具体字段 |
| 数组 | `minItems`、`maxItems`、`uniqueItems`、`items` | 数量、重复项与元素自身约束分别验证 |
| 示例和默认值 | `default`、`example`、`examples` | 区分参数、媒体类型、Schema 与示例组件的表示和归属。多个示例不能只留下首个，也不能强制解释成断言 |

沿用[外部规范同步边界](../../../superpowers/specs/2026-11-04-apicc-f7g-external-sync-design.md)和[现有导出入口](../../../../packages/core/src/design/openapi.ts)。分开核对 Swagger 2.0、OpenAPI 3.0、3.1 的适用输入和 3.0、3.1 的导出。无法等价表示、引用不可解或约束矛盾时显示对象、字段路径、原因及影响。不能以解析成功代表无损支持，也不隐式获取外部引用。

### 2. P1 · 确定性生成候选用例

从契约或可用示例构造满足约束的基准请求，再针对目标字段逐项变化。覆盖正常值、合法边界、边界外、缺少必填、错误类型、空值、非法枚举、模式不匹配、数组数量和唯一性。每项能说明字段、来源、生成规则、具体输入和判定依据。相同契约和选项重复生成时结果稳定，能预览、筛选、去重、选择采用和取消。避免无界组合。约束不足或冲突时保留需要补充的信息。

#### 创建订单示例

以下为 JSON 请求体的 Schema 片段，用于后续验收。它与上面复现导入缺陷的 GET 查询参数样例分开，避免把 URL 中的字符串表示当作 JSON 类型。

```yaml
type: object
required: [productId, quantity]
properties:
  productId:
    type: string
    minLength: 1
    maxLength: 32
  quantity:
    type: integer
    minimum: 1
    maximum: 100
    default: 1
  paymentMethod:
    type: string
    enum: [wechat, alipay, bank]
```

[可导入的 POST 样例](orders.openapi.json)将 `productId` 的示例设为 `P-001`，并声明 HTTP 200 的 JSON 回显与 400 无正文两个分支。使用时把本地地址替换为隔离的回显服务地址，在「从契约生成」中搜索 `quantity`，预览这十条输入。按实际运行方案选择允许的响应。

固定 `productId` 为 `P-001`、`paymentMethod` 为 `wechat`，只改变 `quantity`。下表是十个可独立核查的输入，最后一列只判断请求契约。具体业务结果、状态码和响应断言仍须有依据。

| 样例 | 类型 | 实际 JSON 输入 | 契约判断 |
| --- | --- | --- | --- |
| Q01 | 正常值 | `50` | 合法 |
| Q02 | 下界 | `1` | 合法 |
| Q03 | 上界 | `100` | 合法 |
| Q04 | 低于下界 | `0` | 低于最小值 |
| Q05 | 高于上界 | `101` | 超过最大值 |
| Q06 | 负数 | `-1` | 低于最小值 |
| Q07 | 非整数 | `1.5` | 类型不符 |
| Q08 | 错误类型 | `"abc"` | 类型不符 |
| Q09 | 空值 | `null` | 类型不允许 null |
| Q10 | 缺少必填 | 整个对象中省略该键 | 缺少必需属性，不能自动补回默认值 |

十项用于检查生成和真实发送能力，不要求所有接口固定生成十条。负例须能明确保留故意违反的约束，避免被默认值、序列化或类型转换修正。对不能忠实表达的输入，提示限制。用户确认运行仍受原有权限、地址、凭据及安全检查约束。

### 3. P1 · 确定性生成候选断言

复用[断言执行](../../../../packages/core/src/assert/evaluate.ts)和[响应 Schema 选择](../../../../packages/core/src/assert/schemaValue.ts)。先明确本用例允许的响应，再生成状态码、媒体类型、响应结构、必需字段、类型和取值约束检查。多个响应、无正文、未知响应和有歧义的错误分支要能解释如何选择。不得让错误响应仅因符合自身结构便通过成功用例。未确定的业务预期应显式留待确认。

### 4. P2 · 规范变更与用例联动

来源检查或同步预览时，展示约束新增、修改、删除及引用传播影响。按接口、字段和用例定位旧输入、断言与新契约之间的差异。区分可保留、建议更新、人工改动冲突与引用失效。用户可分别采纳或保留，版本变化后重新计算。同步检查不得触发用例运行，不得覆盖人工用例、断言、脚本或数据绑定。

例如上限从 100 改为 50，Q03 的 100 从合法变为越界，Q01 的 50 仍合法且成为新上界，Q05 的 101 仍越界但不再紧邻上界。可建议新增 51，保留人工选择的 101。必须能看清变更原因再决定是否应用。

### 5. P2 · AI 补充业务场景

沿用现有 [AI 建议用例](../../../../packages/core/src/ai/suggest.ts)和[建议断言](../../../../packages/core/src/ai/assertions.ts)。在规则结果之上补充跨字段依赖、业务判断和异常组合。候选标明来源、推断理由、与现有用例的重叠和需人工判断的预期。敏感信息按既有授权与脱敏策略处理。AI 失败、取消或缺少配置不影响前三项能力。

## 四、交付边界

- 本地和在线共用相同的生成、预览、选择、取消和保存逻辑。生成、保存、运行分别触发，预览不写入也不发被测请求。确认保存后进入现有单接口用例与断言，保留草稿、失败恢复及来源往返。界面遵循[页面展示规范](../../../ui-presentation-guidelines.md)。
- 验收按[接口四项证据](../../../api-workbench-verification.md)覆盖本地、在线本机、在线代理。区分合法性判断、目标服务实际响应和最终断言结果。模板、脚本、数据行和已有用例覆盖不得被意外改写。受影响的套件、工作流及压测复用现有执行链路。
- 本专题与[模块及文件夹设置](../container-settings/README.md)分别追踪。后续接入继承配置时，最终生效请求仍须与所选用例一致。现有规范同步的权限、预览、合并与回滚边界继续有效。
- 尚无确认的视觉样板。以下为工作区实现选择，实际画面及三条执行路径仍以分模式记录为准。

## 五、2026-12-18 实施决策

本节接续上面的设计，替代「入口和存储待设计」。原基线复核、五项范围、38 个编号、四证标准和不执行来源脚本的边界不变。

- [Schema](../../../../packages/core/src/contract/schemaNode.ts) 统一使用数值型开区间边界。Swagger 2 和 OpenAPI 3.0 的布尔排他标记与对应数值配对，3.1 的可空类型并入同一字段。请求体必填、参数必填和对象必需属性分别存储。参数与媒体具名样例保留名字及组件来源，和 Schema 示例分开。请求侧组件采用导入时的值快照，响应组件携带操作的状态码。外部引用不抓取，复杂模式受 RE2 范围约束。
- 在「测试 → 单接口用例 → 从契约生成」从已保存定义打开[规则预览](../../../../apps/desktop/src/renderer/src/components/ContractTestPlan.vue)。普通导入和同步均不默认生成用例。按字段或取值筛选，勾选后可改名、选允许的响应、查看正文，再一次保存所选用例。可以单独把响应断言加入当前用例草稿，沿用该用例保存。既有默认请求、别的用例草稿和删除意向不随批量采用写入。在线提交核对原契约和引用，既有用例必须原样保留，冲突后刷新再预览。
- [规则](../../../../packages/core/src/testing/contractPlan.ts) 按契约验证输入，示例不合法时提示，不能求解时请补充示例。单次最多 128 个去重候选，遍历深度 12，构造数组最多 64 个元素，字符串最多 4096 个字符。数组按下标逐项生成候选，保留深度、数量和长度上限。常规生成适用于 HTTP 标量参数与 JSON 正文，模板、凭据、非 JSON 及不能忠实表示的值会提示限制。验证 Q01–Q10 时，给 productId 设置 Schema 示例 P-001，枚举首项为 wechat。
- [响应校验](../../../../packages/core/src/assert/schemaValue.ts) 按用户选择的状态及媒体分支判断，明确无正文的分支单独校验。允许的 400 响应只有符合对应结构才通过功能测试。压测保留原 HTTP 成功口径。无结构定义、匹配有歧义和不支持的 Schema 不能当作通过。
- [同步影响](../../../../packages/core/src/sync/testImpact.ts) 按来源身份和现有引用展开字段。预览以采用全部来源变更为前提。手工输入保留，勾选新边界建议只追加新的输入，不复制脚本、数据绑定和断言。应用时按实际选择重算建议，绑定变更或版本漂移时拒绝旧建议。数组元素影响检查已由后续逐项检查替代。模板或数据驱动等不能可靠推断时需人工复核。
- [AI 入口](../../../../apps/desktop/src/renderer/src/stores/ai.ts) 复用个人配置、权限、外发预览与独立确认。规则列表只在客户端比较重叠，不加入外发报文。AI 建议以当前编辑器草稿为依据，采用后先进入用例草稿。输入相同但断言不同的候选提示重叠，相同输入和行为的重复建议跳过。规则生成不依赖模型。

### 2026-12-18 · 数组用例与同步复验

在 `3895bce2` 上补查数组。旧实现只为第一项生成候选，规范更新后还会把空数组误判成缺失第一项。生成器改为按下标逐项生成，保留字段、行数和数组长度上限。同步预览只比较真实数组项，变更建议指向具体下标，响应断言按对应数组结构识别。定向回归见 [生成](../../../../packages/core/tests/testing/contractPlan.test.ts) 和 [同步](../../../../packages/core/tests/sync/resolve.test.ts)。

已从源码重建 Core、执行与协作运行时，类型检查、两项 Java Schema 及协作指纹检查通过。快速增量 `4fff7143` 的 23 项检查均成功，277 个文件未运行，总状态仍为不完整。此处只记录代码验证，旧桌面包的操作不能证明新数组逻辑已在客户端复验。

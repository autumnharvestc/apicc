# 接口发送与结果追溯

基线 5ca09483。以下用合成项目和运行标识短前缀，完整私有日志只留本机。前 24 行复核同一提交的 CI169 验收包实机记录，后续对照为本轮新增。

## 八种正文 × 三种位置

各次先读界面选择的接口路径和正文类型，再点击发送。服务对每个路径新增一条 POST，返回 200。路径末段均为 3，pageSize 与 X-QA-Header 均为 2，QA-count 为 matched。表中长度是服务实收字节。先后读取整个已保存定义集合，逐文件比较摘要。按唯一接口名、收件顺序、来源和历史 ID 核对，在线回看还核对先前本机记录仍在。该组验证默认请求，不推导对未保存调试草稿的结论。

| 位置 | 选择 | 实收路径 | 字节与标记 | 发送前后定义 | 历史标识前缀与结果 |
| --- | --- | --- | --- | --- | --- |
| 本地 | 01 文本与枚举 · text | /echo/lab-text/3 | 5，text=abcde | 91 份 fe4ddf7315b0 相同 | 220e105d 通过 |
| 本地 | 02 GraphQL 多操作 · graphql | /echo/lab-graphql/3 | 132，qty=4，operation=Search | 91 份 fe4ddf7315b0 相同 | b86e39fa 通过 |
| 本地 | 03 XML 命名空间 · xml | /echo/lab-xml/3 | 83 | 91 份 fe4ddf7315b0 相同 | 73893232 通过 |
| 本地 | 04 二进制文件 · binary | /echo/lab-binary/3 | 3 | 91 份 fe4ddf7315b0 相同 | 7f76101d 通过 |
| 本地 | 05 多部分表单 · multipart | /echo/lab-multipart/3 | 425，amount=3，file=sample | 91 份 fe4ddf7315b0 相同 | 87dfabb0 通过 |
| 本地 | 06 JSON 嵌套订单 · json | /echo/lab-json/3 | 37，qty=3 | 91 份 fe4ddf7315b0 相同 | 5b944946 通过 |
| 本地 | 07 表单 URL 编码 · urlencoded | /echo/lab-urlencoded/3 | 42，amount=3 | 91 份 fe4ddf7315b0 相同 | 0429ab1e 通过 |
| 本地 | 08 无正文 · none | /echo/lab-none/3 | 0 | 91 份 fe4ddf7315b0 相同 | d9e9bf13 通过 |
| 本机 | 01 文本与枚举 · text | /echo/lab-text/3 | 5，text=abcde | 110 份 v1 3d4c8446d3b4 相同 | bffb3c1f 通过 |
| 本机 | 02 GraphQL 多操作 · graphql | /echo/lab-graphql/3 | 132，qty=4，operation=Search | 110 份 v1 3d4c8446d3b4 相同 | 79bf9f74 通过 |
| 本机 | 03 XML 命名空间 · xml | /echo/lab-xml/3 | 83 | 110 份 v1 3d4c8446d3b4 相同 | 8444a1ef 通过 |
| 本机 | 04 二进制文件 · binary | /echo/lab-binary/3 | 3 | 110 份 v1 3d4c8446d3b4 相同 | 0e97bb0b 通过 |
| 本机 | 05 多部分表单 · multipart | /echo/lab-multipart/3 | 425，amount=3，file=sample | 110 份 v1 3d4c8446d3b4 相同 | 50b07198 通过 |
| 本机 | 06 JSON 嵌套订单 · json | /echo/lab-json/3 | 37，qty=3 | 110 份 v1 3d4c8446d3b4 相同 | 44df52d3 通过 |
| 本机 | 07 表单 URL 编码 · urlencoded | /echo/lab-urlencoded/3 | 42，amount=3 | 110 份 v1 3d4c8446d3b4 相同 | 5a0e728d 通过 |
| 本机 | 08 无正文 · none | /echo/lab-none/3 | 0 | 110 份 v1 3d4c8446d3b4 相同 | 2395f96c 通过 |
| 代理 | 01 文本与枚举 · text | /echo/lab-text/3 | 5，text=abcde | 110 份 v1 3d4c8446d3b4 相同 | ecf55177 通过 |
| 代理 | 02 GraphQL 多操作 · graphql | /echo/lab-graphql/3 | 132，qty=4，operation=Search | 110 份 v1 3d4c8446d3b4 相同 | da35c907 通过 |
| 代理 | 03 XML 命名空间 · xml | /echo/lab-xml/3 | 83 | 110 份 v1 3d4c8446d3b4 相同 | 3ae9a123 通过 |
| 代理 | 04 二进制文件 · binary | /echo/lab-binary/3 | 3 | 110 份 v1 3d4c8446d3b4 相同 | 42a4dd96 通过 |
| 代理 | 05 多部分表单 · multipart | /echo/lab-multipart/3 | 425，amount=3，file=sample | 110 份 v1 3d4c8446d3b4 相同 | f013fe76 通过 |
| 代理 | 06 JSON 嵌套订单 · json | /echo/lab-json/3 | 37，qty=3 | 110 份 v1 3d4c8446d3b4 相同 | 3764d561 通过 |
| 代理 | 07 表单 URL 编码 · urlencoded | /echo/lab-urlencoded/3 | 42，amount=3 | 110 份 v1 3d4c8446d3b4 相同 | 0bfcbd20 通过 |
| 代理 | 08 无正文 · none | /echo/lab-none/3 | 0 | 110 份 v1 3d4c8446d3b4 相同 | 1e2c5e41 通过 |

## 保存、覆盖和错误的对照

默认路径为 `/echo/{{item}}`，已保存用例独立覆盖为 `/echo/CASE-ONLY`。全局查询、Cookie、表单值分别为三个 QA 标志。修改高级请求为左大括号后等待校验错误，再从发起任务选择同一用例。结果见 [RA-13](follow-through.md)。此处的无效编辑在测试页输入；本地合法 DRAFT 路径、重复 mark 及载入取消见下文独立对照。在线两处仍需补齐该组操作。

| 位置 | 已保存的执行 | 输入错误后新增 | 保存后定义摘要前缀 | 记录复核 |
| --- | --- | --- | --- | --- |
| 本地 | POST /echo/CASE-ONLY，正文 CASE-ONLY，查询与 Cookie 生效，未覆盖为表单 | 0 | e88e7fb5d561，运行及编辑后均相同 | 0bcd530b，实际 200 预期 201，失败 |
| 本机 | POST /echo/CASE-ONLY，正文 CASE-ONLY，查询与 Cookie 生效，未覆盖为表单 | 1 | v2 8a1edf668e96，运行及编辑后均相同 | 04:08:16 UTC，实际 200 预期 201，失败 |
| 代理 | POST /echo/CASE-ONLY，正文 CASE-ONLY，查询与 Cookie 生效，未覆盖为表单 | 1 | v2 03f6cbe1568e，运行及编辑后均相同 | 04:03:33 UTC，实际 200 预期 201，失败 |

## 历史、脚本和反例

| 路径 | 选择与服务实收 | 已保存定义 | 历史与呈现 |
| --- | --- | --- | --- |
| 本地调试第 1 次 | 脚本与日志 → Console 日志验证，GET /health 新增 1 条，200 | 2096cf5e03db 相同 | ea683584，KIT-1798344699021，开始、调试、结束同序，模拟口令已遮蔽 |
| 本地调试第 2 次 | 脚本与日志 → Console 日志验证，GET /health 新增 1 条，200 | 2096cf5e03db 相同 | 64471ce2，KIT-1798344713838，开始、调试、结束同序，模拟口令已遮蔽 |
| 在线调试第 1 次 | 脚本与日志 → Console 日志验证，GET /health 新增 1 条，200 | v1 784969a4a0f3 相同 | 34d0fe19，KIT-1798344918400，开始、调试、结束同序，模拟口令已遮蔽 |
| 改选未批准代理 | 同接口同版本，新增 0 条 | v1 784969a4a0f3 相同 | 明示未获批准，本机 200 标为上次结果。尚未单独核实拒绝后历史列表总数 |

本地第二次发送后重新选择第一条，恢复第一组日志编号。在线从列表点选后抽屉关闭，历史显示在响应区。以上是接口调试入口，脚本挂在模块级。未据此认定从指定用例运行、跨进程重启或任意敏感格式均达标。

本地历史筛选清空和恢复草稿见 [RA-15](follow-through.md)。压测执行中重定向、模块关签后的实际发包及报告边界见 [RA-01、RA-02](findings.md)。这两项没有用界面结论替代服务实收。

## 同一份编辑器中对照默认、草稿、用例和主动发送

本轮本地打包客户端，选择“订单接口 → 调试回显”和“本机验证”。起始定义 `/echo/{{item}}`。先检查“发送前预览”显示的 POST、回环目标、位置和变量来源。将两个同名查询参数在地址里按序录入并切至查询页，校验实际发出的顺序。

| 操作 | 编辑器当前路径 | 服务收件变化 | 历史变化 |
| --- | --- | --- | --- |
| 预览后关闭 | 默认模板 | 0 | 随后第一次主动发送才看到 1 条 |
| 发送默认定义 | `/echo/{{item}}` | 0 → 1，POST /echo/alpha 200 | 新增 c401a6ac |
| 只改草稿并发送 | `/echo/DRAFT-169` | 1 → 2，POST /echo/DRAFT-169 200，`mark=first&mark=second` | 新增 a2882e87 |
| 在“关联用例”运行已保存覆盖 | `/echo/DRAFT-169` 保留 | 2 → 3，POST /echo/CASE-ONLY 200，正文 CASE-ONLY | 新增 5a687711，期望 201，按断言失败 |
| 载入时先选保留，再确认覆盖 | 首次保留 DRAFT-169，确认后为 CASE-ONLY | 仍 3 | 三条原标识完全一致 |
| 主动点击发送 | `/echo/CASE-ONLY` | 3 → 4，同路径及正文 | 新增 6b7284ec，标为调试请求 |
| 改为 SAVED-169 并保存 | `/echo/SAVED-169` | 仍 4 | 四条原标识完全一致 |

预览、默认、草稿、用例、确认载入及普通发送各阶段重新读取 91 份定义，逐文件与首次相同。显式保存才改变目标接口的 `api.yaml`，本场集合摘要从 `cb911545ab08` 变为 `ae2b76c9509a`。该组取证止于保存后回看。下一步的驱动使用了错误的标签关闭选择器，另起隔离副本验证重新打开。不要将两个副本拼成一条历史。

### 独立重开和调试历史

新场从相同的默认模板开始，**只改路径**为 `/echo/SAVED-169` 并点击保存。此时服务收件 0、调试历史 0。91 份 YAML 只有目标 `api.yaml` 变化，集合摘要 `ab1c0bab2fd7` → `55babd0f5481`。关闭接口页签再打开，编辑框和实际保存文件都是 SAVED-169，关联用例预览仍为 CASE-ONLY。点击发送后仅一条 POST /echo/SAVED-169，200，历史 `6562c40c`。

在调试历史选中该条恢复，得到一个自由请求，地址为 `{{fixtureOrigin}}/echo/SAVED-169`。再次打开历史，唯一记录仍为 `6562c40c`，服务累计 1 条，91 份文件与保存时相同。说明恢复本身不发包、不新建历史、不改原接口。RA-15 清除查找条件的问题依然独立存在。

### 地址错误、取消关闭与另存为正式接口

再起一场，在调试回显旁新增自由请求，依次输入回环地址加 `/echo/../unexpected` 和 `/echo/draft#fragment`。前者提示修正地址，后者要求移除片段。两个发送控件均显示 `aria-disabled=true`，实际点击未发出请求。两次保存均禁用。放弃并关闭后回到原接口 `/echo/{{item}}`。历史仍为空，原 91 份定义逐个相同。

在同场再开自由请求 A、B，分别填入不同地址。关闭 B 先取消，B 仍是 `/echo/freeB`。再确认放弃，只剩下 A 和原接口。选订单接口模块，把 A 存为“临时保存验收”，页签变为正式接口，路径 `/echo/freeA`。直接重读目录，只有一份该名称的 `api.yaml`，地址一致。总计从 91 份变为 94 份，新增接口、基础用例和索引，所属模块清单也有更新。保存后无服务收件，调试历史为空。

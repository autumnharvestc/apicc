# 项目资产与请求体交互分模式验收

2026-12-19 · CI159 · 基线 ef2abf56 · [需求及验收条件](requirements.md) · [改进前的实测与风险](../schema-responses/review.md) · [核对范围](README.md)

现状复现保留在原复查页。以下只登记改进结果，实际操作按同一场景的选择、收件、定义和历史填写，注明版本、运行方式与限制。只查过代码的风险不当作已复现的故障。

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| ASSET-01 | 本地 | 待实施 | — | — | — | 添加会直接写入默认资产 |
| ASSET-01 | 在线 | 待实施 | — | — | — | 添加会直接写入默认资产 |
| ASSETFLOW-1 | 本地 | 待实施 | — | — | — | 列表仍沿用保存前名称 |
| ASSETFLOW-1 | 在线 | 待实施 | — | — | — | 列表仍沿用保存前名称 |
| ASSETFLOW-2 | 本地 | 待实施 | — | — | — | 待区分首次保存和更新 |
| ASSETFLOW-2 | 在线 | 待实施 | — | — | — | 待区分首次保存和更新 |
| ASSETFLOW-3 | 本地 | 待实施 | — | — | — | 待补新建退出路径 |
| ASSETFLOW-3 | 在线 | 待实施 | — | — | — | 待补新建退出路径 |
| ASSET-02 | 本地 | 待实施 | — | — | — | 在线关窗放弃与本地保留行为不同 |
| ASSET-02 | 在线 | 待实施 | — | — | — | 在线关窗放弃与本地保留行为不同 |
| ASSETFLOW-4 | 本地 | 待实施 | — | — | — | 有效草稿缺少单项放弃入口 |
| ASSETFLOW-4 | 在线 | 待实施 | — | — | — | 有效草稿缺少单项放弃入口 |
| ASSETFLOW-5 | 本地 | 待实施 | — | — | — | 待区分关弹窗、切项目和关闭项目 |
| ASSETFLOW-5 | 在线 | 待实施 | — | — | — | 待区分关弹窗、切项目和关闭项目 |
| ASSET-03 | 本地 | 待实施 | — | — | — | 删除位于长表单末尾 |
| ASSET-03 | 在线 | 待实施 | — | — | — | 删除位于长表单末尾 |
| ASSETFLOW-6 | 本地 | 待实施 | — | — | — | 阻止删除的反馈仍使用内部标识和路径 |
| ASSETFLOW-6 | 在线 | 待实施 | — | — | — | 阻止删除的反馈仍使用内部标识和路径 |
| ASSET-04 | 本地 | 待实施 | — | — | — | 缺少搜索及组件分类筛选 |
| ASSET-04 | 在线 | 待实施 | — | — | — | 缺少搜索及组件分类筛选 |
| ASSETFLOW-7 | 本地 | 待实施 | — | — | — | 引用摘要缺少完整往返路径 |
| ASSETFLOW-7 | 在线 | 待实施 | — | — | — | 引用摘要缺少完整往返路径 |
| ASSETFLOW-8 | 本地 | 待实施 | — | — | — | 待验证窄窗和焦点恢复 |
| ASSETFLOW-8 | 在线 | 待实施 | — | — | — | 待验证窄窗和焦点恢复 |
| ASSETUI-1 | 本地 | 待实施 | — | — | — | 基线可见 435 px，结构高 5905 px |
| ASSETUI-1 | 在线 | 待实施 | — | — | — | 基线可见 435 px，结构高 5905 px |
| ASSETUI-2 | 本地 | 待实施 | — | — | — | 五属性结构高 3186 px，需区分两套信息 |
| ASSETUI-2 | 在线 | 待实施 | — | — | — | 五属性结构高 3186 px，需区分两套信息 |
| ASSETUI-3 | 本地 | 待实施 | — | — | — | 组件内单个示例也无删除入口 |
| ASSETUI-3 | 在线 | 待实施 | — | — | — | 组件内单个示例也无删除入口 |
| ASSETUI-4 | 本地 | 待实施 | — | — | — | 认证字段、引用与凭据操作堆叠，切换需复验 |
| ASSETUI-4 | 在线 | 待实施 | — | — | — | 认证字段、引用与凭据操作堆叠，切换需复验 |
| ASSETUI-5 | 本地 | 待实施 | — | — | — | 待消除名称歧义并保留原校验行为 |
| ASSETUI-5 | 在线 | 待实施 | — | — | — | 待消除名称歧义并保留原校验行为 |
| BODYUX-01 | 本地 | 部分 | ef2abf56 → B1 正文及分段独立草稿 | bodyDrafts、OnlineApiEditor | — | 待共同编辑器联查错误定位、保存与三路径实机 |
| BODYUX-01 | 在线 | 部分 | ef2abf56 → B1 正文及分段独立草稿 | bodyDrafts、OnlineApiEditor | — | 待共同编辑器联查错误定位、保存与三路径实机 |
| BODYDRAFT-1 | 本地 | 部分 | ef2abf56 → B1 正文及分段独立草稿 | bodyDrafts、OnlineApiEditor | — | 待共同编辑器联查错误定位、保存与三路径实机 |
| BODYDRAFT-1 | 在线 | 部分 | ef2abf56 → B1 正文及分段独立草稿 | bodyDrafts、OnlineApiEditor | — | 待共同编辑器联查错误定位、保存与三路径实机 |
| BODYDRAFT-2 | 本地 | 部分 | ef2abf56 → B1 正文及分段独立草稿 | bodyDrafts、OnlineApiEditor | — | 待共同编辑器联查错误定位、保存与三路径实机 |
| BODYDRAFT-2 | 在线 | 部分 | ef2abf56 → B1 正文及分段独立草稿 | bodyDrafts、OnlineApiEditor | — | 待共同编辑器联查错误定位、保存与三路径实机 |
| BODYDRAFT-3 | 本地 | 部分 | ef2abf56 → B1 正文及分段独立草稿 | bodyDrafts、OnlineApiEditor | — | 待共同编辑器联查错误定位、保存与三路径实机 |
| BODYDRAFT-3 | 在线 | 部分 | ef2abf56 → B1 正文及分段独立草稿 | bodyDrafts、OnlineApiEditor | — | 待共同编辑器联查错误定位、保存与三路径实机 |
| BODYDRAFT-4 | 本地 | 部分 | ef2abf56 → B1 正文及分段独立草稿 | bodyDrafts、OnlineApiEditor | — | 待共同编辑器联查错误定位、保存与三路径实机 |
| BODYDRAFT-4 | 在线 | 部分 | ef2abf56 → B1 正文及分段独立草稿 | bodyDrafts、OnlineApiEditor | — | 待共同编辑器联查错误定位、保存与三路径实机 |
| BODYDRAFT-5 | 本地 | 部分 | ef2abf56 → B1 正文及分段独立草稿 | bodyDrafts、OnlineApiEditor | — | 待共同编辑器联查错误定位、保存与三路径实机 |
| BODYDRAFT-5 | 本机 | 部分 | ef2abf56 → B1 正文及分段独立草稿 | bodyDrafts、OnlineApiEditor | — | 待共同编辑器联查错误定位、保存与三路径实机 |
| BODYDRAFT-5 | 代理 | 部分 | ef2abf56 → B1 正文及分段独立草稿 | bodyDrafts、OnlineApiEditor | — | 待共同编辑器联查错误定位、保存与三路径实机 |
| BODYDRAFT-6 | 本地 | 部分 | ef2abf56 → B1 正文及分段独立草稿 | bodyDrafts、OnlineApiEditor | — | 待共同编辑器联查错误定位、保存与三路径实机 |
| BODYDRAFT-6 | 在线 | 部分 | ef2abf56 → B1 正文及分段独立草稿 | bodyDrafts、OnlineApiEditor | — | 待共同编辑器联查错误定位、保存与三路径实机 |
| BODYUX-02 | 本地 | 部分 | ef2abf56 → B1 按正文类型应用与撤回 | bodyDrafts、OnlineApiEditor | — | 待核对传输字节、落盘与历史 |
| BODYUX-02 | 在线 | 部分 | ef2abf56 → B1 按正文类型应用与撤回 | bodyDrafts、OnlineApiEditor | — | 待核对传输字节、落盘与历史 |
| BODYEXP-1 | 本地 | 部分 | ef2abf56 → B1 按正文类型应用与撤回 | bodyDrafts、OnlineApiEditor | — | 待核对传输字节、落盘与历史 |
| BODYEXP-1 | 在线 | 部分 | ef2abf56 → B1 按正文类型应用与撤回 | bodyDrafts、OnlineApiEditor | — | 待核对传输字节、落盘与历史 |
| BODYEXP-2 | 本地 | 部分 | ef2abf56 → B1 按正文类型应用与撤回 | bodyDrafts、OnlineApiEditor | — | 待核对传输字节、落盘与历史 |
| BODYEXP-2 | 本机 | 部分 | ef2abf56 → B1 按正文类型应用与撤回 | bodyDrafts、OnlineApiEditor | — | 待核对传输字节、落盘与历史 |
| BODYEXP-2 | 代理 | 部分 | ef2abf56 → B1 按正文类型应用与撤回 | bodyDrafts、OnlineApiEditor | — | 待核对传输字节、落盘与历史 |
| BODYUX-03 | 本地 | 待实施 | — | — | — | 本地分段按钮和在线下拉的操作不一致 |
| BODYUX-03 | 在线 | 待实施 | — | — | — | 本地分段按钮和在线下拉的操作不一致 |
| BODYUI-1 | 本地 | 待实施 | — | — | — | 基线十行本地 1068 px、在线 374 px |
| BODYUI-1 | 在线 | 待实施 | — | — | — | 基线十行本地 1068 px、在线 374 px |
| BODYUI-2 | 本地 | 待实施 | — | — | — | 基线十行本地 1278 px、在线 455 px |
| BODYUI-2 | 在线 | 待实施 | — | — | — | 基线十行本地 1278 px、在线 455 px |
| BODYUI-3 | 本地 | 待实施 | — | — | — | 本地三个空白控件用途不明 |
| BODYUI-3 | 在线 | 待实施 | — | — | — | 本地三个空白控件用途不明 |
| BODYUI-4 | 本地 | 待实施 | — | — | — | 十属性结构高 5525 px，正文查改困难 |
| BODYUI-4 | 在线 | 待实施 | — | — | — | 十属性结构高 5525 px，正文查改困难 |
| BODYUI-5 | 本地 | 待实施 | — | — | — | 普通文本可展开整套对象结构 |
| BODYUI-5 | 在线 | 待实施 | — | — | — | 普通文本可展开整套对象结构 |
| BODYUX-04 | 本地 | 待实施 | — | — | — | 缺少独立清除入口，摘要失配风险待实测 |
| BODYUX-04 | 在线 | 待实施 | — | — | — | 缺少独立清除入口，摘要失配风险待实测 |
| BODYFILE-1 | 本地 | 待实施 | — | — | — | 摘要复用为代码风险，先复现再核验 |
| BODYFILE-1 | 在线 | 待实施 | — | — | — | 摘要复用为代码风险，先复现再核验 |
| BODYFILE-2 | 本地 | 待实施 | — | — | — | 真实选择与代理材料路径待验证 |
| BODYFILE-2 | 本机 | 待实施 | — | — | — | 真实选择与代理材料路径待验证 |
| BODYFILE-2 | 代理 | 待实施 | — | — | — | 真实选择与代理材料路径待验证 |

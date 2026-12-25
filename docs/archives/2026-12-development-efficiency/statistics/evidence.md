# 统计补项实施证据

2026-12-25 · 基线 5db6d367 · [S23](../assessment.md) 补充原 [ME-01 至 ME-13、CP、OB](../requirements.md)。保留原冻结范围。六条约束中摘要与明细、开关与故障分别验证。 见[范围](requirements.md)。

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| LC-01 | 工具 | 已验 | 5db6d367 → B6 metrics-store 与 receipts.delivery | affected-metrics、affected-delivery，Windows 与 Linux 隔离复核 | 入口=本地计算；边界=纯本机聚合；自动路径只读取同次已核对内存记录并写摘要，不访问模型 | — |
| LC-02 | 工具 | 已验 | 5db6d367 → B6 metrics-store 与 receipts.delivery | affected-metrics、affected-delivery，Windows 与 Linux 隔离复核 | 入口=验证和分工；边界=关闭和开启对照；同一隔离交付返回一致，不改变测试清单、命令或进程，不启动代理 | — |
| LC-03 | 工具 | 已验 | 5db6d367 → B6 metrics-store 与 receipts.delivery | affected-metrics、affected-delivery，Windows 与 Linux 隔离复核 | 入口=过程记录；边界=复用原有事实；直接复盘已有 b1660977，实际小数排队时长可读。缺字段不补录，无新增轮询 | — |
| LC-04 | 工具 | 已验 | 5db6d367 → B6 metrics-store 与 receipts.delivery | affected-metrics、affected-delivery，Windows 与 Linux 隔离复核 | 入口=输入边界；边界=只读明示输入；拒绝路径、链接、未知字段和超限，未遍历会话及账户 | — |
| LC-05 | 工具 | 已验 | 5db6d367 → B6 metrics-store 与 receipts.delivery | affected-metrics、affected-delivery，Windows 与 Linux 隔离复核 | 入口=交付摘要；边界=按项目与稳定轮次独占；四进程同时提交仅 1 份，3 个重复。失败后保留占位，不以分支或运行号重新计 | — |
| LC-06 | 工具 | 已验 | 5db6d367 → B6 metrics-store 与 receipts.delivery | affected-metrics、affected-delivery，Windows 与 Linux 隔离复核 | 入口=详细复盘；边界=显式详情；仅 --detail 读授权输入，交付摘要无用量明细及输入标记 | — |
| LC-07 | 工具 | 已验 | 5db6d367 → B6 metrics-store 与 receipts.delivery | affected-metrics、affected-delivery，Windows 与 Linux 隔离复核 | 入口=独立关闭；边界=独立关闭；off、0、false 关闭，关闭时不产生统计材料，现有交付返回与开启一致 | — |
| LC-08 | 工具 | 已验 | 5db6d367 → B6 metrics-store 与 receipts.delivery | affected-metrics、affected-delivery，Windows 与 Linux 隔离复核 | 入口=失败隔离；边界=失败隔离；写入点为普通文件时交付结果仍相同，损坏或过大材料只使显式详情失败，原凭证不变 | — |

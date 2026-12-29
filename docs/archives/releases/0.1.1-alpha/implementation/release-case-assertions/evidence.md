# 单接口断言结果实测

2026-12-29 · 基线 74debf00 · [原冻结范围](../../freeze/requirements.md) · [实施记录](../README.md) · [验收条件](requirements.md)

| 编号 | 模式 | 状态 | 实现与版本 | 定向验证 | 实机或命令证据 | 限制或未完成原因 |
| --- | --- | --- | --- | --- | --- | --- |
| EX5-46 | 本地 | 已验 | 74debf00 → 2fdae7ed | C2 EHjkHY Windows 实包测试页四项，核对状态、行差异与历史 | 入口=测试页单接口用例运行；边界=双通过、首行失败、末行失败与单行；选择=row-current、first-fail、last-fail、row-ok；收件=前 3 次各 GET /items/alpha 与 /items/beta，单行只收到 alpha，共 7 次；定义=ec82cfc0 前后一致，成功断言不重复携带取值或报文；历史=46210321、d49388c0、2935ee3f、6b4b1b1a 分别通过、第一行 alpha≠beta、第二行 beta≠alpha 和单行通过 | 同一回执的界面、实际收件、已保存资产和历史逐项核对，见 distribution-c2.md |
| EX5-46 | 本机 | 已验 | 74debf00 → 2fdae7ed | C2a yumtdg Windows 实包测试页四项，核对状态、行差异与历史 | 入口=测试页单接口用例运行；边界=双通过、首行失败、末行失败与单行；选择=row-current、first-fail、last-fail、row-ok；收件=前 3 次各 GET /items/alpha 与 /items/beta，单行只收到 alpha，共 7 次；定义=ec82cfc0 前后一致，成功断言不重复携带取值或报文；历史=3ab2dcfd、a9a5c40e、1bd14d0a、07d3a0c3 分别通过、第一行 alpha≠beta、第二行 beta≠alpha 和单行通过 | 同一回执的界面、实际收件、已保存资产和历史逐项核对，见 distribution-c2.md |
| EX5-46 | 代理 | 已验 | 74debf00 → 2fdae7ed / 0ac8a6f5 | C2a UMeeYX Windows 实包测试页四项，核对状态、行差异与历史 | 入口=测试页单接口用例运行；边界=双通过、首行失败、末行失败与单行；选择=row-current、first-fail、last-fail、row-ok；收件=前 3 次各 GET /items/alpha 与 /items/beta，单行只收到 alpha，共 7 次；定义=ec82cfc0 前后一致，成功断言不重复携带取值或报文；历史=51fbc2ce、2fef7bc8、0e376563、f1df30cc 分别通过、第一行 alpha≠beta、第二行 beta≠alpha 和单行通过 | 同一回执的界面、实际收件、已保存资产和历史逐项核对，见 distribution-c2.md |
| EX5-47 | 本地 | 已验 | 74debf00 → 2fdae7ed | CasePanel 八项受限证据回归及实包 EHjkHY | 入口=单接口用例断言明细；边界=断言标识截断、省略、重复、缺行、错误归属与旧记录；缺少证据不显示通过，已知失败优先，取消或过期清空明细。实包双通过和两种相反失败各自展示正确行 | 受限记录由共享组件用例注入。实包核对真实输出，未对实包历史造假 |
| EX5-47 | 在线 | 已验 | 74debf00 → 2fdae7ed | CasePanel 八项受限证据回归及实包 yumtdg | 入口=单接口用例断言明细；边界=断言标识截断、省略、重复、缺行、错误归属与旧记录；缺少证据不显示通过，已知失败优先，取消或过期清空明细。实包双通过和两种相反失败各自展示正确行 | 受限记录由共享组件用例注入。实包核对真实输出，未对实包历史造假 |

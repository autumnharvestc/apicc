# 整改验证记录

## 地址输入

`App.test.ts` 的完整 URL 用例增加逐字输入 `http://a` 等序列。原实现实际得到 `http://a/`，改变输入框原文。修正后输入原文保持，重复查询参数仍能按顺序发送，修改查询参数仍正确重建地址。

定向命令 `pnpm -C apps/desktop exec vitest run tests/renderer/App.test.ts -t '当前项目可打开 free 请求签|无效 Free URL' --maxWorkers=1`，2 项通过，其他项跳过。提交 `3bab760`。

## 项目资产与工作区锁

发现模型和组件四个写入入口缺少统一刷新协调及结构化磁盘错误，界面直接暴露 Electron 英文异常。真实磁盘测试先持有排他锁，复现错误，再验证写入失败不改变锁内容和磁盘数据。测试持有者正常释放后，显式刷新并重试，模型、组件修改及创建可以保存重开。

本次没有证明用户现场存在必然的嵌套加锁，也没有证据认定现场锁是残留锁。修复保留排他写入机制，补齐刷新协调、可读错误、草稿保留和刷新重试入口。

6 个受影响文件共 50 项通过，覆盖 main/project-assets-recovery、workspace-refresh、contract-assets、renderer/projectAssetsRecovery、ipc-plain-args、stores/assets。普通 TypeScript 通过。最终 Vue 检查随联验执行。

## 验证范围

以上记录为定向验证。最终构建、双端实机及全流程验证仍按计划推进，状态以 audit.md 为准。

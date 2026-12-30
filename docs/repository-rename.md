# GitHub 同仓改名与交付基线

2026-12-29 · 基线 `92b35739` · R5-1、R5-2。本说明补充[双基线约定](affected-verification.md#开发与交付双基线)。仅在维护者已决定把 `autumnharvestc/apicc` 改为 `autumnharvestc/apitern` 时使用。脚本只核实身份并更新本地交付记录，仓库更名和远端地址变更由维护者执行。

## 更名前

1. 对每个已有交付基线的工作分支，在对应的完整检出中执行 `node scripts/affected-baseline.mjs --sync`。核对 `project`、`repoId`、`workflow`、`branch`、`source`、`run`、`attempt` 和 `sha`。没有可信记录时先处理原因。
2. 停止同仓并发交付，备份 `git rev-parse --git-common-dir` 所在目录下的 `local/affected/lineage` 和各工作树的 `local/affected`。保留原失败日志和报告，备份仅存于受控本机。不要删除交付记录来绕过名称不匹配。
3. 核对 `git remote get-url --all origin` 和 `git remote get-url --push --all origin`。读写各有一个且地址相同。保留原 HTTPS 或 SSH 地址以便恢复。不得将令牌放进 URL、命令参数或日志。

## 维护者完成同仓改名后

先在 GitHub 核实仍为同一所有者和同一数字仓库 ID，工作流仍是原来的 CI。HTTPS 检出可执行以下命令，SSH 检出将地址换成 `git@github.com:autumnharvestc/apitern.git`。同一 Git 公共目录的工作树共用远端配置，切换一次即可。有独立 push URL 时同步核对并更新。

```powershell
git remote set-url origin https://github.com/autumnharvestc/apitern.git
git remote get-url --all origin
git remote get-url --push --all origin
node scripts/affected-baseline.mjs --sync --rename
if ($LASTEXITCODE) { throw '未核实同仓改名，暂停交付' }
node scripts/affected-baseline.mjs
```

对仍保存旧名的分支逐一执行带 `--rename` 的核实，再恢复普通 `--sync`。真正没有旧记录的新分支按原规则首次同步。只有旧地址返回指向同一数字仓库或目标全名的 GitHub API 永久重定向、当前仓库与 CI 身份一致、原成功推送及全部作业可复核，才允许迁移。旧地址被占用、未授权、网络失败、作业缺失、检出或失败记录变化时保持原记录并排查。

按原规则选择最近可信的同分支成功推送。尚无此类推送的分支继续使用已核实的原 `main` 起点。复核原区间失败标记和追加用例，按[交付增量流程](affected-verification.md#开发与交付双基线)重新执行预览与实跑。旧名的交付报告不能直接复用作新名的交付证明。

身份核实通过后，在当前公开文档中更新 [README](../README.md) 的仓库链接和 `git clone` 示例，确认 HTTPS 与 SSH 地址均指向同一仓库。保留迁移校验所需的旧名常量及历史档案中的原始地址。

## 回退

回退成功后将当前公开文档的仓库链接和克隆示例恢复为已核实的地址。若 GitHub 未更名且本地记录未迁移，将 origin 恢复为原地址后重新 `--sync`。若维护者已把同一仓库从新名改回原名，先确认原地址仍归同一仓库，再恢复 origin 的读写地址。对已迁移分支执行 `node scripts/affected-baseline.mjs --sync --rollback-rename`。回退仍检查两个地址、仓库和 CI 身份、提交可达性、作业及失败记录。不能通过回退降低成功运行号或覆盖复验要求。核实失败时保留现场，暂停交付。

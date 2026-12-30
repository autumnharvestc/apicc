# 合成验收包脚本

适用 0.1.1-alpha 候选。脚本依赖当前候选构建的便携 CLI、SDK 与本场提供的合成资源，只用于隔离验收。仓库不保存会话、凭据、镜像或用户工作区。

## 装配

先按下节生成独立的验收包目录，再装入匹配本次候选的便携工具、依赖和夹具。按相对路径复制本目录 `cli-portable/` 下的全部脚本至验收包，`wire-online.mjs` 会生成参数完全一致的 `apitern-cli.cmd` 和兼容入口 `apicc-cli.cmd`。两个文件都只调用本场 `cli-portable/cli-launch.mjs`，不要用仓库外的旧启动器覆盖。将经过复核的 CLI 隔离启动脚本和外层 CMD 通过 `renameKitEntry` 更新引用，确保它们使用 `ApiTern-Desktop.exe`、`@apitern/core` 和新工作区文件名。核对 [requiredKitFiles](verify-files.mjs) 中的候选版本、两个项目、夹具和各端入口。所有文件装入后再由验收包构建流程生成文件清单。常规、短会话、双代理、远程工具四个在线入口均须保留，分别核对 `start-online.cmd`、`start-online-session.cmd`、`start-online-fleet.cmd` 和 `start-online-remote.cmd`。不要将会话、缓存和临时输出放进交付目录。合成模板仅随验收包分发，产品安装包仍不收录这些样本。

## 生成和复核工作区模板

在仓库根目录使用 Node.js 22.19.0。保留原始 CI169 模板。若契约练习尚未升级，先用已构建的同版 Core 生成独立副本。已有通过契约练习核对的模板可直接作为第二步的最后一个参数。

```powershell
node scripts/ci160-contract-practice.mjs "原包/workspace-template" "临时目录/契约练习模板"
node scripts/acceptance/wire-online.mjs "受审合成脚本源目录" "新包目录" "临时目录/契约练习模板"
node scripts/ci160-contract-practice.mjs --check "新包目录/workspace-template"
node scripts/acceptance/workspace-template.mjs --verify "新包目录/workspace-template"
```

每步须以退出码 0 结束。装配器在新包内生成 `workspace-template` 和只读核对入口，后续复制其他资源时须排除这两项。单独演练升级可用 `node scripts/acceptance/workspace-template.mjs --upgrade "已审模板" "新模板"`，目标必须在源目录之外，父目录已存在、目标尚不存在。仅支持已审核的合成模板，关键样本或索引不符时先核对来源。核对不修复文件。生成清单前用同版 CLI 再执行 `validate workspace-template`，封存后按下文核对清单和新包实物。

本地和在线本机各从全新会话进入「测试 → 单接口用例 → 数据驱动查询」，不编辑定义、不补绑。先确认「两个数据行」仅有 `item` 列，顺序为 alpha、beta，再选全部行。对照每次的界面目标、模拟服务两次 GET 收件、保存定义和同一运行编号下的逐行结果。每次依次收到 `/items/alpha`、`/items/beta`，响应均为 200。

| A5 用例 | 预期值 | 两行结果 | 整体 |
| --- | --- | --- | --- |
| 按当前数据行断言 | 各行自己的 item | 通过、通过 | 通过 |
| 首行失败，次行通过 | beta | 失败、通过 | 失败 |
| 首行通过，次行失败 | alpha | 通过、失败 | 失败 |

「单行对照 · 未绑定数据集」保留原 `row-ok` 及文件路径，单独运行仅收到一次 alpha。「回归通过 · 两个数据行」继续用外层数据集驱动此对照，CSV 练习仍在临时副本中去掉套件外层绑定再为它指定文件。「证据与重跑 · 预期失败」仍使用原故意失败用例。A5 的双行正例是独立的 `row-current`，不可用对照或套件结果替代。

## 核对指定项目与已保存资产

目录练习 R8 使用装配生成的 `manual-check.mjs` 和 `online-kit.mjs`。勿用旧文件覆盖。先检查原样本只含 mappedOrigin 时，缺 item 不可确认。新会话按目标选择 fixtureOrigin → mappedOrigin、item → item。取消一次核对双方版本，再确认、重开并发送，核对目标独立收到 POST /echo/alpha、来源不变、历史只记在目标。代理使用项目对应的代理环境。若在旧样本手动补 item，保存后不重启客户端，原窗也应可完成复制。

旧的 `APICC_CHECK_` 参数仍可读取。设置同一项的新旧名称时，两者必须完全相同。

1. 使用 `check-mcp.cmd local` 或 `check-sdk.cmd local "本场工作区目录"`，默认仅匹配唯一的合成项目「发布验收项目」。项目已改名、重名或不存在时，检查器列出可选项目并返回未核对。复制所需的完整 `project:…` 引用设置为当前进程环境变量 `APITERN_CHECK_PROJECT_REF`，再执行同一入口。在线使用 `online "本场会话目录"`，还需匹配本场工作区、组和项目编号。
2. 首次执行按独立游标读取各页并显示资产引用、编号与版本。默认仅抽查首项详情。设置 `APITERN_CHECK_ASSET_ID` 为完整资产编号可跨修订复查同一对象。也可设置 `APITERN_CHECK_ASSET_REF` 为当前版本完整引用，二者只选一项。引用包含项目和版本，改动保存后须重新取得引用。
3. 未保存时设 `APITERN_CHECK_REVISION` 为已记录版本，读取应仍是原版本。保存后清空该变量，指定同一资产编号并将 `APITERN_CHECK_CHANGED_FROM` 设为原版本，核对新版本与新引用。版本变化表明项目发生保存，仍需与本次修改的实际定义对照。换工作区前清空本次选择和版本变量。
4. 空目录、错项目、错资产、重复游标或版本变化不计通过。SDK 模式同时对照 CLI 与 MCP 的完整顺序、目标资产详情及关联，验证重复指定项目和关闭后访问被拒绝。

## 核对授权、项目隔离与撤回

- 将 `cli-portable/read-guards.mjs`、`cli-portable/run-sample.mjs` 和 `cli-portable/remote-check.mjs` 连同同批读取入口一同装入。便携工具须含当前 CLI 的 `dist/automation/` 及 `dist/mcp/`、SDK 依赖与受控的启动脚本。只读工具按当前候选注册项的读取权限及已审核的来源工具逐项核对。另查运行时能力和各执行位置。
- `check-run.cmd` 只在新建合成副本内使用本场模拟服务。先核对跨项目的明确目标拒绝，再复查原资产。撤回核对票据和状态、运行历史无增量、模拟服务零收件。二次准备只提交一次，按原意图查询，服务收件与报告相符后才显示通过。
- 远程入口由在线夹具生成临时授权，须精确提供资产列表和能力查询。保留原连接直到撤销完成，分别用原会话和新连接复查拒绝，再关闭客户端。服务不可达、超时、错误会话或范围不符均不能计为撤权成功。授权和证书限本场生成，不记录令牌。

## 装入本场回收与复查

1. 上文 `wire-online.mjs` 的源目录需有已审核的 `manual-check.mjs`、`online-kit.mjs`、`online-console.mjs`、`git-fixture.mjs`。省略独立模板参数时使用源目录内的 `workspace-template`。新目录需独立且为空。装配器同时写入这四个入口、回收脚本、镜像身份检查、文件校验与镜像加载脚本及两条命令行入口。其余已审核资源随后装入，不要覆盖上述文件。若脚本结构改变，须按实际入口重新核对。
2. 启动后保持控制台可用。按 Q 或使用本场生成的 `stop-online.cmd` 停止。输入断开仍按原控制台说明保留服务，可用本场停止脚本。关闭过程只处理带本场标记且名称匹配的容器、卷和网络。先核对归属，再分别复查归零及已登记回环端口。失败时保留异常退出、前缀和会话记录。
3. 恢复 Docker 可用性并排除占用后，在合成包目录执行 `node session-cleanup.mjs "本场会话目录"`。只允许重试已记录失败的原目录。未知归属的资源不会自动清理，不要对宿主执行批量回收。结束或回收中的旧会话不能再次登录。

## 交付清单和核准镜像

1. 从已审核的候选构建记录取得完整提交号、镜像标签、构建输出的 SHA-256 镜像 ID 及平台。在新包根目录准备 `approved-images.json`。顶层 `format` 为 1，`revision` 为 40 位提交号，`images` 只含 `server`、`agent`、`collaboration`、`fixture` 四个角色。每项包含 `tag`（含标签的完整镜像名）、`id`（含 sha256 前缀）、`platform`（例如 linux/amd64）和 `source`。
2. 镜像有 `org.opencontainers.image.revision` 时，`source` 填 `label`，核对实际标签值。没有该标签时仅接受 `build-record`，同时装入构建阶段独立保存的 `build-receipts/<角色>.json`，逐项记录 `role`、`revision`、`id`、`platform`、`tag`。实物身份与记录必须吻合，禁止从待验环境倒填批准记录。缺少独立证据时保持待验。
3. 装入与批准记录同批的 `online-images.tar`。按批准的交付文件范围逐文件核对实物并生成 UTF-8 的 `SHA256SUMS.txt`，每行是 SHA-256 十六进制、两个空格和相对路径。除清单自身外全部交付文件各列一次。将最终清单原始字节的 SHA-256 在包外的受信发布记录单独核准并提供。不得使用待验目录自行算出的摘要作为独立依据。
4. 首次收到包时，宜使用可信源码中的 `node scripts/acceptance/verify-files.mjs "包目录"` 校验，随后使用包内 `verify-files.cmd` 或 `load-images.cmd`。可从包外独立记录粘贴清单摘要，非交互式执行通过 `APITERN_APPROVED_MANIFEST_SHA256` 指定。旧 `APICC_APPROVED_MANIFEST_SHA256` 仍有效，新旧值不一致时中止。首次检查拒绝运行目录。复查旧副本时显式传 `--after-use`，只排除顶层 `_runs` 和 `_online-sessions`，仍拒绝目录联接、重复条目、多余或缺少文件。
5. 导入前用 Windows 自带的 `tar` 读取镜像包内部清单、配置及适用的 OCI 索引。每种角色只装入同批的一份指定标签和平台，已有的本机镜像不能填补缺项。在独占的 Docker 实例上，先逐一比对已有同名镜像的 ID、平台和修订。任一冲突或身份不唯一时，在导入前停止，保留本机原标签。四项齐备且一致时跳过导入，缺项时才加载核准的归档。加载后与每次在线启动前再核对全部文件及实际镜像。实际容器按固定 ID 启动。必需文件即使随清单一起漏装或为空也会被拒绝。标签漂移、来源不匹配、Docker 不可用或未获外部核准时不能显示通过。

# 独立代理的 HTTPS 部署示例

交付包用户请先在解包根目录按 README.md 的“交付镜像”核对并导入。使用随包 compose.yml 和 agent.env.example，跳过以下源码构建步骤。将私有配置放在包外。先检查当前终端的镜像变量和 `"${run[@]}" config --images`，自选标签须核对真实镜像 ID。发现旧标签、缺镜像或不同版本先停止。

## 源码构建

从仓库根构建 `docker build -t apitern-server:local .` 与 `docker build -f Dockerfile.agent -t apitern-runner-agent:local .`。代理采用精确 Node 22.19.0 Debian bookworm slim；不能改为浮动大版本后假定仍通过准入。

控制镜像构建默认使用 npm 官方 registry。网络受限时可显式传入 `--build-arg APITERN_NPM_REGISTRY=https://registry.npmmirror.com`；仍使用同一 frozen lockfile 的版本与完整性校验，不重解算或关闭 TLS。交付时记录实际来源和镜像摘要。

## 部署配置

控制端镜像为 `apitern-server`，代理镜像为 `apitern-runner-agent`。保留原 Compose 项目名、`control-data`、`agent-data` 及容器内的 `/run/apicc` 路径。原 `APICC_` 变量仍可用，更新前核对私有文件中的镜像标签确实指向新构建。Compose 插值会优先使用非空的 `APITERN_` 值。每次启动前用 Node.js 22.19 或更高版本运行下方预检，缺少必填项、值为空或同一项的新旧值不一致时停止。预检同时兼容 Compose 2.39 与 5，单独运行 `docker compose config` 不能替代预检。不要打印解析后的完整配置。

复制 `agent.env.example` 到部署目录的私有文件，替换占位值。凭据、32 字节原始 AES 主密钥、TLS PKCS12、独立 CA、代理登记后 token 和配置 JSON 均独立挂载，不写入镜像。`control.p12` 服务证书 SAN 须包含用户访问域名、代理访问域名和健康检查的 `localhost`；`control-ca.pem` 为签发 CA。控制服务健康检查使用该局部 CA，代理同样保留证书校验。

`APITERN_MASTER_KEY_FILE` 指向独立主密钥，`APITERN_EXECUTION_MATERIALS_KEY_ID` 指定该密钥在库中的标识，默认 `primary`。恢复前同时核对原文件和原标识。若原库使用自定义标识，在首次启动控制端之前写回相同值，并检查当前终端中同名变量没有覆盖私有配置。

## 首次引导与常规重建

1. 从本目录运行以下 Bash 示例。在私有 `agent.env` 中设置所有文件的绝对路径，含稍后才生成的 token 与 JSON 路径。先准备 TLS 文件、独立主密钥和 CA，确保镜像内控制用户 UID 10001、代理 UID 1000 各自只读所需文件。把 `APITERN_CONTROL_HOST` 设为证书域名，Compose 默认网络会为控制端添加这个别名。主机端把同一名称解析到回环地址，以示例端口 8443 为准。外部访问需要另行配置网络及防火墙。

2. 空库只启动控制端。将部署系统生成的 32 至 128 位随机 base64url 激活码以隐藏输入提供给首次启动，使用后不放在常驻配置内。已有管理员的同卷或恢复卷直接执行第 3 步中的常规重建命令，跳过激活和新登记。

```bash
set -euo pipefail
set +x
umask 077
run=(docker compose --project-name apicc-runner --env-file /absolute/private/agent.env -f compose.yml)
node ../check-compose.mjs "${run[@]:2}"
"${run[@]}" config --images
```

以下只在空库执行，常规重建直接继续第 3 步。

```bash
read -rs -p 'One-time activation code: ' activation
APITERN_SERVER_ADMIN_ACTIVATION_CODE="$activation" node ../check-compose.mjs "${run[@]:2}" -f bootstrap.yml
APITERN_SERVER_ADMIN_ACTIVATION_CODE="$activation" "${run[@]}" -f bootstrap.yml up -d --no-build --pull never --wait --wait-timeout 180 control
unset activation
"${run[@]}" ps control
```

3. 等待控制端健康后，用受信浏览器从 `https://control.example.test:8443/` 激活首个管理员并登录。保留同一 Compose 项目名和数据卷，去掉首次引导文件重建，核对原账户仍能登录。激活过期时以新的随机值重做第 2 步。

```bash
"${run[@]}" config --quiet
node ../check-compose.mjs "${run[@]:2}"
"${run[@]}" up -d --force-recreate --no-build --pull never --wait --wait-timeout 180 control
```

4. 新节点通过管理台创建，核对节点号，签发一次性登记码。保持原代理已排空，登记码与长期身份文件分开。下例只适用于新建文件，由有权设置所有者的部署管理员在 Linux 上使用 Bash、GNU coreutils、curl 和 jq。身份文件目录仅允许部署管理员访问，文件系统须支持硬链接。实际域名、节点编号、CA 和目标文件按部署调整。禁用命令回显，不要记录请求正文、响应或长期身份。

```bash
set +x
set -euo pipefail
umask 077
identity=/absolute/private/agent-token
[[ ! -e "$identity" && ! -L "$identity" ]]
pending=$(mktemp -- "$identity.pending.XXXXXXXX")
read -r -p 'Node ID: ' node_id
read -rs -p 'Enrollment code: ' enrollment
printf '%s' "$enrollment" | jq -Rs '{enrollmentToken:.}' | \
  curl --fail --silent --show-error --cacert /absolute/private/control-ca.pem \
    -H 'Content-Type: application/json' --data-binary @- https://control.example.test:8443/api/v1/runner/enroll | \
  jq -er --arg id "$node_id" 'if .agentId==$id and (.agentToken|type=="string" and length>0) then .agentToken else error("node mismatch") end' > "$pending"
unset enrollment
test -s "$pending"
chmod 0400 -- "$pending"
chown 1000:1000 -- "$pending"
ln -T -- "$pending" "$identity"
unlink -- "$pending"
```

只在登记成功后发布同目录暂存文件。`ln -T` 在目标已存在或并发创建时会失败，保留原身份。任一步失败都停止，私有目录内的 `agent-token.pending.*` 留存待查。先核对服务端登记状态、节点编号和现有文件，再由管理员处理暂存文件。不要自动再次使用登记码、覆盖既有身份或换一个节点重试。

5. 将响应中已核对的节点编号写入 `deployment.json`，按工作区授权、项目分配、项目关联顺序绑定节点。用专属账本目录启动代理。配置与身份不匹配会拒绝登记，控制端、代理和协议需配套更新。请核对编号、身份文件和账本所属节点，不要通过清空账本重试。

配置文件示例（机器配置允许 JSON）：

```json
{
  "baseUrl": "https://control.example.test:8443/api/v1",
  "agentId": "REPLACE_WITH_ENTITY_ID",
  "tokenFile": "/run/apicc/agent-token",
  "dataDirectory": "/data",
  "trustedCaFile": "/run/apicc/control-ca.pem",
  "ledgerCompaction": { "enabled": true, "batchSize": 50 }
}
```

`baseUrl` 必须与控制服务 `APITERN_EXECUTION_CONTROL_BASE_URL` 完全一致；Compose 内可把服务别名配置为证书 SAN 内域名。示例端口只绑定 loopback；向团队开放时按部署网络要求设置监听和访问控制。

`ledgerCompaction` 是本地部署选项，修改后重启生效；省略时默认启用，每批检查至多 50 条历史记录。`enabled` 为布尔，`batchSize` 为 1–1000 的整数。启动恢复完成后及报告归档、消息 ACK 时渐进压缩：仅删除已结算、已确认归档、消息全部 ACK 且每条启动意图均有匹配确认退出记录的逐进程详情。执行/投递防重身份、命令和总体观测永久保留，未知或不一致记录不压缩。此配置不传入服务端执行策略；批次条数不限制整份 JSON 的扫描、克隆和 SQLite 重写成本，也不保证代理总存储有界、静置期间清完历史或 SQLite 文件立即缩小。

```bash
node ../check-compose.mjs "${run[@]:2}"
"${run[@]}" up -d --no-build --pull never --wait --wait-timeout 180 agent
"${run[@]}" ps
```

确认管理台对应节点显示心跳及正确运行身份，再提交一个隔离任务，核对单次执行与归档。代理使用 `init:true`、独立数据卷与可写临时目录，不能复用另一个代理的账本卷。直接运行镜像时加 `--init`。进程启用后固定本次登记使用的身份，轮换时先停接、排空在途及待归档项，停止旧进程，再原子切换已核身份并重新启动。

## 冷启动与恢复

控制端刚就绪又短断时，代理在同一会话重试登记。每阶段最多五次，且不超过 `transferMaxAttemptsPerCycle`。每次请求受 `transferTimeoutMs` 限制，间隔按 `reconnectMinMs`、`reconnectMaxMs` 和抖动比例退避。持续失败、鉴权拒绝或证书异常会留下脱敏诊断并非零退出。修复后确认旧进程停止，再执行上面的代理启动命令。已登记节点恢复时沿用该节点原身份和原账本，启动控制端后再恢复单个代理，检查未确认报告补传，不重新提交旧业务。

`APITERN_AGENT_TMPFS_SIZE` 控制父进程和子进程共用的 `/tmp` 临时材料容量，默认 `4g`，不是预占 4 GiB 内存。实际使用计入容器/宿主内存，需按部署预算配置；不能把临时目录设得小于默认 512 MiB 可用磁盘地板。默认容量覆盖父/子两份材料暂存、1 GiB 输入缓存上限与地板余量；提高输入缓存、单次输入或并发时应重新核对同时暂存量并增配容量及内存限制。父子必须保持同一临时路径和可写挂载，不通过降低安全地板掩盖容量不足。

升级前暂停接收新任务并等待执行释放、结果归档，停止代理后备份控制数据卷、代理数据卷和单独的主密钥与证书。记录 `APITERN_EXECUTION_MATERIALS_KEY_ID`、镜像摘要与 Core 构建身份。回滚使用此前同身份的镜像、密钥、标识和匹配备份，先停稳当前实例，禁止两个进程共用代理数据目录。重启不会自动重跑业务。未确认结果由账本补传。主密钥丢失不能恢复已加密凭据。

详细能力、限制、配置单位和验证入口见 [代理说明](../../docs/runner-agent.md)。

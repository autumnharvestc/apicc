# ApiTern 服务端部署

ApiTern 服务端为单容器架构：API 与管理后台同进程（管理后台托管在根路径 `/`），
一切状态（用户/令牌/工作区/分组/项目/ACL/文件版本含内容字节）都在 H2 元数据库
（单文件，容器内 `/data/metadata.mv.db`）。
**单副本部署**——H2 文件库不支持多实例共享，扩容选项后置。

## 前置要求

- Docker（含 Compose v2.24 以上）或单节点 k8s 集群（k3s / minikube / Docker Desktop 内置 k8s）。
- Compose 配置预检使用 Node.js 22.19 或更高版本，无须安装 npm 依赖。
- 桌面端（Electron 应用）用于连接与验证远程模式。

## 快速开始（docker compose）

在仓库根目录执行：

```bash
# 1. 只在新部署时复制模板，设置全新的一次性随机激活码后再继续
umask 077
cp -n deploy/.env.example deploy/.env

# 2. 构建并启动（首次构建含前端与 jar 编译，耗时数分钟）
node deploy/check-compose.mjs -f deploy/docker-compose.yml || exit 1
docker compose -f deploy/docker-compose.yml up -d --build --wait --wait-timeout 180

# 3. 就绪探测
curl --fail --retry 12 --retry-connrefused --retry-delay 2 --retry-max-time 60 \
  --connect-timeout 3 --max-time 5 http://localhost:8080/api/v1/ping    # {"status":"ok"}

# 4. 打开管理后台
#    浏览器访问 http://localhost:8080/ ，先完成首次激活再登录
```

数据持久化在 Compose 项目的命名卷中，逻辑名为 `apicc-data`。请按[数据与备份](#数据与备份)查实际挂载。日常升级及备份保留原卷，不使用删除卷的选项。

## 首次登录与管理员账号

注册默认关闭。没有启用中的平台管理员时，启动引导创建管理员，保留已有用户的密码和角色。

- 推荐在受保护的部署环境中设置 `APITERN_SERVER_ADMIN_ACTIVATION_CODE`，值为至少 32 位的安全随机 base64url 字符串。首次启动后 30 分钟内在登录页的「激活或找回密码」设置新密码。使用后删除部署密钥。激活前超时可改用全新随机值重启，原值无法续期。
- 首次部署也可显式配置 `APITERN_SERVER_ADMIN_USERNAME` 和 `APITERN_SERVER_ADMIN_PASSWORD`，不能与激活码同时配置。未配置任何凭据时管理员须等待部署人配置激活码。日志不含凭据。
- 普通用户忘记密码时，平台管理员核验本人身份后在账号页签发一次性激活码，通过安全渠道交付。新码替代旧码，30 分钟内有效。管理员直接重置的临时密码只能在一小时内用于改密。重置和改密会撤销所有设备会话。
- 管理台使用同源 HTTPS。反向代理后应设置 `APITERN_IDENTITY_PUBLIC_ORIGIN` 为可信管理台 HTTPS 源，并阻止浏览器直连后端。仅本机开发时可用回环 HTTP。

## 桌面端连接远程服务器

1. 桌面端顶栏「在线模式」按钮（或主页「管理服务器」）打开连接对话框；
2. 添加服务器，远程地址填 `https://api.example.com`，本机回环验证可用 `http://localhost:8080`；
3. 登录后选择工作区。回环 HTTP 可验证账号和目录连接，后续能力另受传输、权限和部署约束。

| 入口 | 回环 HTTP | 受信 HTTPS |
| --- | --- | --- |
| 浏览器管理台 | 仅本机开发，使用 localhost 或回环地址 | 远程必须通过同源 HTTPS 入口 |
| 桌面登录和工作区目录 | 可登录、打开工作区并核对目录 | 可在当前成员权限内访问 |
| 在线项目定义、版本和修订 | 无法加载需要成员执行上下文的在线定义和修订 | 登录后按项目权限读取和保存 |
| 在线本机、压测和代理执行 | 准备阶段拒绝，不能用于派发 | 另需固定输入、执行权限和可用的对应运行端 |
| 计划、同步、协作 | 需要 HTTPS 的调用在进入服务前拒绝 | 还需相应服务启用、材料和业务授权 |
| MCP 成员档案与代理控制 | 不支持 HTTP 建档或登记 | MCP 使用不含凭据的 HTTPS 地址，代理使用完整 HTTPS 控制地址及 `/api/v1` 路径 |

远程连接请按部署配置有效证书、主机名和受信链。从桌面「管理连接」新增 HTTPS 地址，重新登录并核对项目。MCP 使用该地址重新建档，代理按[独立部署指引](../deploy/runner-agent/README.md)配置控制端。HTTP 和 HTTPS 属于不同来源，不迁移旧令牌，不关闭证书校验。

## 环境变量

服务端使用 `apitern.*` 属性和 `APITERN_*` 变量，原有 `apicc.*` 和 `APICC_*` 继续生效。协作进程也接受两种变量。相同设置可以暂时同时保留新旧名，取值不一致时服务拒绝启动。迁移时优先每项只保留一个名称。

宿主机上的 Compose 会先展开镜像、端口、身份文件及密钥路径等变量，优先采用非空新值，再回退到旧值。Compose 2.39 会提前解析嵌套的必填表达式，可能在新值有效时仍索要旧变量。因此，无默认值的双名称配置由预检统一检查必填和冲突。直接运行 Compose 会跳过这两项检查，不能单凭 `config` 成功就启动。每次启动前用相同终端、工作目录和配置运行 `node deploy/check-compose.mjs`，传入与部署相同的 `-f`、`--env-file`、`--project-name` 和 `--profile` 参数。预检调用只读的 `docker compose config`，同时核对模板使用的两种变量和容器环境。预检失败时停止，勿把含密钥的配置正文复制到日志。

| 环境变量 | 默认 | 说明 |
| --- | --- | --- |
| `SERVER_PORT` | `8080` | 服务端口 |
| `APITERN_SERVER_CONSOLEDIR` | `./console`（容器内已设 `/app/console`） | 管理后台静态产物目录 |
| `APITERN_SERVER_ALLOW_REGISTRATION` | `false` | 注册开关。公网部署保持关闭；批量拉人临时开启 |
| `APITERN_SERVER_ADMIN_USERNAME` | 空 | 首个管理员用户名（没有启用中的平台管理员时引导） |
| `APITERN_SERVER_ADMIN_PASSWORD` | 空 | 可选初始口令，建议使用一次性激活码 |
| `APITERN_SERVER_ADMIN_ACTIVATION_CODE` | 空 | 仅待激活的初始管理员可用，30 分钟内有效 |
| `APITERN_SERVER_IDLE_TIMEOUT_MINUTES` | `60` | 闲置超时分钟数 |
| `APITERN_SERVER_TOKEN_TTL_DAYS` | `30` | 登录令牌有效期（天） |
| `SPRING_DATASOURCE_URL` | 容器内已设 `jdbc:h2:file:/data/metadata;WRITE_DELAY=0` | 元数据库地址。镜像内置为卷内绝对路径（源码默认 `./server-data/metadata` 依赖运行目录，容器内不适用） |

### 元数据持久化边界

持久 H2（文件库及 TCP 文件库）在 schema 初始化和后台任务启动前统一使用 `WRITE_DELAY=0`。
这会增加提交时的磁盘写入 I/O，换取已确认状态在进程突然退出后不依赖默认 500 ms 延迟写入窗口；
仍需可靠的磁盘、备份和单副本部署，不承诺抵御存储设备故障。

现有 Hikari 自定义 JDBC URL 可以保留路径、其他选项及其转义值，但缺失或非零的 `WRITE_DELAY`
会明确归一为 `0`，不能继续使用延迟写入覆盖。每条新物理连接还必须成功执行 `SET WRITE_DELAY 0`
后才能交给应用，旧库保存的设置和后续扩池连接都遵循同一策略。内存 H2 不受此文件持久化策略影响。

持久库自定义非空 `spring.datasource.hikari.connection-init-sql`、`spring.datasource.hikari.connection-test-query`、URL / datasource-properties 的 `INIT`、
已启动的连接池、非 Hikari 自定义 datasource 或绕过 JDBC URL 的物理来源不受支持，启动时失败关闭；
请移除自定义初始化 SQL / INIT 和自定义连接检测 SQL（即便是 `SELECT 1` 也需移除），使用 JDBC 原生
`isValid` 及尚未启动、以 `jdbc-url` 配置的标准 Hikari datasource。检测 SQL 可能在物理连接初始化后重复执行，
因此不能依靠初始 `SET WRITE_DELAY 0` 使任意后续检测 SQL 安全；内存 H2 的自定义初始化和检测行为不变。
不要用直连工具以非零 `WRITE_DELAY` 并发连接同一 TCP 库；外部 SQL 管理员仍可改变数据库全局设置。

## k8s 部署

见 [deploy/k8s/README.md](../deploy/k8s/README.md)（ConfigMap / Secret / PVC /
单副本 Deployment + Recreate / ClusterIP / NetworkPolicy / TLS Ingress，探针复用 `/api/v1/ping`）。

## 在线项目凭据的独立主密钥

在线本机及在线代理使用项目凭据时，需要**控制服务**可读的独立主密钥。默认单机配置保留空值，此时不能保存或解析项目凭据。仅查看元数据、上传普通附件不要求该密钥。口令、私钥不得当作普通附件上传。代理和桌面端均无需挂载此文件。

在数据目录和代码仓库以外的私有目录中，首次初始化生成并离线保管 32 字节随机原始文件。已有库必须恢复原文件和原密钥标识，禁止用新文件覆盖。将文件读权限限于控制服务运行身份和备份管理员。示例在仓库根运行，路径换成实际受控目录。

```sh
export APITERN_MASTER_KEY_FILE=/secure/apicc/materials-key
# 仅用于全新部署，防止覆盖已有文件
(umask 077 && set -C && openssl rand 32 > "$APITERN_MASTER_KEY_FILE") || exit 1
test "$(wc -c < "$APITERN_MASTER_KEY_FILE")" -eq 32 || exit 1
node deploy/check-compose.mjs -f deploy/docker-compose.yml -f deploy/docker-compose.materials.yml || exit 1
docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.materials.yml up -d --build server
```

后续重建沿用相同挂载和 Compose 项目名，跳过生成步骤。独立服务设置 `APITERN_EXECUTION_MATERIALS_MASTER_KEY_FILE` 指向服务内可读的文件路径。密钥标识 `APITERN_EXECUTION_MATERIALS_KEY_ID` 默认 `primary`，恢复时保持一致。不要把密钥内容、证书口令或凭据写入日志。

冷备时把文件和标识与数据卷分开保管。隔离恢复到新卷后，先以原标识挂载原文件，检查测试项目中的合成凭据显示可用。验证原引用能读取、同名更新后版本递增且旧版本被拒、删除后不能再解析。断开挂载时应看到不可用，禁止覆盖或降级发送。密钥遗失不能靠数据库恢复原值。

## 数据与备份

一切状态都在 H2 元数据库（单文件，容器内 `/data/metadata.mv.db`）：
用户 / 令牌 / 工作区 / 分组 / 项目 / ACL / 文件版本（含内容字节，`file_versions.content` 列）——
工作区内容不再落盘为目录树。
Compose 常用实际卷名为 `<项目名>_apicc-data`。直接挂载猜测的卷名可能新建空卷。以下 Bash 示例适用于默认单机模板及数据库路径。沿用启动时的项目名、目录、所有 `-f` 和环境文件。代理配套模板的服务名为 `control`，还要单独备份停止后的 `agent` 数据卷。自定义数据源需先核对实际数据库位置，以下路径不适用于外置数据库。

### 全局调度交接

服务启动会核对部署模式和数据库里保存的全局模式。逐个暂停计划仍会保留原全局模式。冷备前先限制其他写入，使用已认证的平台管理员通过受信连接操作。

1. 用 `GET /api/v1/scheduler/control` 读取并记录 `mode`、`version`、`generation`。如果原模式为 `embedded`，对同一路径执行 `PUT /api/v1/scheduler/control`，正文为 `{"mode":"disabled","expectedVersion":"读取到的版本字符串"}`。若已停用则跳过写入。版本冲突或响应丢失时先回读，核对操作人和实际状态再继续。
2. 再次 GET 确认全局模式为 `disabled`，记录回读版本及代次。将原部署的控制服务环境文件和演练配置都设为 `APITERN_SCHEDULER_MODE=disabled`，代理配套模板使用同名 Compose 变量。保留这份配置与冷备配对。过程意外中断时，先让启动配置与最近一次已确认的库状态一致。
3. 恢复、重建和升级演练期间保持停用。正式接管前核对旧实例已停止、待决执行和补偿时段。仅在唯一正式实例上读当前版本，若原模式为 `embedded`，按新的 `expectedVersion` 交接回原模式。回读确认，再同步部署配置并重启核对。原本停用的库继续保持停用。

### 冷备和恢复演练

1. 完成上述全局交接，等待执行结束、报告归档及代理停止。记录镜像摘要、项目与修订编号、已删除对象、配置和独立密钥标识。使用私有且空间充足的备份目录。在原主机上执行冷备。

```bash
set -eu
umask 077
compose=(docker compose -f deploy/docker-compose.yml)
cid=$("${compose[@]}" ps -q server)
test -n "$cid"
docker inspect --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Type}} {{.Name}} {{.Source}}{{end}}{{end}}' "$cid"
source_volume=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$cid")
test -n "$source_volume"
docker volume inspect "$source_volume" --format '{{.Name}}'
image=$(docker inspect --format '{{.Image}}' "$cid")
backup=$(mktemp -d /secure/backups/apicc.XXXXXXXX)
"${compose[@]}" stop server
test "$(docker inspect --format '{{.State.Running}}' "$cid")" = false
docker cp "$cid:/data/." "$backup/"
test -s "$backup/metadata.mv.db"
docker run --rm --network none --volumes-from "$cid:ro" --entrypoint sh "$image" \
  -c 'test -s /data/metadata.mv.db && cat /data/metadata.mv.db' | cmp - "$backup/metadata.mv.db"
printf 'Backup verified at %s\n' "$backup"
```

2. 加密保存备份，在限制出网、没有生产代理和投递目标的隔离环境试恢复。将 `backup` 设为还原出的绝对目录，`image` 设为原镜像摘要或导入的相同镜像 ID。使用新建专用卷，确认目标是空卷。复制时保留文件权限并适配正式镜像的服务身份。

```bash
set -eu
test -s "$backup/metadata.mv.db"
restore="apicc-check-$(date +%s)-$$"
if docker volume inspect "$restore" >/dev/null 2>&1; then exit 1; fi
docker volume create "$restore"
docker run --rm --network none --user 0:0 --entrypoint sh \
  --mount "type=volume,source=$restore,target=/data,volume-nocopy" \
  --mount "type=bind,source=$backup,target=/backup,readonly" "$image" \
  -ec 'test -z "$(ls -A /data)" && test -s /backup/metadata.mv.db || exit 1
       cp -a /backup/. /data/
       chown -R 10001:10001 /data
       cmp /backup/metadata.mv.db /data/metadata.mv.db'
docker run -d --name "$restore" --mount "type=volume,source=$restore,target=/data" \
  -e APITERN_SCHEDULER_MODE=disabled -e APICC_SCHEDULER_MODE=disabled -p 127.0.0.1:18080:8080 "$image"
```

3. 若原部署使用加密材料，在启动命令中加入[独立只读挂载和原标识](#在线项目凭据的独立主密钥)。等待 `http://127.0.0.1:18080/api/v1/ping` 返回就绪，再从该回环地址使用原管理员登录，按记录核对项目、修订和已删除对象。额外验证原凭据、历史报告和权限。仅健康检查通过不足以证明恢复成功。完成后停止试恢复实例，妥善保管并按保留策略处置副本。

4. 在另一份已核实的副本演练目标版升级。失败时停下新实例，用原镜像、未写入新版本的原卷或冷备副本和配套密钥恢复。先核对数据再恢复流量。不要拿升级后的库直接降版。Kubernetes 另见[单副本与卷恢复](../deploy/k8s/README.md)。

## 升级

新镜像名为 `apitern-server`、`apitern-collaboration` 和 `apitern-runner-agent`。升级时保留原 Compose 项目名、`apicc-data` 卷以及 `/run/apicc` 下的身份和密钥挂载。服务器仍用 UID/GID 10001，协作进程和代理仍用 1000。先核对实际数据卷、密钥和备份，再检查镜像变量是否仍指向旧构建。下列命令适用于只启用控制服务的源码部署，其他组合应同时保留原有模板、环境文件及服务名。

```bash
node deploy/check-compose.mjs -f deploy/docker-compose.yml || exit 1
docker compose -f deploy/docker-compose.yml up -d --build
```

数据库使用幂等 DDL；它不会把任意旧表重建为新结构。历史 UUID 主键等不兼容布局不能仅凭启动
成功判定升级安全。先停写并备份旧卷和独立密钥，核对来源版本；必须启用新空库时使用新的卷名，
保留旧卷供回退和旧报告查询，不把删除卷作为日常升级步骤。

F7c 在线压测沿 F7b 控制协议扩展。服务端、客户端及 `Dockerfile.agent` 的代理需使用配套候选，
准入核对 Core 构建、scriptApi、精确 Node/V8 和能力；旧代理不自动承接新任务，也不热混用。
升级前先暂停新任务（压测可设 `maxConcurrentStressJobs=0`），等待所有任务 `executionReleased=true`
且报告已归档，确认代理所有执行后代退出，再停止代理和控制服务并备份控制库、代理账本卷及密钥。
本阶段新增预留表及列使用 `CREATE/ALTER ... IF NOT EXISTS`，旧任务/报告继续保留；这不构成对任意
旧版本数据库的自动迁移承诺。回退须恢复匹配的程序、数据备份和密钥，不能让两个代理共用一个账本目录。

容量、进程拓扑、配置默认值、降额排空及停止语义见[代理部署说明](runner-agent.md)。控制服务仍是
单副本 H2；代理数值预算不等于容器 RSS 硬上限，CPU/内存限制由 Docker/k8s 部署层单独设置。
正式代理控制链要求 HTTPS，可通过[独立代理 Compose 示例](../deploy/runner-agent/README.md)局部挂载
私有 CA，并保留 SAN/证书校验；不得关闭 TLS 校验或修改系统信任来使联验通过。

部署验证使用正式 `Dockerfile` 和 `Dockerfile.agent` 构建出的配套镜像，运行
`node scripts/smoke-runner-agent.mjs`；实际结果、源/产物摘要与限制以本次交付证据为准。
容器停止后先确认真实退出并保留合成账本/日志，再清理本场拥有的临时资源。

## 安全提示

外部规范同步复用可选私有运行层，来源工具、受控出网、私有有界临时空间以及应用预算 / tmpfs / cgroup 内存分区见 [F7g 部署与使用](f7g-external-sync.md)。来源功能使用独立 opt-in overlay；默认 Java-only 与既有协作默认容量不变。

项目历史/外链/共享Mock的可选组合、独立viewer目录、精确默认/范围、RPC秘密、实际CPU/RSS/old-space预算、双origin、生命周期A及备份恢复见[协作部署与使用](f7f-collaboration.md)。默认Compose仍Java-only；仅在明确配置既有在途/余量后叠加 `deploy/docker-compose.collaboration.yml --profile collaboration`，不自动开放public端口。

- 远程管理页面和登录回调使用同源 HTTPS。仅本机回环验证可使用 HTTP。独立代理需配置上述 HTTPS 控制身份。
- 保持 `allow-registration` 关闭可防止陌生人自建账号。没有启用的平台超级管理员时会触发引导，包括存量账号升级。使用未占用的管理员账号名，首次激活后从部署配置移除激活码或初始口令。

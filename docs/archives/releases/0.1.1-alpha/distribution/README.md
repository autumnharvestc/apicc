# ApiTern 0.1.1-alpha 交付说明

本目录适用于 Windows x64 客户端和 Linux amd64 服务。核对维护者另行提供的 RELEASE.json 摘要后，再按清单逐文件检查 SHA-256。候选目录本身不构成正式发布或签名。

## Windows 首次接收

向交付维护者索取完整的 `apitern` 目录，另从可信渠道取得版本、完整提交号和 `RELEASE.json` 的 SHA-256。不要把同一下载目录里给出的摘要当作独立凭据。当前 Windows 客户端是未签名的目录版。若组织要求已签名程序，请先联系维护者，不要绕过系统或组织策略。

解压到新的短路径，工作区放在程序目录外。请从维护者另行核准的说明中取得下方命令。若只有随包说明，请在可信的 PowerShell 7 中进入解压目录，先用内置的 Get-FileHash 手工核对 RELEASE.json 的 SHA-256，再核对 README.md 与已核准清单中同名项的摘要。两者都匹配后才可复制命令，在同一目录执行。检查完成前不要启动包内程序。期间不要修改目录。以下步骤核对所有随附文件，不检查多出的空目录，出现报错就停用这份副本，重新取得完整目录。

~~~powershell
& {
  $ErrorActionPreference = 'Stop'
  $revision = (Read-Host '维护者给出的 40 位提交号').Trim()
  $anchor = (Read-Host '维护者给出的清单 SHA-256').Trim()
  if ($revision -notmatch '^[0-9a-f]{40}$' -or $anchor -notmatch '^[0-9a-f]{64}$') { throw '输入格式错误' }
  $root = Get-Item -LiteralPath .
  $items = @(Get-ChildItem -LiteralPath . -Force -Recurse)
  if (@($root) + $items | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint }) { throw '请使用无链接的独立目录' }
  if ((Get-FileHash -LiteralPath RELEASE.json -Algorithm SHA256).Hash -ne $anchor) { throw '清单摘要不符' }
  $m = Get-Content -Raw -LiteralPath RELEASE.json | ConvertFrom-Json -AsHashtable
  if ($m.version -cne '0.1.1-alpha' -or $m.revision -ne $revision) { throw '版本或提交不符' }
  $files = @($items | Where-Object { !$_.PSIsContainer })
  if ($files.Count -ne ($m.files.Count + 1)) { throw '文件数量不符' }
  foreach ($f in $files) {
    $name = [IO.Path]::GetRelativePath($root.FullName, $f.FullName).Replace('\', '/')
    if ($name -ceq 'RELEASE.json') { continue }
    $expected = $m.files[$name]
    if (!$expected -or $f.Length -ne $expected.bytes -or
        (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash -ne $expected.sha256) { throw "请核对 $name" }
  }
  "已核对 $($m.version) 和 $($m.files.Count) 个文件"
}
~~~

## 选择入口

| 入口 | 首次使用 | 运行条件 |
| --- | --- | --- |
| 桌面 | 展开完整目录，打开 `windows-x64/desktop/ApiTern-Desktop.exe`，新建本地工作区或添加服务连接 | Windows x64，保留 resources。不要只复制 exe |
| 便携命令行 | `windows-x64/cli/apitern.cmd --version` 和 `windows-x64/cli/apitern.cmd --help` | 自带 Node 22.19.0，保留同目录运行库。MCP 与 CLI 使用相同版本 |
| 平台 TypeScript SDK | 将 npm 目录的 platform-sdk 包安装到独立项目。示例和接口声明在包内 | Node.js 22.19 或已验证的兼容运行时。使用配套 CLI 和显式项目引用 |
| 插件 SDK | 使用 plugin-sdk 包编译，先自测，再向宿主登记 | 插件契约仍为 1。声明应显式允许 0.1.1-alpha |
| 普通 CLI 分包 | 在独立 Node 项目同时安装 npm 目录的 cli、core、execution、plugin-sdk 四包 | 还需安装声明的第三方依赖。离线机器首选已封装的便携目录 |
| 服务 | 导入 images 下的 server、collaboration、runner-agent 镜像，按同版本部署指引配置 HTTPS、工作区、项目授权和代理 | 服务和协作运行时须配套。先登记代理、配置项目分配，再启动代理 |

命令行主入口是 `apitern`，旧脚本可继续使用 `apicc`。SDK 和其他 npm 包从本批 `npm/` 目录取得，作用域为 `@apitern`，不要求公共注册表已有同名包。

项目许可和随附说明位于外层 LICENSE、NOTICE，桌面位于 resources/apicc，命令行及 npm 包位于各包根，镜像位于 /app。保留 Electron 及 Chromium、Node、自带依赖和镜像中上游组件的许可与声明。

### Windows 成员链接

默认可用 Ctrl+K 打开成员链接后粘贴，支持 `apitern://member` 与旧 `apicc://member`。目录版不会自动修改系统设置。若要从系统唤起，在核验通过的本地固定磁盘目录 `windows-x64` 中使用 64 位 PowerShell 7。

~~~powershell
pwsh -NoProfile -File .\member-links.ps1 -Status
pwsh -NoProfile -File .\member-links.ps1 -Register
~~~

仅当前用户注册。已有其他程序、系统注册或不同目录的处理程序时保留原选择。显示 Conflict、路径受限、系统不支持事务或禁用 Add-Type 时继续使用手工粘贴。删除或移动本目录前在原位置运行 `pwsh -NoProfile -File .\member-links.ps1 -Unregister`。更换位置后重新核对交付文件再注册。

## 交付镜像

以下在完整交付目录根执行，适用 Linux amd64、Bash、Node.js 22.19.0、sha256sum 和带 Compose v2.24 以上的 Docker。需要协作或代理时使用同批镜像。验收包的 load-images.cmd 读取另一套合成资源。请使用本目录的三份 tar。

### 核准和导入

从维护者独立取得 RELEASE.json 的 SHA-256。先核对清单与检查器，再执行随包代码。在受信、只读的解包目录操作，指定本地独占的 Docker 引擎。运行期间停止并发导入或改标签。

~~~bash
set -euo pipefail
read -r -p 'RELEASE.json SHA-256: ' anchor
[[ "$anchor" =~ ^[0-9a-fA-F]{64}$ ]]
printf '%s  RELEASE.json\n' "$anchor" | sha256sum --check -
node -e 'const j=JSON.parse(require("node:fs").readFileSync("RELEASE.json","utf8"));for(const f of ["README.md","deploy/images.mjs"]){const h=j.files[f].sha256;if(!/^[0-9a-f]{64}$/.test(h))process.exit(1);console.log(h+"  "+f)}' | sha256sum --check -
node deploy/images.mjs --files "$anchor"
node deploy/images.mjs --load "$anchor"
node deploy/images.mjs --check "$anchor"
~~~

`--files` 核对 images 和 deploy 两个目录的文件名、类型和摘要，拒绝额外文件、目录和链接，并列出标签在清单中的配置、描述符和平台清单 ID。请直接运行随包文件，私有配置放在这两个目录之外。`--load` 先检查三个本地标签，复用匹配项，仅导入缺项。任一已存在标签的身份、版本、提交或平台不符就停止，保留原镜像，换独立环境排查。`--check` 要求三项均已加载。仅用 Kubernetes 的节点完成 `--files` 后按 Kubernetes 部分单独导入。

### 单机和协作

单机、独立代理示例和 Kubernetes 是三条部署路径，各自有控制服务和数据卷。新安装选择一条，升级前核对既有卷和配置。交付模板已固定当前版本，并禁止构建或拉取。私有输入保存在解包目录外。将 deploy/server.env.example 复制到私有目录中新文件，空库设置 32 至 128 位随机 base64url 激活码，已有管理员的卷不设置激活码。下例只暴露回环入口。示例沿用原 Compose 项目名 `apicc-release`，已部署时使用原项目名及原卷，先停旧服务再切换，防止并发写入。配置可使用旧前缀 `APICC_`，每个参数只保留一种写法。

~~~bash
export APITERN_SERVER_ENV_FILE=/absolute/private/server.env
export APITERN_SERVER_BIND_ADDRESS=127.0.0.1
export APITERN_SERVER_PORT=8080
stack=(docker compose --project-name apicc-release --env-file "$APITERN_SERVER_ENV_FILE" -f deploy/docker-compose.yml)
node deploy/check-compose.mjs "${stack[@]:2}" || exit 1
"${stack[@]}" config --quiet
"${stack[@]}" config --images
start_server() {
  node deploy/check-compose.mjs "${stack[@]:2}" || return 1
  "${stack[@]}" up -d --no-build --pull never --wait --wait-timeout 180 "$@"
  local cid
  cid=$("${stack[@]}" ps -q server)
  node deploy/images.mjs --id "$anchor" apitern-server "$(docker container inspect --format '{{.Image}}' "$cid")"
  curl --fail --retry 12 --retry-connrefused --retry-delay 2 --retry-max-time 60 \
    --connect-timeout 3 --max-time 5 "http://127.0.0.1:${APITERN_SERVER_PORT}/api/v1/ping"
}
start_server
~~~

就绪检查通过后从同一回环地址激活并登录。删除私有配置中的一次性激活码，保持项目名和卷不变，在同一终端运行 `start_server --force-recreate`，再次检查运行镜像、就绪状态和账号。任一步超时或失败时先排查，再继续部署。对外服务须通过受信 HTTPS 入口，设置 `APITERN_IDENTITY_PUBLIC_ORIGIN` 并阻止绕过入口。

需要协作时，在首次执行 config 前向 stack 追加以下内容。RPC 密钥文件须独立生成、供受信服务只读，内容为至少 32 位可打印 ASCII，无内嵌空白。启用后另用 `apitern-collaboration` 和对应容器 ID 核对运行身份。

~~~bash
export APITERN_COLLABORATION_SECRET_FILE=/absolute/private/collaboration-rpc
export APITERN_COLLABORATION_IN_FLIGHT_BYTES=134217728
export APITERN_COLLABORATION_HEADROOM_BYTES=201326592
stack+=(-f deploy/docker-compose.collaboration.yml --profile collaboration)
~~~

使用项目凭据时，另将独立的 32 字节原始主密钥路径赋给 `APITERN_MASTER_KEY_FILE`，设置稳定的 `APITERN_EXECUTION_MATERIALS_KEY_ID`，在 config 前追加 `stack+=(-f deploy/docker-compose.materials.yml)`。容器 UID 10001 需能读取该文件。其他部署方式将它只读挂载并通过 `APITERN_EXECUTION_MATERIALS_MASTER_KEY_FILE` 指向容器内路径。恢复旧库必须使用匹配的原密钥和标识。

### 独立代理和 Kubernetes

- 代理使用随包 `deploy/runner-agent/README.md` 的 HTTPS 引导说明和同目录 agent.env.example。先启动控制端、完成激活，再登记代理、授权分配并启动代理。核对两个容器的实际 `.Image`，角色分别为 `apitern-server` 和 `apitern-runner-agent`。已自行导入镜像并选择别名时，完成 `--files` 后可跳过标准标签的导入和检查。把 `config --images` 中实际选择的名称赋给相应变量，启动前用 `node deploy/images.mjs --id "$anchor" apitern-runner-agent "$(docker image inspect --format '{{.Id}}' "$APITERN_AGENT_IMAGE")"` 核对，控制镜像同理。无需改名。
- Kubernetes 随包 `deploy/k8s/README.md` 使用 `imagePullPolicy: Never`。先在每个可调度节点导入并核对标签，再在单独的私有工作目录复制 deploy/k8s 清单并配置 TLS、网络策略和持久卷。以下为使用 k3s 的节点示例，必须有可信的 OCI 描述符 `descriptorId`。旧 Docker 归档只有 `configId` 时在导入前停止，请向维护者索取带 OCI 索引的同版本交付包。已有同名标签时先核对，遇到重复或不一致立即停止。

~~~bash
set -euo pipefail
expected=$(node deploy/images.mjs --descriptor "$anchor" apitern-server)
[[ "$expected" =~ ^sha256:[0-9a-f]{64}$ ]]
tag=$(node -e 'console.log("apitern-server:"+JSON.parse(require("node:fs").readFileSync("RELEASE.json","utf8")).version)')
server_id() {
  sudo k3s ctr --namespace k8s.io images list |
    awk -v t="$tag" '
      NR==1 && ($1!="REF" || $3!="DIGEST") { exit 1 }
      $1==t || $1=="docker.io/" t || $1=="docker.io/library/" t { if(NF<3 || ++n>1)exit 1; print $3 }
      END { if(NR==0)exit 1 }'
}
id=$(server_id)
if [[ -z "$id" ]]; then
  sudo k3s ctr --namespace k8s.io images import images/apitern-server.tar
  id=$(server_id)
fi
[[ "$id" == "$expected" ]] || { echo 'OCI descriptor mismatch' >&2; exit 1; }
~~~

在已授权的正确集群与命名空间部署后，在原解包目录取 Pod 实际镜像 ID，再查一次清单。身份缺失或不符时停止切换。

~~~bash
id=$(kubectl get pods -l app=apicc-server -o jsonpath='{.items[*].status.containerStatuses[?(@.name=="server")].imageID}')
node deploy/images.mjs --id "$anchor" apitern-server "$id"
~~~

升级或恢复前暂停新提交，按最新版本更新全局调度控制，确认已停用并等待归档完成。使用独立卷演练。保留升级前的数据库、代理账本、密钥、原始标签及完整交付目录。

## 升级和回退

### Windows 目录版

1. 在桌面端保存草稿，停止本机任务，关闭所有窗口、CLI、MCP 和使用这些目录的进程。在线代理的任务要另外查状态。整份备份旧版程序、工作区（包括隐藏文件）和个人配置。新装默认配置在 `%APPDATA%\ApiTern`，有旧配置时继续使用 `%APPDATA%\@apicc\desktop`。一同备份 `%APPDATA%\apicc` 和 `%USERPROFILE%\.apicc`，自定义目录另行保留。备份可能包含凭据和调试数据，要限制访问权限。
2. 将新版解压到另一目录，按上文重新核对。先用工作区副本验证项目、设置和运行历史，再切换快捷方式和 PATH。不要让两个版本同时写入同一工作区或个人配置。
3. 卸载时先退出程序，移走程序目录，移除自行添加的快捷方式和 PATH 条目。保留工作区、配置、备份和单独部署的服务。重新安装时用已核准的完整副本，重新打开工作区并核对持久化的设置。
4. 回退前也按第 1 步保存并停用新版，退出所有关联进程，再另存升级后的工作区和配置。恢复旧版目录、升级前的配置和工作区备份，确认旧入口、项目内容和 CLI 版本。另行核对备份后的更改，必要时重新登录。不要用旧备份覆盖唯一一份新数据。

### 服务端

1. 保留旧安装目录、镜像标识、配置、密钥和匹配的数据库及数据卷备份。先在新目录和新卷上演练恢复。确认服务与数据可以配套回退后再升级。
2. 停止新提交并处理在途作业。先在独立环境核对登录、读取项目、调试收件、历史和执行代理，再决定是否切换。升级期间不要让两个版本向同一数据目录写入。
3. 回退前停止新实例并保留新数据的独立副本，避免把升级后的数据直接交给旧服务。用匹配的旧版本、配置和升级前备份恢复到新卷，核对项目及权限，再切回入口。单独处理备份以后的写入，未经确认不要重放业务请求。

本交付目录不含验收替身、演示账号、业务数据、登录会话或私有密钥。

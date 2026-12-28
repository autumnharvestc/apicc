# 第五阶段基础设施人工复核

2026-12-28 · [模板范围](infrastructure-templates.md) · [实施进度](README.md)

| 对象 | 本次读取的完整 Git 标识 |
| --- | --- |
| S5 候选树 | `7c9a07600ace9cb079458737d709f97d67d71f46` |
| 独审时的对照版本 | `da7d549614b7d1e1e67c0148c31bc737ce61bffa` |
| 交付起点 | `ec16d359568250dd21397a765b2b70c45f9ae8f2` |

**结论**　按两个起点分别读取差异，14 个配置文件的增改范围、原始对象及候选对象均一致。当前 14 项未发现阻止进入人工确认后增量验证的静态缺陷。以下断言均待核实际报告。此次未运行选测、构建、Compose、Maven、验收、安装、网络探测或 CI。未读本机私有配置。未签发执行凭证。

调度阻断修复由另一位独审人核对。派发停止时，若仍有任务且没有先前的失败、取消或阻塞，须记录阻塞，不能将未检查的制品算作成功。

## 复核与绑定

- 核对 `scripts/lib/affected/plan.mjs` 第 71–75、97–99、195–205、213–230 行及 `scripts/lib/affected/rules.mjs` 第 14–22 行。两条基线分别有四份 K8s 模板、三份独立代理模板、环境样例、材料覆盖、POM、三个镜像定义和工作区声明。另两份部署 README 被文档分支提前跳过，另列交叉检查。
- `-AllAffected -Explain` 应逐条对应下表。工具按基线和有序路径的实际文件字节 SHA-256 绑定，两个起点分别取对应预览摘要。下表 Git blob 前 12 位便于定位，不能作为执行参数。工作树换行、字节、路径增删、基线或审核条件变化后重新核对。不得自动沿用预览值、其他起点或树号。
- `scripts/tests/affected.test.mjs` 第 261–330、373 行和 `scripts/tests/release-review.test.mjs` 覆盖未经复核、精确范围、顺序无关、缺文件、缺证据、字节变化、基线变化、Quick、额外模板及未审镜像拒绝。不得用人工摘要绕过缺测试、未执行、失败或未覆盖项。`pnpm-lock.yaml`、`.npmrc` 未变，本轮没有 SDK 锁文件例外。

## 逐文件审查

### 七个独立模板

七项逐项要求 `scripts/tests/deployment-templates.test.mjs`、`scripts/tests/recovery-layout.test.mjs`。代理三项还要求隔离渲染常规与首次启动两种配置。表中“新增”以两个起点为准。

| 路径和候选 blob | 静态核对与风险 | 需验证断言 |
| --- | --- | --- |
| `deploy/k8s/configmap.yaml` · `46f0f74bdf82` | 服务端口 8080，公开源是 HTTPS 根地址，控制地址同源加 `/api/v1`。注册关闭，内嵌调度，H2 位于数据卷。域名或调度模式错误会破坏登录或误触发任务。 | 核 Deployment 的配置映射、Ingress 主机与 TLS 一致，健康端点、管理员激活、会话与旧库恢复分别复查。恢复演练先禁用持久调度并与环境同步。 |
| `deploy/k8s/ingress.yaml` · 新增 `d7202e5abf1c` | 单主机、显式控制器类及 TLS Secret，前缀 `/` 转发内部服务 8080。Ingress 资源自身无法证明 HTTPS 重定向已生效。 | 入口类、证书链、DNS、Host、控制路径和浏览器同源登录逐一核。非 HTTPS 只能被拒绝或跳转。 |
| `deploy/k8s/network-policy.yaml` · 新增 `947c604bb1bc` | 入站仅服务 Pod 的 TCP 8080。命名空间和控制器 Pod 过滤器在同一个来源条目内，同时满足。没有定义出口限制。 | 检查控制器可达、同命名空间错误标签及其他命名空间均拒绝。核 CNI 执行、hostNetwork 和额外叠加放行策略。 |
| `deploy/k8s/service.yaml` · `014a590c62cc` | ClusterIP 无 NodePort，选择器匹配 Deployment，映射到 Pod 命名端口 `http`。单凭 ClusterIP 无法隔离集群内部直达。 | 逐项核对服务名、端口、策略选择器、Pod 就绪探针及未受信客户端不可绕过入口。 |
| `deploy/runner-agent/agent.env.example` · `42a1a7bbcf19` | 控制域名、端口、镜像引用、独立文件位置和稳定材料标识分开。激活数据只在首次注入。源码默认标签不能作为交付身份。 | 样例字段闭集、无额外环境文件或常驻激活值，控制域名与规范 API 地址一致，交付副本替换成同版标签。 |
| `deploy/runner-agent/bootstrap.yml` · 新增 `a8435232357c` | 仅覆盖控制服务的一次性引导字段，缺值即拒绝。恢复已有管理员的卷若重复引导将违反部署流程。 | 合成空库通过首次模式，同卷常规重建撤掉该字段，原账号仍可登录。未提供首次输入时配置应失败。 |
| `deploy/runner-agent/compose.yml` · `66bfe658586f` | 默认只绑回环 HTTPS 8443，控制端独立只读 TLS 和材料挂载，代理只读配置、身份、CA，两个可写数据卷隔离。代理只读根、init、4 GiB 临时目录、30 秒停止期及健康依赖。短格式挂载仍需预查源文件存在和权限。 | 核域名别名、TLS 主机及 localhost SAN、局部 CA 健康探针、非 root 读取、独立账本和无身份串用。服务健康前不启动代理。共用等待参数 180 秒，超时非零且不继续。 |

### 其余七项

| 路径和候选 blob | 静态核对与风险 | 需验证断言 |
| --- | --- | --- |
| `deploy/.env.example` · `8b9f2306f9bc` | 只新增恢复说明及被注释的材料标识，仍为空激活值、关闭注册。单机基础 Compose 未指定绑定时默认所有网卡。 | 核 `deployment.mjs`、单机与材料叠加解析。私有部署显式限制地址。管理员空库首次激活、已有库不重置、会话空闲与退出后失效。 |
| `deploy/docker-compose.materials.yml` · 新增 `93f828a66346` | 独立主密钥源路径必填，只读文件挂载且禁止自动创建宿主路径。标识有默认值，恢复自定义标识须显式传原值。 | 核合并后恰好一个正确挂载和同一可写数据卷，默认与自定义标识，缺失路径、错密钥、错标识均不可误报可用。恢复后核真实授权调用。 |
| `server/pom.xml` · `9ea4f82fabbf` | 仅服务版本从开发快照改到 `0.1.1-alpha`，未改依赖、仓库或插件。须防包名、版本与镜像错配。 | Maven 定向编译或计划中的独立 package，`EnterpriseIdentityTest`、`AdminBootstrapTest`、制品清单和 JAR 内版本与许可。 |
| `Dockerfile` · `269a48b6cfc1` | 根构建上下文。固定 Node 22.19.0 基础摘要和 pnpm 11.21.0 冻结安装，管理端和分享端静态产物进入 Java 21 最终镜像。运行身份 apicc 10001，Java 启动 `/app/app.jar`，数据卷独立。Maven/JRE 来源标签及包源仍是外部构建依赖。 | 核管理端、分享端、Java 输入及协作边界、镜像身份、入口、许可；分别检查单机 HTTP 和代理部署使用局部 CA 的 HTTPS 健康探针。 |
| `Dockerfile.agent` · `1f6d66724fb5` | 固定 Node 构建和运行摘要，只复制指定源码、构建输入及运行包。node 用户，应用目录 `/app`，启动 runner-agent，默认参数指向挂载的部署文件。 | 核平台、运行元组、默认参数、数据卷写权限、进程回收、登记身份不符拒绝和重启恢复。 |
| `Dockerfile.collaboration` · `6796c4239c53` | 固定 Node 摘要，检查同步和协作边界，运行层仅为来源操作安装 Git、SSH 客户端及 CA。node 用户，经 shell 校验堆预算再 exec，RPC 使用私网。 | 核入口和堆字节换算、内存余量、只读秘密文件、无宿主 RPC 映射、私网访问和来源同步工具可用。 |
| `pnpm-workspace.yaml` · `59c4e42e5cac` | 仅修改 Electron 安装说明的独立整行注释。包范围、构建许可与锁解析没有文本改动。 | `release-images.mjs` 必须同时检查只改变整行注释及 YAML 解析深相等。多行标量、配置、锁与安装行为变化不能沿用本结论。 |

## 实际调用链与验收断言

以下为配置依赖和关联脚本，未把它们额外计入 14 项。测试短名均相对 `scripts/tests/`，Java 名称对应 `server/src/test/java/com/autumnharvestc/server/` 下的同名测试类。

### 部署与恢复

| 路径 | 独审观察 | 需从实际执行核对 |
| --- | --- | --- |
| `scripts/lib/affected/deployment.mjs`、`deploy/k8s/secret.yaml`、`server/src/main/resources/application.yml` | 脚本读取受控样例；管理员激活值为空，没有默认密码，空闲时限为正，服务配置为 60 分钟。K8s 私有 Secret 需在目标环境提供。 | `AdminBootstrapTest`、`IdentitySessionTest`、`EnterpriseIdentityTest`，叠加登录、刷新、退出及旧会话失效。样例检查不能证明真实入口会话策略。 |
| `deploy/docker-compose.yml`、`scripts/lib/affected/materials-compose.mjs` | 单机与叠加版都应使用受审样例。单机 `config --quiet` 检查语法，材料脚本再执行真实 Compose JSON 渲染，核对默认和恢复标识、卷来源与权限，不对占位文件解密。 | `materials-overlay.test.mjs`、`ExecutionMaterialsApiTest`，核主密钥恢复、权限反例和旧库。两次解析都需保留，不能只核退出码。 |
| `scripts/lib/affected/runner-compose.mjs` | 检查部署目录和文件为普通实体，样例字段、服务和覆盖层限制后才交给 Compose。临时目录用白名单环境和合成值，常规与引导分别解析，失败仅输出通用诊断。 | `normal` 和 `bootstrap` 两个命令都在实际任务中。验证入口、挂载、激活字段只在首次存在，非法 include、extends、env_file、额外环境项及解析错误必须阻断。 |
| `deploy/k8s/deployment.yaml`、`deploy/k8s/pvc.yaml`、`deploy/k8s/README.md` | 未改 Deployment/PVC，仍为单副本 Recreate、非 root 10001、独立 RWO 数据卷。文档要求可信入口和入口策略先就绪、首次设置引导 Secret、随后移除并重启。 | 新命名空间核首启、重建、同卷登录。停写、确认待归档与调度停用、缩容至零、核实际 PVC，快照恢复到新卷。仅凭 YAML 结构不可确认 CSI、入口、策略与恢复成功。 |
| `docs/deploy.md`、`deploy/runner-agent/README.md` | 冷备读取真实挂载源，恢复演练要求独立副本。独立代理按首启、同卷重建、登记、启动顺序执行。身份采用同目录临时文件，核对应答节点、权限与属主，独占硬链接发布。 | `recovery-layout.test.mjs` 校验文档与清单。另核定时控制的版本交接和单写者、原库非空与字节一致、身份错配或同名竞争不覆盖、失败可人工核对恢复、成功只读，重放登记或重复业务调用为零。 |
| `apps/runner-agent/src/{main,bootstrap,registration}.ts`、`packages/execution/src/contract/runtime.ts`、`server/src/main/java/com/autumnharvestc/server/execution/jobs/RunnerControlService.java` | 身份文件在进程内固定，登记请求与回执都绑定节点，另核会话和控制端。临时故障按阶段最多 5 次且受配置上限约束。身份、证书及鉴权错误不重试。 | `apps/runner-agent/tests/{registration,bootstrap-tls,recovery,e2e-server}.test.ts`，`RunnerControlTest`、`ExecutionJobsApiTest`、execution 的 contract 与 scheduled-jobs-contract。核旧身份或替换文件不会串用，恢复沿用账本，错误诊断无私密数据。 |
| `server/src/main/resources/schema.sql` 和三份边界 JSON | S5 为 `execution_jobs` 补充 `report_abandoned`，启动回填排除已放弃报告。S5 仅改变协作边界，交付区间还改了执行输入及同步输入边界。 | `AccessSchemaUpgradeTest`、`MetadataDurabilityTest`、`ExecutionRetentionTest`、`StressFleetApiTest`、`StressResourceReservationsTest`，重启不重新打开已放弃的传输。另查 Core 类型、execution 两个 Java Schema 检查和协作边界检查各自实际结果。 |

### 镜像、版本与独立装配

- `.dockerignore` 排除根目录私有现场、Git 和已有构建输出。`scripts/lib/affected/release-images.mjs` 导出每个变更镜像到临时 tar，检查配置对象摘要、linux/amd64、运行用户、工作目录、Entrypoint、Cmd 和版本、来源、MIT 标签。该检查用 Dockerfile 派生的审查标识，不加载、不打交付标签。`release-review.test.mjs` 核 root、错入口、旧来源、额外文件拒绝。预期三份镜像都要有真实构建或按规则有效的独立证据。
- `scripts/assemble-release.ps1` 需要干净的 Windows x64 检出、受控 Node 22.19.0、对应上游许可、独立输出和专用 Docker 引擎。装配前核 HEAD，镜像逐一检查目标标签未占用后构建并保存，打完整提交来源标签，结束再次核 HEAD，封存与核验分开。该脚本不提供跨进程标签锁或失败事务回滚，冲突发生前可能已产出部分文件。不得把残留当成完成品。最终提交须由主代理核对，树号不能充当交付提交。
- `apps/desktop/scripts/prepare-electron.mjs`、`apps/desktop/package.json` 和 `apps/desktop/electron-builder.yml` 覆盖首次安装、目录版、错误架构和资源过滤。`desktop-runtime.test.mjs` 核缺失且离线时失败、安装后再验、现成运行时不重装、版本与架构一致。实包另核双击、管理和分享资源、ASAR 入口、声明文件、原生帮助程序及 Electron/Chromium 许可。
- `packages/{cli,core,execution,plugin-sdk}/package.json`、`packages/cli/platform-sdk/package.json`、`apps/{admin-web,collaboration-runtime,desktop,runner-agent,share-viewer}/package.json`、`packages/core/src/version.ts`、`NOTICE`、各包及 JAR 的许可与声明按同版核。`packages/cli/scripts/pack-platform.mjs` 依实际清单精确检查含预发布后缀的文件名。`scripts/package-cli.mjs` 从生产部署递归定位依赖，拒绝越出部署根和复制链接，核运行时字节并保留依赖清单。核 `packages/cli/tests/{cli-package,platform-artifact,create-plugin,plugins-cmd,automation-history,stress-worker}.test.ts` 与插件契约，另验仓库外独立安装和命令启动。
- `scripts/release-inventory.mjs` 第 28–86、316–380、382–492 行。检查公开包依赖版本、导出入口、Windows PE x64、CLI 闭包、桌面 ASAR、运行层有效许可、镜像配置、分层摘要和文件清单。部署目录限定公开文件，源 Compose 去除 build 及本机构建引用，改为版本标签和禁止拉取，K8s 使用 Never，部署检查器和环境样例单独生成。`release-inventory.test.mjs` 需核丢入口、改层、错误架构、错误平台、白化删除许可、夹带私有文件、清单外文件和输出冲突反例。
- `scripts/release-deployment.mjs` 与 `docs/archives/releases/0.1.1-alpha/distribution/README.md`。先从独立渠道核 RELEASE 清单及检查器，再核三份归档和部署目录。三角色全部预检，已有同版同来源同平台同 ID 可复用，任一同名错版或身份不明必须在首次导入前拒绝。每次导入前后再检查，禁止并发重打标签。`--check` 只核已装标签，`--id` 只核指定角色的实际运行 ID，ctr 需可信描述符。`release-deployment.test.mjs` 应覆盖链接根、链接入口、目录夹带、归档漂移、错版、未知平台、新旧存储 ID 及导入后复查。运行身份、真实安装与恢复仍须实机确认。

### 独立验收包与选测边界

| 路径 | 风险与需核断言 |
| --- | --- |
| `scripts/acceptance/verify-files.cmd`、`verify-files.mjs`、`workspace-template.mjs`、`scripts/tests/fixtures/row-template.mjs` | 用独立 SHA256SUMS 摘要和检查器内置最小清单，拒绝重名别名、链接、缺失、空必需入口与多余文件。只有显式运行后核查才允许排除运行目录。`acceptance-identity.test.mjs` 另核双代理与远程启动脚本不可同时从清单及实物删除。`acceptance-workspace.test.mjs` 核升级只写新副本，实际模板行顺序、控制组与负例保持可复验。 |
| `scripts/acceptance/image-identity.mjs`、`load-images.mjs`、`load-images.cmd` | 此包合并归档包含控制、代理、协作、夹具四个角色。核四份标签、平台、完整来源、独立构建记录、归档索引及配置关系。导入前清点全部同名标签，混合同名错版与缺项应零导入。全匹配不导入，导入后重核。`acceptance-identity.test.mjs` 还需覆盖无来源标签但有可信独立回执和回执不符两种情况。四角色结论不可抵扣三镜像交付验收。 |
| `scripts/acceptance/wire-online.mjs`、`session-cleanup.mjs` | 只改受审模板的确定边界，拒绝未知入口。独立运行标记、会话目录、回环端口及资源名共同限定归属，删除前复核标签。`acceptance-cleanup.test.mjs` 检查误标、遗留端口、容器、卷和网络，失败后只重试原失败会话。日志和合成凭据只留隔离场，外发材料需脱敏。 |
| `scripts/acceptance/cli-portable/{read-selection,read-guards,read-mcp,run-sample,remote-check}.mjs` | `acceptance-selection.test.mjs`、`acceptance-guards.test.mjs` 核独立分页游标、完整项目和资产引用、版本、只读能力、跨项目拒绝、零收件和唯一历史、撤销后旧连接及新连接拒绝。实包仍需对照用户入口、真实收件、保存定义和相同执行 ID 历史。 |
| `scripts/ci160-contract-practice.mjs`、`scripts/tests/ci160-contract-practice.test.mjs` | 仅交付区间另含此变化。交付模板读回比对与生成分开，检查不得修改输入，新副本再核原模板及约定业务值。 |
| `scripts/lib/affected/{rules,plan}.mjs` 及关联用例 | 两起点的规则演进不同。需逐项核 `affected.test.mjs` 以及 `affected-{delivery,receipts,scheduling,proofs,metrics}.test.mjs` 的实际状态和证据归属。复核调度用例由独立于派发补丁的审核者完成。`scripts/prepare-git-fixture.mjs` 和 `scripts/tests/f7g-acceptance.test.mjs` 在本次候选相对开发起点无改动，另一个树上的拉取重试不得算入本候选。 |

## 剩余限制

1. `plan.mjs` 的文档跳过先于规则匹配。两份部署 README 和 `docs/deploy.md` 自身不会触发冷备规则。本树另有七份模板及新增测试，当前组合已有对应候选。后续仅改说明时需人工核对和补选。
2. 工具镜像检查、合并配置解析和模板单测不证明真实安装、健康等待超时、登记落盘、管理员会话、材料可恢复、网络隔离、冷备恢复或真实调用结果。需分别查现场版本、权限、收件和历史，集群未验须单列。不能将静态审查写为实机通过。
3. 保留增量报告、独立打包与验收、完整门禁、远端 CI 的各自状态。最终候选若引入新的配置、实际字节或基线变化，主代理应对变更部分重新核对和显式确认。


## 主树集成复核

开发起点为第四阶段提交 `67e1c695`。开发预览命中其中 13 个路径，另 1 个材料挂载模板已在上一阶段提交。交付全增量按 CI170 的 `ec16d359` 重新计算，共 14 个路径。逐项核对上表的 Git 对象和实际工作区，14 个文件的规范化内容全部对应。实际交付摘要为 `0b9abf668fe4d502bbd31c9884c71fb8c526e444af39f30db96ddcffe6b269c4`，仅对这一基线、路径集和工作区字节有效。独立复核时的 `da7d5496` 仍保留用于还原历史，未充当本阶段开发起点。

本阶段开工重新查询 CI 遇到 HTTP 403。保留已核实的同分支交付起点，没有用本次失败查询推进基线。构建 Core、类型检查、执行层两个 Java 入口、协作指纹和相关依赖共 10 条定向检查成功。普通增量对该范围报配置阻断，改用已核对配置的交付范围，不缩减测试。

随包官方示例不在工作区的常规测试目录中。另取本次源码和配套 SDK 在独立副本中编译，实际运行示例自身的 7 项契约测试均通过。此项不抵扣压缩包与独立安装检查。随包脚本的三份定向用例另在第四阶段通过，本阶段仍将 CI 阶段检查显式纳入增量。

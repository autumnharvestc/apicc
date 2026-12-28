# 交付物组装与核验

2026-12-27 · 对应 RA-11、12、18、28、29 和 ZQ-11 · [复验条件](../retest.md) · [交付说明](README.md)

0.1.1-alpha 是产品预发布版本。契约、存储和插件 API 的协议号独立维护。交付结构固定为 Windows x64 桌面和便携 CLI、五个 npm 包、三个 Linux amd64 镜像。合成工作区、Git 替身、演示账号和检查器留在独立的验收包。

## 组装

1. 在全新、干净的 Windows x64 检出使用固定提交。安装 Node 22.19.0、pnpm、PowerShell 7（当前 CI 使用 pnpm 11.21.0，Windows 冷装复验另用 12.8.1），准备 tar 和空闲的 Linux 容器构建环境。使用同一份 Node 发行目录的 node.exe 和 LICENSE。执行 `pnpm install --frozen-lockfile` 和 `pnpm -C apps/desktop prepare:electron`，核对实际运行时版本、平台与架构。缺二进制时的镜像与离线缓存见[桌面首装](../../../../../README.md#从源码构建桌面目录版)。先核对生产数据库、服务及代理的独立部署要求。
2. 运行 `node scripts/release-inventory.mjs --source` 检查版本和随附声明。在构建前保存提交号。项目发布方需要在可信的干净环境完成组装，不在个人工作区拼入旧 dist，不对已有标签覆盖写入。
3. 使用 `pwsh -NoProfile -File scripts/assemble-release.ps1 -NodeLicense <Node发行目录的LICENSE路径>`。可用 `-OutputRoot` 指向仓库外的新目录。便携 CLI 从本次按锁安装的 pnpm 工作区提取运行依赖，要求默认的隔离布局。此步不重新解析版本、不需要额外的仓库元数据。读取命令输出末尾的候选路径。上层的 packed 是中间结果，不分发。若步骤失败应保留失败证据，在新的隔离环境重做。
4. 记录 RELEASE.json 的 SHA-256，和发布提交一起通过独立可信渠道留存。复验前先按独立摘要核对清单，再在同一提交的干净检出调用 `node scripts/release-inventory.mjs --verify <候选目录>`。摘要核对与真实安装、升级和回退是分开的判据。不要用重建清单的方式处理不匹配。

## 部署模板

2026-12-28，RA-18、RA-30、RA-31。组装入口在候选根目录的 deploy 下逐件复制公开模板和仅依赖 Node 内置库的镜像核对工具，排除私有环境、凭据和会话。交付副本从本批版本生成镜像引用，移除 Compose 构建段，禁止网络拉取。源码模板继续用于本地构建。封存和复核均逐件比对模板与白名单，文件摘要进入 RELEASE.json。

离线主机按[交付镜像](README.md#交付镜像)核清单、归档、已有标签和部署后身份。同名但身份不同的镜像不覆盖。用户自行配置的镜像别名保留，切换前后分别回读镜像 ID。合成清单的定向验证及 Compose 配置解析不能代替实际导入、服务就绪、注册、卷恢复或目标 Kubernetes 环境。

0.1.1-alpha 隔离集成候选在 Node 24.21.0 执行 `node --test scripts/tests/release-deployment.test.mjs`，5 项通过。另用 `node --test --test-name-pattern="inspects the real tar entries|RA-18/ZQ-11 release input|rejects the wrong platform" scripts/tests/release-inventory.test.mjs` 核 3 项通过。基础服务、协作加材料、代理常规及首次引导在临时合成配置下分别通过 `docker compose config`，镜像指向配套版本且无构建或拉取。此次未执行真实镜像加载或集群操作，打包运行时仍按 Node 22.19.0 要求核准。

## 逐件检查

| 实物 | 必查证据 |
| --- | --- |
| Windows 目录 | 对照 Windows x64、app.asar 内入口和版本、Electron 和 Chromium 声明。无桌面缓存首次启动，真实 IPC、打包后工作进程、关闭回收和重启，再用隔离的旧工作区副本升级并验证回退 |
| 便携 CLI | 用外部新目录和独立配置启动，检查版本、原生依赖、离线工作区、留存结果、stdio 重连、退出码及禁用插件。保留 dependencies.json 及实际运行库声明 |
| npm | 核对 bin、exports、类型入口和项目许可。独立安装并编译调用平台 SDK，真实生成和装卸插件。相同 execution 包在 Windows 和 Linux 两边核摘要、独立安装和读取 Git |
| 三镜像 | 对照每个镜像的配置摘要、架构、源码提交和全部层。在无旧镜像的环境分别导入 tar，核对真实加载的 ID 与容器运行 ID，验证 /app 下许可、TLS、旧卷恢复、代理注册、调度与协作。保留第三方包和基础镜像的声明 |
| 边界 | 业务数据、会话、私有密钥、验收替身与真实制品分离。清单检查已知风险文件名，仍需复核实际提交、内容以及每项安装测试。仍欠验证的环境写入[复验记录](../issues/evidence.md) |

组装脚本仅在本机生成候选，不上传包、不发布版本、不推送镜像。任何缺失、未验证或无法回滚的分项均不得计为通过。

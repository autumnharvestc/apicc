# apicc 服务端

在线协作服务端（Spring Boot 3 + H2）：账号、工作区、成员与 ACL 管理，工作区文件同步（推送 / 拉取）。与本地优先模式互补——工作区内容（含文件版本字节）统一存于 H2 元数据库（`file_versions.content` 列），经桌面端在线模式读写。

## 环境要求

- **JDK 21**：`JAVA_HOME` 须指向 JDK 21（Windows 示例 `set JAVA_HOME=C:\Program Files\Java\jdk-21`）。PATH 里的 `java` 若低于 21，服务端无法启动。
- **Maven**：推荐直接用仓库自带 wrapper（`server/mvnw` / `server/mvnw.cmd`，首次运行自动下载钉版的 Maven 3.9.9，无需预装）；也可使用本机自备的 `mvn`。
- **镜像**：所有 mvn 命令统一以 `-s` 指向 `server/.mvn/settings.xml`（Maven Central 一律走 Aliyun public 镜像）。wrapper 的 Maven 分发包取 Aliyun central 仓库同构件 URL（`https://maven.aliyun.com/repository/central/org/apache/maven/apache-maven/3.9.9/apache-maven-3.9.9-bin.zip`，sha256 已钉在 `server/.mvn/wrapper/maven-wrapper.properties`）——官方 archive.apache.org 的该归档路径已 404，勿改回。

## 测试与打包

```bash
# 任意目录、本机 mvn（CI 同口径）
mvn -s server/.mvn/settings.xml -f server/pom.xml test

# 或经 wrapper（在 server 目录内）
cd server
./mvnw -s .mvn/settings.xml test          # Windows：mvnw.cmd -s .mvn/settings.xml test
```

```bash
# 打出可执行 jar（spring-boot repackage 产物：target/apicc-server-*.jar）
mvn -s server/.mvn/settings.xml -f server/pom.xml -DskipTests package
```

## 启动

默认监听 **8080** 端口。三种方式任选：

```bash
# 1. 本机 mvn 直接运行
mvn -s server/.mvn/settings.xml -f server/pom.xml spring-boot:run

# 2. wrapper 运行（server 目录内）
cd server && ./mvnw -s .mvn/settings.xml spring-boot:run

# 3. 打包后以 jar 运行
java -jar server/target/apicc-server-0.1.1-alpha.jar
```

就绪自检：`GET /api/v1/ping` 返回 `{"status":"ok"}`。

容器化部署（Docker Compose / k8s，含首个管理员引导与数据卷说明）见 [docs/deploy.md](../docs/deploy.md)。

## 配置项

| 配置键 | 默认值 | 说明 |
|---|---|---|
| `server.port` | `8080` | HTTP 监听端口 |
| `apicc.server.console-dir` | `./console` | 管理后台静态产物目录（相对运行目录；部署见「管理后台部署」节） |
| `apicc.server.allow-registration` | `false` | 是否开放注册；`false` 时仅已有账号可登录（部署线 D5 默认关，批量拉人时临时开启） |
| `apicc.server.admin-username` | 空 | 首个管理员用户名（部署线 D6：仅用户表为空时生效；未设则 `admin`） |
| `apicc.server.admin-password` | 空 | 可选初始口令，和激活码二选一 |
| `apicc.server.admin-activation-code` | 空 | 一次性激活码，有效 30 分钟，详见[部署说明](../docs/deploy.md) |
| `apicc.server.token-ttl-days` | `30` | 登录令牌有效期（天） |
| `apicc.id-generation` | `identity` | 实体 id 生成策略；仅接受 `identity`（数据库自增，其他值启动即失败）。外部策略（如雪花）不走此开关：定义自定义 `IdGeneration` Bean 即覆盖默认实现（无需 `@Primary`，注册即生效）；本配置项仅在走默认实现时做 fail-fast 校验 |

覆盖方式为命令行参数 `--配置键=值`（或改 `server/src/main/resources/application.yml`）。注意：`apicc.server.*` 三项经 `@Value` 按精确键名注入，Boot 的驼峰 relaxed binding 不适用，但下划线大写风格的环境变量可用（Spring 会做 `.`/`-` → `_` 的名称翻译，如 `APICC_SERVER_CONSOLE_DIR`、`APICC_SERVER_ALLOW_REGISTRATION`、`APICC_SERVER_TOKEN_TTL_DAYS`；`SERVER_PORT` 等标准变量仅对 `server.port` 生效）：

```bash
java -jar server/target/apicc-server-0.1.1-alpha.jar \
  --server.port=9090 \
  --apicc.server.allow-registration=false
```

## 数据目录

默认 `./server-data/`（相对 java 进程的运行目录），**只放一个文件**：

```
server-data/
└── metadata.mv.db            # H2 元数据库（单文件）：用户 / 令牌 / 工作区 / 分组 / 项目 / ACL / 文件版本（含内容字节）
```

工作区内容不再是磁盘目录树：文件字节存在元数据库 `file_versions.content` 列里，内容经桌面端在线模式读写，形态由服务端管理。

两点注意：

- 元数据库路径默认按 `jdbc:h2:file:./server-data/metadata;WRITE_DELAY=0`（相对运行目录）解析；需整体挪机时建议停服后连同运行目录一起处理，或同步改 `application.yml` 的 datasource url（或以 `SPRING_DATASOURCE_URL` 环境变量覆盖）。持久库在首次使用前及每条新物理连接初始化时归一为零延迟写入，增加提交 I/O；自定义非零值不保留。自定义初始化 SQL / INIT、自定义连接检测 SQL（含安全 SELECT，应改用 JDBC isValid）和不受支持的 datasource 会启动失败，详见[部署持久化边界](../docs/deploy.md#元数据持久化边界)。
- 备份 = 停服快照 `server-data/metadata.mv.db`（H2 建议停服拷贝，避免写入中途取到不一致快照；或直接备份整个 `server-data/` 目录——里面只有这一个文件）。

**旧库升级**。0.x 不承诺任意旧版自动迁移。UUID 字符串主键与数字主键等布局不兼容，幂等 DDL 不会重建旧表。先停写，备份原目录与独立密钥，记录版本和校验值，再按[独立恢复步骤](../docs/deploy.md#数据与备份)用副本核对登录、项目和一次受控写入。升级失败须停新版，用原程序、原库或未修改的备份和配套密钥回退。不兼容时保留旧库及旧版只读查阅手段，用新目录初始化并另行评估迁移，避免覆盖或清空用户数据库。

## 管理后台部署

服务端自带 Web 管理后台（SPA）静态托管：同一进程同时服务 `/api/**` 与控制台页面。产物外置于磁盘目录，可独立于 jar 更新。

1. **构建控制台**（仓库根目录执行）：

   ```bash
   pnpm install --frozen-lockfile
   pnpm -C packages/plugin-sdk build
   pnpm -C packages/core build
   pnpm -C packages/execution build
   pnpm -C apps/share-viewer build
   pnpm -C apps/admin-web build
   ```

2. **放置产物**：把构建产物放入 **jar 运行目录**的 `console/` 下（与 `server-data/` 同级，即 `apicc.server.console-dir` 默认值指向的位置）：

   ```bash
   mkdir -p console
   cp -r apps/admin-web/dist/. console/
   ```

3. **验证**。本机访问 `http://localhost:8080/`，远程通过可信同源 HTTPS 入口访问。核对登录、`/workspaces` 深链、刷新续用和退出。反向代理需设置 `APICC_IDENTITY_PUBLIC_ORIGIN` 并阻止直连后端，详见[部署说明](../docs/deploy.md#首次登录与管理员账号)。

注意：

- `console/` 缺失（目录不存在或无 `index.html`）时，`/` 与控制台深链返回 404 `{"code":"console_not_found",...}` 及引导文案；`/api/**` 完全不受影响。启动期不扫描该目录——产物在运行中放入 / 替换即时生效，无需重启。
- 产物目录可用 `--apicc.server.console-dir=<路径>`（或环境变量 `APICC_SERVER_CONSOLE_DIR`）改指向，相对运行目录或绝对路径均可。
- **开发模式替代方案**：`pnpm -C apps/admin-web dev` 启动 vite dev server，其已按约定把 `/api` 代理到本地服务端 `http://localhost:8080`——无需构建产物，本地起一个服务端即可前后端联调。
- **勿用符号链接放置产物**：静态解析的目录越界校验按 URL 路径前缀比较，`console/` 内的符号链接若指向目录之外，目标内容仍会被读出；请用普通目录复制放置，且不要让 `console/`（或其内部条目）以 symlink 指向敏感位置。

## 与桌面端对接

桌面端在线模式的「服务器地址」填 `http://<主机>:<端口>`（本机默认即 `http://127.0.0.1:8080`，末尾斜杠可省略）。注册账号 → 登录 → 创建工作区或以成员身份加入 → 即可在桌面端推送 / 拉取工作区文件。跨机部署时放行服务端端口即可，客户端无需额外配置。

## 可选项目协作

Java-only启动保持原状；外链listener和有限Node宿主均默认关闭。部署/本机示例、配置默认与范围、独立 `APICC_SHARE_VIEWER_DIR`（默认 `./share-viewer`，禁止与console-dir混放）、RPC私网/秘密、真实资源限制、成员生命周期A、CAS/回包对账及完整备份恢复见[项目协作说明](../docs/f7f-collaboration.md)。viewer由独立构建/交付复制，不由Maven下载或classpath回退。完整Java测试中的真实Node组合夹具必须先构建Core/runtime/viewer并显式提供支持的Node，CI和根门禁已声明这些前提；单独Java产品启动不依赖它们。

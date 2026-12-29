# ApiTern 第三方依赖许可审计

2026-12-29 · 产品 0.1.1-alpha · 交付起点 CI171 / dc66ca68 · 声明批次开发起点 59fa0c01 · [逐项证据](evidence.md)

## 结论与边界

[NOTICE](../../../../../NOTICE) 是统一随包声明。规范化为 LF 后，文件摘要为 `8d8764a4a30da1599b5208ba6c7d7263a7bebfb35757fdb0db0492495d7bed90`。54 组独立正文按内容复用。覆盖核验到的应用层组件，列出 271 个 npm 包版本和 58 个服务端直接打入的 JAR。不同载体复用同一包时合并一行，额外保留解析过或可能已预打入的前端依赖，以加号区分。不能将这些行数相加解释为一个用户安装了多少包。原始文档和构建脚本的许可范围由 [LICENSE](../../../../../LICENSE) 和 NOTICE 说明。

发现的缺口包括网页收件方拿不到开发机的依赖目录、图标包缺少授权正文、部分 Java 包只在上游标注许可、镜像带有开发工具。已经补上可定位的文本、来源和校验。**这次审计不构成对所有二进制、镜像或商标的无风险承诺。** 正式对外分发镜像前仍需完成下文的源码与原生依赖核准。

## 核查到的实际分发范围

| 载体 | 证据及取舍 | 署名和条款 |
| --- | --- | --- |
| 桌面界面、预加载 | Vite 最终块分别识别 35、6 个包版本，额外保留解析图及 Vue Flow 已打入的 D3、VueUse 等防遗漏项目 | 随 Windows 目录提供 `resources/apicc/NOTICE` |
| 管理端、只读分享 | Vite 最终块分别 30、5 个，含补充项分别 46、6 个。实际交付 JS 内嵌相应条款，分享页仍为原有 3 文件 | 构建时比对名称、版本、许可和可获得的实际正文，缺失即阻断。不会向浏览器发出原始许可清单请求 |
| 桌面主进程 | 实读 Windows 的 app.asar，识别 23 个第三方包版本，另保留 Electron 44.1.0 和 Chromium 通告 | `LICENSE.electron.txt`、`LICENSES.chromium.html` 与 NOTICE 同包 |
| CLI、MCP 与 SDK | Windows 便携目录共 152 个实例，扣除 4 个工作区包后 148 个实例，去重 119 个第三方包版本。5 个库及命令行 npm 分发包保留项目许可和声明 | 96 个引用实际文件的 CLI 包逐个比对正规化正文摘要，其余使用内嵌文本。Node 22.19.0 保留 `LICENSE.node.txt`。通过 npm 另行安装的模块继续适用上游许可 |
| 代理、协作 | 对现有 CI171 两个 Linux amd64 镜像离线只读核查。两者各有相同的 123 个 npm 包版本，包含 Vite、Vitest、TypeScript 与 Lightning CSS 等构建或测试工具 | 各有 97 个包引用的 98 份正文按包核对，其余由 NOTICE 补足。外层镜像沿用 `/app/NOTICE`。不假设开发依赖都不会分发 |
| Java 服务 | 实际 Spring Boot JAR 内 58 个库。57 个以本机 Maven 库的同字节 JAR 和对应 POM、父 POM 复核。另一个 jarmode-tools 以内部许可核对。40 个带声明材料，逐一定位其中 85 个文件，18 个补充正文或来源。加载器另行列明 | JAR 的 `META-INF/apicc/NOTICE`、各库内部原文及补充条款。额外核对内嵌的 Gson、JCIP、Angus、GData、Commons Validator、Spring 重打包项、Jackson 数值库与 H2 的 LZF 声明 |

npm 声明按包版本分为 MIT 230、ISC 20、BSD 三条款 8、Apache 2.0 4、BSD 两条款 3、MIT-0 和 MPL 2.0 各 2、Blue Oak 与 CC0 各 1。Java 顶层库中 Apache 2.0 为 48，MIT 和 EDL 各 2，BSD 三条款 1，其余 5 个逐项保留上游多重许可。本机开发依赖目录另查到 558 个不同 npm 包版本，含工具和缓存，不能用它替代发行清单，也不代表跨平台所有可选安装项。

## 许可证据与补充材料

- 两个 Ant 图标包仅带 MIT 标识。依据发布时 gitHead 定位 [icons-vue 7.0.1](https://github.com/ant-design/ant-design-icons/blob/a8b4733c27d0c49efe298e4a30146af0d91b10b3/LICENSE) 与 [icons-svg 4.6.0](https://github.com/ant-design/ant-design-icons/blob/7f2516ac91226d2b41f93b35cb5197c8d94f7189/LICENSE)，保留 Ant UED 原署名和条款。两个 Vue Devtools 版本分别使用 [6.5.0](https://github.com/vuejs/vue-devtools/blob/01e7c2135336fa25de11a31749aadd50b2dee94a/LICENSE) 与 [6.6.4](https://github.com/vuejs/vue-devtools/blob/df6ab6bb7791a7a525a97990de73b3ea5e9a1941/LICENSE) 的原文。
- 原生绑定补查 [keyring](https://github.com/Brooooooklyn/keyring-node/blob/1635ed458e8349ba28233728a8238ad99a5b2817/LICENSE)、[Rolldown](https://github.com/rolldown/rolldown/blob/v1.2.6/LICENSE)，补上 [saxes](https://github.com/lddubeau/saxes/blob/211fa0ebec9b628affc09219199639887174bfc3/LICENSE)。[stackback](https://github.com/shtylman/node-stackback) 声明 MIT，未提供单独的版权行，以包作者和 MIT 条款明确区分，另留原文件内 V8 的声明。没有自行编造版权年份。
- H2 2.3.232 保留 [MPL 2.0 或 EPL 1.0](https://h2database.com/html/license.html)。Logback 按 **1.5.18 的父 POM 和源码头**记录 EPL 1.0 或 LGPL 2.1。[当前项目说明](https://logback.qos.ch/license.html)与此版本文字存在差异，不能直接用最新网页改写发行版本。Jakarta Annotation、Mail 保留各自的 EPL 2.0 和附条件的次级许可。应用层多重许可按对应的 EPL 路径保留材料，原有许可选项不被移除。参考 [EPL 1.0](https://www.eclipse.org/legal/epl-v10.html)、[EPL 2.0](https://www.eclipse.org/legal/epl-2.0/) 和 [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0.html)。
- 已留存 H2、Logback 两个模块、Jakarta Annotation 与 Mail 共五份版本对应的源码包，以及 [Lightning CSS 对应提交](https://github.com/parcel-bundler/lightningcss/tree/1d680fa14e9a089c92dc0929f869d6757ae91c30)的归档。NOTICE 提供获取地址和校验信息。备份保留在本地，不等于已向收件人持续提供。下载地址须在发布时复核，尤其是 [MPL 2.0 第 3 节](https://www.mozilla.org/en-GB/MPL/2.0/)和 EPL 的源码获取条件。

## 实包复核

- Windows 目录重新构建，启动成功，品牌图形可见，9 档 ICO 图像在 EXE 内逐个匹配，app.asar 的 23 个外部包逐个对照清单。保留 Electron 和 Chromium 的独立声明。桌面分享资源与网页装配相同。
- 重新装配的便携 CLI 逐一核对 152 个实例。重新生成的 5 个 npm 归档、CLI、桌面 resources/apicc 和 Maven 离线重建 JAR 的 META-INF/apicc 均与本批根 NOTICE 一致。读回 JAR 内 85 份引用文件。构建与打包复查不代表运行了全部业务用例。
- 管理页及分享页实际构建 JS 包含相应正文。Electron 以原 CSP 运行只读页面，以合成管理服务复核两种语言和窄屏品牌区域。检查覆盖源清单、运行时标题和交付文件，没有借用旧 JAR 的声明作为重建证据。
- 三个镜像的依赖取证来自 CI171 现有镜像，采用无网络、只读、禁止拉取的临时容器。不改动用户已有镜像。新声明交付路径按三个 Dockerfile 的最终复制步骤和发布层级核验测试复查，尚未对新版本的三个正式候选镜像作实包声明确认。
- 独立审核补核内嵌库、授权正文错配、缺文件及原文被替换的反例。Windows CI 阶段增加图标与声明检查。正式推送及发版时仍需分别核实 CI 和目标制品。
- 首次开发增量 `0146dcd5-9722-4fcb-81fc-6bd084d341e8` 拦下了桌面构建的条件依赖 `@vue/devtools-api@6.5.0`。常规打包未输出该模块，Vitest 中的 Vite 构建保留了它。其 MIT 原文和署名此前已随 UI+ 分发。修正声明核对与打包的匹配差异，复验原失败命令 6 项及声明检查 5 项通过。仅相同端、相同版本和相同许可的补充项适用，仍校验所提供的原文。单独变更根声明、构建读取的声明副本或许可插件也触发桌面构建检查。

## 维护与发布复查

1. 依赖、锁文件、打包条件或镜像变化后，以相同平台重新提取。前端对照 Vite 的 build.license JSON、模块图和供应商包内已捆绑的代码。Windows 对照 app.asar、CLI 的 dependencies.json 与实包文件。镜像核实实际文件系统和所有命名空间。JAR 从 BOOT-INF/lib 逐层核对 POM、LICENSE、NOTICE、COPYING、第三方文本及重定位依赖。
2. 更新根 NOTICE。每行保留准确包版本、适用载体、许可及正文编号或包内原始路径。正文摘要取去除 CR、首尾空白和行尾空白后 UTF-8 文本的 SHA-256 前 16 位，仅用于发现漂移。同步至 packages 下 cli、core、execution、plugin-sdk 以及 server/src/main/resources/META-INF/apicc 的 NOTICE，平台 SDK 打包时自动复制根文件。执行 `node scripts/release-inventory.mjs --source` 并复核浏览器构建和便携目录。自动检查不能推断新引入的内嵌代码许可。
3. 当前服务器镜像为 78 个 Alpine 包，代理与协作分别有 88、119 个 Debian 包。核见 Java legal 目录、Node 发行许可与 Debian 的版权文件。Alpine 未见统一的 /usr/share/licenses 目录，包数据库不能替代许可原文。正式分发实际镜像前，按镜像摘要补齐操作系统、Git、OpenSSH、JRE、Node 附带工具链等适用的许可证、版权说明、对应源码与构建材料。按适用版本分别复核 [Git 的 GPL v2 第 3 节](https://github.com/git/git/blob/master/COPYING)与 [GPL v3 第 6 节的源码提供方式](https://gcc.gnu.org/onlinedocs/libstdc%2B%2B/manual/appendix_gpl.html)。原生模块与运行时的内部静态链接库仍需供应商物料清单或进一步核实。没有把这几项计成完整法律放行。
4. 本次未改变镜像基础层与依赖安装逻辑。代理和协作镜像建议在独立变更中裁减实际不需要的工具，验证原生模块、运行时身份和离线启动后再更新物料清单。当前不以裁剪依赖的方式冲销审计发现。

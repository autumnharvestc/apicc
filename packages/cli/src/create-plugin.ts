import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { validatePluginManifest, type PluginManifestV1 } from "@apitern/plugin-sdk";

const NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/i;
const NAME_PREFIX = "apitern-plugin-";
const hostVersion: string = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

export interface CreatePluginResult {
  dir: string;
  files: string[];
  warnings: string[];
}

/** Generate a local V1 author package; validate inputs before creating its directory. */
export function generatePluginPackage(name: string, targetDir: string): CreatePluginResult {
  if (!NAME_PATTERN.test(name)) {
    throw new Error(`插件名不合法: ${name}（须匹配 ${NAME_PATTERN}，如 apitern-plugin-demo）`);
  }
  const dir = join(targetDir, name);
  if (existsSync(dir)) throw new Error(`目标目录已存在: ${dir}`);
  const id = `local.${name.toLowerCase()}`;
  // One metadata object supplies the static admission manifest and the ESM definition.
  const manifest: PluginManifestV1 = {
    manifestVersion: 1, id, name, version: "0.1.0", apiVersion: 1,
    engines: { apitern: ">=0.1.0 <0.2.0 || =0.1.1-alpha" }, entry: "./dist/index.js",
    capabilities: ["assert", "reporter"],
    contributions: [
      { kind: "assert", id: `${id}/assert.has-field` },
      { kind: "reporter", id: `${id}/reporter.text` },
    ],
  };
  const checked = validatePluginManifest(manifest);
  if (!checked.ok) throw new Error(`插件名不能形成合法 V1 命名空间: ${name}（${checked.problems.map(p => p.reason).join("；")}）`);
  const warnings = name.startsWith(NAME_PREFIX) ? [] : [`插件名建议以 ${NAME_PREFIX} 为前缀（命名约定，非强制）`];
  const files: Array<[string, string]> = [
    ["package.json", renderPackageJson(name)],
    ["apitern-plugin.json", `${JSON.stringify(manifest, null, 2)}\n`],
    [join("src", "index.ts"), renderIndexTs(manifest)],
    [join("test", "contract.test.ts"), renderContractTest(name)],
    ["tsconfig.json", renderTsconfig()],
    ["README.md", renderReadme(name, id)],
  ];
  mkdirSync(dir, { recursive: true });
  for (const [rel, content] of files) {
    const file = join(dir, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  return { dir, files: files.map(([rel]) => rel), warnings };
}

function renderPackageJson(name: string): string {
  return `${JSON.stringify({
    name, version: "0.1.0", description: "ApiTern SDK V1 断言与文本报告器示例", type: "module",
    keywords: ["apitern-plugin"], license: "MIT", main: "./dist/index.js", types: "./dist/index.d.ts",
    exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" }, "./apitern-plugin.json": "./apitern-plugin.json" },
    files: ["dist", "apitern-plugin.json"],
    scripts: { build: "tsc -p tsconfig.json", test: "vitest run" },
    peerDependencies: { "@apitern/plugin-sdk": "^0.1.0 || =0.1.1-alpha" },
    devDependencies: { "@apitern/plugin-sdk": hostVersion, "@types/node": "^26.4.0", typescript: "^5.9.2", vitest: "^4.1.11" },
    engines: { node: ">=22.19.0" },
  }, null, 2)}\n`;
}

function renderIndexTs(manifest: PluginManifestV1): string {
  return `import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { definePlugin, type AssertContributionV1, type PluginManifestV1, type ReporterContributionV1 } from "@apitern/plugin-sdk";

// Keep this metadata equal to apitern-plugin.json when changing declarations.
const manifest = ${JSON.stringify(manifest, null, 2)} satisfies PluginManifestV1;

const hasField: AssertContributionV1 = {
  kind: "assert", id: manifest.contributions[0].id,
  descriptor: { targets: ["bodyJson"], expectedFormat: "text", expectedRequired: true },
  evaluate(actual, expected) {
    const pass = actual !== null && typeof actual === "object" && !Array.isArray(actual)
      && expected !== undefined && Object.hasOwn(actual, expected);
    return { pass, message: pass ? "包含字段" : "缺少字段" };
  },
};

const textReporter: ReporterContributionV1 = {
  kind: "reporter", id: manifest.contributions[1].id, supports: ["collection", "workflow", "suite"],
  async render(report, outDir) {
    const file = resolve(outDir, "${manifest.name}-report.txt");
    const counts = (value: typeof report.rows) =>
      \`总计 \${value.total} · 通过 \${value.passed} · 失败 \${value.failed} · 跳过 \${value.skipped}\`;
    const lines = [report.title, \`执行行：\${counts(report.rows)}\`];
    if (report.logical) lines.push(\`逻辑结果：\${counts(report.logical)}\`);
    if (report.requestFacts) lines.push(\`请求事实：开始 \${report.requestFacts.started} · 完成 \${report.requestFacts.completed} · HTTP 交换 \${report.requestFacts.httpExchanges}\`);
    for (const diagnostic of report.diagnostics) lines.push(\`诊断：\${diagnostic}\`);
    const readText = (value: unknown): string | undefined => typeof value === "string" && value.trim() ? value : undefined;
    const categories = new Map([["transport", "传输失败"], ["http", "HTTP 失败"], ["script", "脚本失败"],
      ["assertion", "断言失败"], ["extraction", "提取失败"], ["config", "配置失败"], ["aborted", "已中止"]]);
    for (const row of report.cases) {
      if (row.passed !== false) continue;
      lines.push(\`失败用例：\${readText(row.caseName) ?? "名称未提供"}（用例 ID：\${readText(row.caseId) ?? "未提供"}）\`);
      const category = readText(row.failureKind);
      if (category) lines.push(\`  类别：\${categories.get(category) ?? category}\`);
      let hasReason = false;
      const error = readText(row.error);
      if (error) { lines.push(\`  原因：\${error}\`); hasReason = true; }
      for (const assertion of Array.isArray(row.assertions) ? row.assertions : []) {
        if (assertion === null || typeof assertion !== "object" || Array.isArray(assertion) || assertion.pass !== false) continue;
        const message = readText(assertion.message) ?? readText(assertion.error);
        if (message) { lines.push(\`  断言：\${message}\`); hasReason = true; }
        const differencePath = readText(assertion.differencePath);
        if (differencePath) lines.push(\`  差异路径：\${differencePath}\`);
        const schemaPath = readText(assertion.schemaPath);
        if (schemaPath) lines.push(\`  Schema 路径：\${schemaPath}\`);
      }
      if (!hasReason) lines.push("  本次投影未提供详细失败原因。");
    }
    writeFileSync(file, lines.join("\\n") + "\\n", "utf8");
    return file;
  },
};

export const plugin = definePlugin({
  manifest,
  setup(context) {
    context.register(hasField);
    context.register(textReporter);
  },
});
export default plugin;
`;
}

function renderContractTest(name: string): string {
  return `import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkPluginContract } from "@apitern/plugin-sdk/testing";
import { plugin } from "../src/index.js";

describe("${name} 契约", () => {
  it("清单一致且断言贡献可执行", () => {
    const staticManifest = JSON.parse(readFileSync(new URL("../apitern-plugin.json", import.meta.url), "utf8"));
    const checked = checkPluginContract(plugin, { config: {}, staticManifest, hostVersion: ${JSON.stringify(hostVersion)} });
    expect(checked.problems).toEqual([]);
    const assertion = checked.contributions.find(item => item.kind === "assert");
    if (assertion?.kind !== "assert") throw new Error("示例断言未注册");
    expect(assertion.evaluate({ id: 1 }, "id", { found: true, getModel: () => undefined }).pass).toBe(true);
    expect(assertion.evaluate({}, "id", { found: true, getModel: () => undefined }).pass).toBe(false);
  });
});
`;
}

function renderTsconfig(): string {
  return `${JSON.stringify({ compilerOptions: {
    target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true,
    esModuleInterop: true, skipLibCheck: true, declaration: true, outDir: "dist", rootDir: "src", types: ["node"],
  }, include: ["src"] }, null, 2)}\n`;
}

function renderReadme(name: string, id: string): string {
  return `# ${name}

SDK V1 本地作者包：断言 \`${id}/assert.has-field\` 与文本报告器 \`${id}/reporter.text\`。
配套 SDK 与宿主版本为 ${hostVersion}，API 主版本为 1。清单 engines.apitern 仅额外接纳明确列出的先行版本。

## 构建与测试

在 ApiTern 仓库根目录构建插件 SDK 并记下压缩包路径。已有对应版本的本地包时可以跳过构建。

\`\`\`powershell
pnpm -C packages/plugin-sdk build
pnpm -C packages/plugin-sdk pack --pack-destination ../../local/plugin-sdk
$sdk = (Resolve-Path -LiteralPath ./local/plugin-sdk/apitern-plugin-sdk-${hostVersion}.tgz).Path
\`\`\`

在同一 PowerShell 窗口切换到生成的插件目录。若使用已有压缩包，先将 $sdk 设为该文件的绝对路径。

\`\`\`powershell
pnpm add -D "$sdk"
pnpm build
pnpm test
\`\`\`

源码只导入公开 SDK，无需 Core。build 保持入口 dist/index.js；静态清单与源码 manifest 必须一致，作者测试会比较二者并实际调用断言。

## 本地登记与执行

在生成目录运行下面的 PowerShell 片段，预览当前插件的登记内容。确认信任该包后，将这一项合并到用户级 \`~/.apicc/plugins.json\` 的 plugins 数组，保留已登记的其他项。

\`\`\`powershell
@{ plugins = @(@{ source = (Resolve-Path -LiteralPath .).Path; config = @{} }) } | ConvertTo-Json -Depth 4
\`\`\`

source 也可为已安装包名或 apitern-plugin.json 文件；相对路径以用户清单所在目录为基准。
本例未声明 configSchema，只接受空 config；自定义配置仅用于已声明的非敏感参数，凭据沿宿主的既有凭据入口。
修改清单/配置/构建产物后重启 CLI 或桌面生效。不会自动安装或从工作区加载插件。

\`\`\`bash
apitern plugins list
apitern run groups/<groupId>/projects/<projectId>/collections/<collectionId> --env dev --reporters ${id}/reporter.text
\`\`\`

单独禁用时将该条目的 enabled 设为 false，重启后用 apitern plugins list --json 核对 disabled。卸载时仅移除本项及对应绑定，保留其他条目，重启后再核对已加载和禁用列表。

本例报告器声明支持集合、工作流和套件。压测报告需另行声明支持的版本、证据范围和回调。
文本分别展示执行行、可选逻辑结果及请求事实；逻辑恢复通过不会抹掉执行行失败。输入是宿主按本次运行策略投影的 ReportView，不是私密凭据访问入口。
协议/认证贡献仅在用户 bindings.protocols / bindings.auths 显式绑定现有 kind 后启用，默认保持内置。

登记表示信任插件以本机用户权限执行；它不是沙箱。SDK V1 只开放 protocol/auth/assert/importer/reporter，不包含既有 scriptEngine/storage 试验入口。
加载器在执行前检查静态清单、API/宿主范围和冲突；不兼容或缺清单会在 plugins list 给出诊断。setup 必须同步，失败会撤销本次贡献，避免半注册；无法回滚插件任意外部副作用。
旧无清单试验插件须迁移到 V1 静态清单、definePlugin 和 context.register；不再直接注册 Core registry。可用 --no-plugins 关闭本机插件。
本流程只本地构建、pack 和主动登记，不执行 npm 发布或自动安装。更多见 ApiTern 仓库 docs/plugins.md。
`;
}

import { createServer, type Server } from "node:http";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDefaultRegistry, fileStorage, TestCaseSchema } from "@apitern/core";
import type { Workspace } from "@apitern/core";
import { parse as parseYaml } from "yaml";
import { resolveAiConfig, runCli } from "../src/main.js";

const tempRoot = resolve(tmpdir());
const ownedDirectories: string[] = [];
function temporaryRoot(name: string): string {
  const dir = mkdtempSync(join(tempRoot, "apicc-ai-" + name));
  ownedDirectories.push(dir);
  return dir;
}

let server: Server;
let serverBase = "";
let root = "";
let emptyHome = "";
let fileHome = "";
let prevCwd = "";

/** 替身 OpenAI 兼容端点：记录请求（验 Bearer/模型），按 replyContent 返回 choices[0].message.content。 */
const capturedRequests: Array<{ url: string; authorization: string | undefined; body: unknown }> = [];
let replyContent = "";

const API_KEY = "sk-e2e-secret-MUST-NOT-LEAK";
const envTrio = {
  APICC_AI_BASE_URL: "", // beforeAll 里填 serverBase + /v1
  APICC_AI_API_KEY: API_KEY,
  APICC_AI_MODEL: "test-model",
};
const GROUP_ID = "00000000-0000-4000-8000-000000000002";
const PROJECT_ID = "00000000-0000-4000-8000-000000000004";
const COLLECTION_ID = "00000000-0000-4000-8000-000000000008";
const API_ID = "00000000-0000-4000-8000-000000000011";
const apiPath = `groups/${GROUP_ID}/projects/${PROJECT_ID}/collections/${COLLECTION_ID}/apis/${API_ID}`;

const suggestionCases = [
  {
    name: "qty 为 0 应被拒绝",
    scope: "base",
    parameters: { qty: "0" },
    assertions: [{ target: "status", op: "eq", expected: "400" }], // 无 id——core 顺修②本地回填
  },
  { name: "缺 sku 应 400", scope: "base", parameters: {}, assertions: [] },
  { name: "qty 为负数应 400", scope: "base", parameters: {}, assertions: [] },
];
const wireCases = suggestionCases.map(c => ({ ...c, parameters: Object.entries(c.parameters).map(([name, value]) => ({ name, value })),
  preOperations: [], postOperations: [], reason: "覆盖已选契约的边界", evidenceIds: [],
  assertions: c.assertions.map(a => ({ ...a, path: null, headerName: null, cookieName: null, namespaces: null, match: null, optionsJson: null })),
}));

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      capturedRequests.push({ url: req.url ?? "", authorization: req.headers.authorization, body: JSON.parse(body || "{}") });
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: replyContent } }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  serverBase = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  envTrio.APICC_AI_BASE_URL = `${serverBase}/v1`;

  // 工作区夹具（fileStorage 落盘）：含 design 与既有用例的 POST 接口
  root = temporaryRoot("e2e-");
  const ws: Workspace = {
    formatVersion: 1, id: "00000000-0000-4000-8000-000000000001", name: "ai-e2e", variables: {},
    groups: [{
      id: GROUP_ID, name: "demo", projects: [{
        id: PROJECT_ID, name: "svc", variables: {}, globals: { query: [], headers: [], cookies: [], body: [] }, workflows: [],
        environments: [], models: [], components: [], stressPolicy: {},
        collections: [{
          id: COLLECTION_ID, name: "api", variables: {}, preOperations: [], postOperations: [], folders: [],
          apis: [{
            contract: {
              formatVersion: 1, id: API_ID,
              metadata: { name: "orders", description: "# 创建订单\n- qty 必须为正整数", tags: [], version: "1.0.0", status: "published" },
              request: {
                protocol: "http", method: "POST", baseUrl: "https://api.example.com", path: "/orders",
                pathParams: [], headers: [],
                query: [{ kind: "inline", id: "30000000-0000-4000-8000-000000000005", name: "qty",
                  schema: { kind: "scalar", type: "integer" }, required: true, enabled: true,
                  description: "订购数量", value: "{{qty}}" }],
                cookies: [], auth: { kind: "none" }, body: { kind: "json", content: '{"sku":"A1"}' },
              },
              responses: [],
            },
            documentation: "# 创建订单\n- qty 必须为正整数",
            cases: [{ id: "00000000-0000-4000-8000-000000000015", name: "正常创建订单", scope: "base", parameters: { qty: "1" }, preOperations: [], postOperations: [], assertions: [] }],
          }],
        }],
      }],
    }],
  };
  const initial = await fileStorage.load(root);
  await fileStorage.save(root, ws, { expectedRevision: initial.revision, deletions: [] });
  // CLI 按「从 cwd 向上查找 apicc.workspace.yaml」定位工作区（与 e2e.test.ts 同款模拟）。
  prevCwd = process.cwd();
  process.chdir(root);

  // 空 home（无任何 AI 配置）
  emptyHome = temporaryRoot("home-empty-");
  // 带 ~/.apicc/ai.json 的 home
  fileHome = temporaryRoot("home-file-");
  mkdirSync(join(fileHome, ".apicc"), { recursive: true });
  writeFileSync(join(fileHome, ".apicc", "ai.json"), JSON.stringify({
    baseUrl: `${serverBase}/v1`, apiKey: API_KEY, model: "test-model",
  }));
});

afterAll(async () => {
  if (prevCwd) process.chdir(prevCwd);
  if (server?.listening) await new Promise<void>((done) => server.close(() => done()));
  for (const dir of ownedDirectories) {
    if (dirname(dir) !== tempRoot || !dir.startsWith(join(tempRoot, "apicc-ai-"))) throw new Error("Unsafe fixture cleanup");
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    expect(existsSync(dir)).toBe(false);
  }
});

const run = (argv: string[], logs: string[], deps: Parameters<typeof runCli>[3] = {}) =>
  runCli([...argv, "--confirm-send", "--insecure-local-test"], createDefaultRegistry(), (l) => logs.push(l), deps);

describe("AI 配置解析（裁定⑤：env 三件套优先 → ~/.apicc/ai.json）", () => {
  it("读取 APITERN_AI_*，冲突和跨前缀拼装不回退到本地文件", () => {
    const env = { APITERN_AI_BASE_URL: "https://current.test/v1", APITERN_AI_API_KEY: "synthetic", APITERN_AI_MODEL: "new-model" };
    expect(resolveAiConfig({ env, homeDir: fileHome })).toEqual({ baseUrl: "https://current.test/v1", apiKey: "synthetic", model: "new-model" });
    const conflict = () => resolveAiConfig({ env: { ...env, APICC_AI_API_KEY: "do-not-print" }, homeDir: fileHome });
    expect(conflict).toThrow(/冲突/);
    expect(conflict).not.toThrow(/synthetic|do-not-print/);
    expect(() => resolveAiConfig({ env: { ...env, APITERN_AI_API_KEY: undefined, APICC_AI_API_KEY: "old" }, homeDir: fileHome }))
      .toThrow(/不完整/);
  });
  it("env 三件套齐全时优先于用户级文件", () => {
    const cfg = resolveAiConfig({ env: envTrio, homeDir: fileHome });
    expect(cfg.baseUrl).toBe(`${serverBase}/v1`);
    expect(cfg.apiKey).toBe(API_KEY);
    expect(cfg.model).toBe("test-model");
  });

  it("env 缺失回落 ~/.apicc/ai.json", () => {
    const cfg = resolveAiConfig({ env: {}, homeDir: fileHome });
    expect(cfg.baseUrl).toBe(`${serverBase}/v1`);
    expect(cfg.apiKey).toBe(API_KEY);
    expect(cfg.model).toBe("test-model");
  });

  it("env 三件套不完整时即使有效文件存在也拒绝混用", () => {
    expect(() => resolveAiConfig({ env: { APICC_AI_BASE_URL: envTrio.APICC_AI_BASE_URL }, homeDir: fileHome }))
      .toThrow(/不完整/);
  });

  it("env 三件套不完整且无文件 → 可读报错（而非静默忽略残缺 env）", () => {
    expect(() =>
      resolveAiConfig({ env: { APICC_AI_BASE_URL: envTrio.APICC_AI_BASE_URL }, homeDir: emptyHome }),
    ).toThrow(/不完整/);
  });

  it("两者皆缺 → 可读错误指引两种配置方式", () => {
    expect(() => resolveAiConfig({ env: {}, homeDir: emptyHome })).toThrow(/AI 配置/);
    expect(() => resolveAiConfig({ env: {}, homeDir: emptyHome })).toThrow(/APITERN_AI_BASE_URL/);
    expect(() => resolveAiConfig({ env: {}, homeDir: emptyHome })).toThrow(/ai\.json/);
  });

  it("文件字段不完整 → 可读错误", () => {
    const home = temporaryRoot("home-bad-");
    mkdirSync(join(home, ".apicc"), { recursive: true });
    writeFileSync(join(home, ".apicc", "ai.json"), JSON.stringify({ baseUrl: "https://x", apiKey: "k" }));
    expect(() => resolveAiConfig({ env: {}, homeDir: home })).toThrow(/不完整/);
  });

  it("文件不是合法 JSON → 可读错误", () => {
    const home = temporaryRoot("home-broken-");
    mkdirSync(join(home, ".apicc"), { recursive: true });
    writeFileSync(join(home, ".apicc", "ai.json"), "{oops");
    expect(() => resolveAiConfig({ env: {}, homeDir: home })).toThrow(/不是合法 JSON/);
  });
});

describe("ai suggest-cases 端到端（替身 OpenAI 兼容端点，零真实网络）", () => {
  it.each([false, true])("AI 环境变量冲突时，实际命令拒绝外发且只说明冲突来源（JSON=%s）", async machine => {
    const before = capturedRequests.length;
    const args = [fileURLToPath(new URL("../dist/bin.js", import.meta.url)), "--no-plugins",
      ...(machine ? ["--output", "json"] : []), "ai", "suggest-cases", apiPath, "--confirm-send", "--insecure-local-test"];
    const env = { HOME: fileHome, USERPROFILE: fileHome, ...envTrio, APITERN_AI_BASE_URL: envTrio.APICC_AI_BASE_URL,
      APITERN_AI_API_KEY: "another-private-key", APITERN_AI_MODEL: envTrio.APICC_AI_MODEL };
    const result = await new Promise<{ code: unknown; stdout: string; stderr: string }>(resolve => {
      execFile(process.execPath, args, { cwd: root, env, encoding: "utf8", timeout: 15000, windowsHide: true },
        (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
    });
    expect(capturedRequests.length).toBe(before);
    expect(result.code).toBe(machine ? 2 : 1);
    expect(result.stdout + result.stderr).not.toMatch(/MUST-NOT-LEAK|another-private-key|127\.0\.0\.1|test-model/);
    expect(result.stderr).toMatch(/配置冲突.*APITERN_AI_.*APICC_AI_/);
    if (machine) expect(JSON.parse(result.stdout)).toMatchObject({
      exitCode: 2, status: "rejected", error: { code: "environment_conflict", message: expect.stringMatching(/配置冲突/) },
    });
    else expect(result.stdout).toBe("");
  }, 20000);
  it("未明确确认外发时展示预览并拒绝，端点不收到请求", async () => {
    replyContent = JSON.stringify({ cases: wireCases });
    const before = capturedRequests.length;
    const logs: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (input, init) => originalFetch(String(input).replace("https://fixture.example", serverBase), init);
    try {
      await expect(runCli(["ai", "suggest-cases", apiPath], createDefaultRegistry(), l => logs.push(l), {
        aiEnv: { ...envTrio, APICC_AI_BASE_URL: "https://fixture.example/v1" }, aiHomeDir: emptyHome,
      })).rejects.toThrow(/确认/);
    } finally { globalThis.fetch = originalFetch; }
    expect(capturedRequests.length).toBe(before);
    expect(logs.join("\n")).toContain("外发范围");
    expect(logs.join("\n")).not.toContain(API_KEY);
  }, 20000);

  it("已存在 --out 未显式 --overwrite 时拒绝且原文件字节不变", async () => {
    replyContent = JSON.stringify({ cases: wireCases });
    const outFile = join(fileHome, "existing-candidates.yaml");
    const original = Buffer.from("original-candidate\r\n保留\0", "utf8");
    writeFileSync(outFile, original);
    // Legacy adapter requires HTTPS. Route its real fetch to our local endpoint,
    // so transport policy cannot hide the output collision branch under test.
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (input, init) => originalFetch(String(input).replace("https://fixture.example", serverBase), init);
    try {
      await expect(run(["ai", "suggest-cases", apiPath, "--out", outFile], [], {
        aiEnv: { ...envTrio, APICC_AI_BASE_URL: "https://fixture.example/v1" }, aiHomeDir: emptyHome,
      })).rejects.toThrow(/已存在/);
    } finally { globalThis.fetch = originalFetch; }
    expect(readFileSync(outFile)).toEqual(original);
  }, 20000);

  it("缺省打 stdout：YAML 候选用例经 TestCaseSchema 校验回读；Bearer 密钥到端点且不进日志", async () => {
    replyContent = JSON.stringify({ cases: wireCases });
    const logs: string[] = [];
    const code = await run(["ai", "suggest-cases", apiPath, "--instruction", "补充边界用例"], logs, {
      aiEnv: envTrio, aiHomeDir: emptyHome,
    });
    expect(code).toBe(0);

    // 端点收到正确请求：chat completions 路径 + Bearer 密钥 + json_object + 摘要内容
    expect(capturedRequests.at(-1)?.url).toBe("/v1/chat/completions");
    expect(capturedRequests.at(-1)?.authorization).toBe(`Bearer ${API_KEY}`);
    const body = capturedRequests.at(-1)?.body as { response_format: { type: string }; messages: Array<{ content: string }> };
    expect(body.response_format).toEqual({ type: "json_object" });
    const userMsg = body.messages.find((m) => m.content.includes("orders"));
    expect(userMsg?.content).toContain("补充边界用例");
    expect(userMsg?.content).toContain("正常创建订单"); // 既有用例清单（避免重复）

    // stdout 末条为 YAML：解析回读并经 TestCaseSchema 严格校验
    const yamlText = logs.at(-1)!;
    const doc = parseYaml(yamlText) as { cases: unknown[] };
    expect(doc.cases).toHaveLength(suggestionCases.length);
    for (const c of doc.cases) expect(() => TestCaseSchema.parse(c)).not.toThrow();
    expect(doc.cases[0]).toMatchObject({ parameters: { qty: "0" } });
    expect((doc.cases[0] as { name: string }).name).toBe("qty 为 0 应被拒绝");
    expect((doc.cases[0] as { assertions: Array<{ id: string }> }).assertions[0]!.id)
      .toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/); // core 顺修②：id 本地回填
    expect((doc.cases[0] as { id: string }).id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);

    // 裁定⑦：密钥不出现在任何日志输出
    expect(logs.join("\n")).not.toContain(API_KEY);
  }, 20000);

  it("未引用的字段不能作为用例参数写入 YAML", async () => {
    const outFile = join(fileHome, "unreferenced.yaml");
    replyContent = JSON.stringify({ cases: [{
      ...wireCases[0], parameters: [{name:"sku", value:"missing"}],
    }] });
    const logs: string[] = [];
    const before = capturedRequests.length;
    await expect(run(["ai", "suggest-cases", apiPath, "--out", outFile], logs, {
      aiEnv: envTrio, aiHomeDir: emptyHome,
    })).rejects.toThrow(/business-output-invalid/);
    expect(capturedRequests.length).toBeGreaterThan(before);
    expect(existsSync(outFile)).toBe(false);
    expect(logs.join("\n")).not.toContain("cases:");
  }, 20000);

  it("--limit 1 时超量结果拒绝，不截断为成功", async () => {
    replyContent = JSON.stringify({ cases: wireCases });
    const logs: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (input, init) => originalFetch(String(input).replace("https://fixture.example", serverBase), init);
    try {
      await expect(run(["ai", "suggest-cases", apiPath, "--limit", "1"], logs, {
        aiEnv: { ...envTrio, APICC_AI_BASE_URL: "https://fixture.example/v1" }, aiHomeDir: emptyHome,
      })).rejects.toThrow(/business-output-invalid/);
    } finally { globalThis.fetch = originalFetch; }
    expect(logs.join("\n")).not.toContain("cases:");
  }, 20000);

  it("--out 写 YAML 文件且 stdout 不含 YAML 块；缺省（无 --out）打 stdout", async () => {
    replyContent = JSON.stringify({ cases: wireCases });
    const outFile = join(fileHome, "ai-suggest-out.yaml");
    const logs: string[] = [];
    const code = await run(["ai", "suggest-cases", apiPath, "--out", outFile], logs, {
      aiEnv: envTrio, aiHomeDir: emptyHome,
    });
    expect(code).toBe(0);
    expect(existsSync(outFile)).toBe(true);
    const doc = parseYaml(readFileSync(outFile, "utf8")) as { cases: unknown[] };
    for (const c of doc.cases) expect(() => TestCaseSchema.parse(c)).not.toThrow();
    expect(logs.join("\n")).not.toContain("cases:"); // YAML 只进文件
    expect(logs.join("\n")).toContain("ai-suggest-out.yaml"); // 摘要行含输出路径
    expect(logs.join("\n")).not.toContain(API_KEY);
  }, 20000);

  it("用户级文件配置（ai.json）走通命令全流程", async () => {
    replyContent = JSON.stringify({ cases: wireCases });
    const logs: string[] = [];
    const code = await run(["ai", "suggest-cases", apiPath], logs, { aiEnv: {}, aiHomeDir: fileHome });
    expect(code).toBe(0);
    const doc = parseYaml(logs.at(-1)!) as { cases: unknown[] };
    expect(doc.cases.length).toBeGreaterThan(0);
  }, 20000);

  it("两者皆缺 → 可读错误（拒绝执行）", async () => {
    await expect(
      run(["ai", "suggest-cases", apiPath], [], { aiEnv: {}, aiHomeDir: emptyHome }),
    ).rejects.toThrow(/AI 配置/);
  });

  it("--limit 0 → CLI 侧 clamp 可读报错（裁定⑥）", async () => {
    await expect(
      run(["ai", "suggest-cases", apiPath, "--limit", "0"], [], { aiEnv: envTrio, aiHomeDir: emptyHome }),
    ).rejects.toThrow(/limit 必须为正整数/);
  });

  it("接口定位复用既有 resolve 先例：未找到接口可读报错", async () => {
    await expect(
    run(["ai", "suggest-cases", `groups/${GROUP_ID}/projects/${PROJECT_ID}/collections/${COLLECTION_ID}/apis/00000000-0000-4000-8000-000000000099`], [], {
        aiEnv: envTrio, aiHomeDir: emptyHome,
      }),
    ).rejects.toThrow(/未找到接口/);
  });
});

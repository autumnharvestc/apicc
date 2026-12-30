import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createAiConfigRepository, createDefaultAiConfigDocument, createDefaultRegistry, type AiSecretBackend } from "@apitern/core";
import { expect, it } from "vitest";
import { aiOperations } from "../src/automation/ai.js";
import { aiText } from "../src/automation/aiText.js";
import { changeOperations } from "../src/automation/changes.js";
import { perform } from "../src/automation/operations.js";
import { runCli } from "../src/main.js";
import { createMcpSource, type McpSource } from "../src/mcp/source.js";
import { localReportId } from "../src/mcp/reports.js";
import { localCaseExecutionFixture, signal } from "./mcp-execution.fixture.js";
import { oid, onlineFixture } from "./mcp-online.fixture.js";

const registry = createDefaultRegistry();
const protocol = "openai-chat-completions";
const wireAssertion = { target: "status", op: "eq", expected: "200", path: null, headerName: null, cookieName: null,
  namespaces: null, match: null, optionsJson: null };
const wireCase = { name: "candidate", scope: "base", parameters: [], preOperations: [], postOperations: [],
  assertions: [wireAssertion], reason: "published contract", evidenceIds: [] };
function provider() {
  const requests: string[] = [];
  let reply: unknown = { cases: [wireCase] };
  const deps = {
    aiEnv: { APICC_AI_BASE_URL: "https://provider.invalid/v1", APICC_AI_API_KEY: "SYNTHETIC_KEY_164", APICC_AI_MODEL: "demo" },
    aiFetch: async (_url: RequestInfo|URL, init?: RequestInit) => {
      requests.push(String(init?.body));
      return Response.json({ choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(reply) } }] });
    },
  };
  return { deps, requests, respond(value: unknown) { reply = value; } };
}
type Local = Awaited<ReturnType<typeof localCaseExecutionFixture>>;
const target = { purpose: "case-suggestion", apiId: oid(5) };
const approved = (draft: any) => ({ previewId: draft.previewId, confirmation: draft.confirmation });
function operations(f: { source: McpSource; privateRoot: string; input: { projectId: string } }, p: ReturnType<typeof provider>, options = {}) {
  return (name: string, args: Record<string, unknown>) => perform([...aiOperations, ...changeOperations].find(op => op.name === name)!, {
    source: f.source, registry, signal: signal(), remote: false, allowWrite: true, privateRoot: f.privateRoot,
    aiDeps: { ...p.deps, aiHomeDir: f.privateRoot }, ...options }, { projectId: f.input.projectId }, args) as Promise<any>;
}
async function report(f: Local) {
  const { snapshot, projectId } = await f.source.readProject(f.input.projectId, signal()), definitionRevision = snapshot.definitionRevision;
  const directory = join(f.workspaceRoot, ".apicc", "runs"), name = "run-ai.json";
  const locator = { collectionId: oid(4), folderIds: [], apiId: oid(5), caseId: oid(6), scope: "base" };
  mkdirSync(directory, { recursive: true });
  const data = { kind: "collection", projectId, definitionRevision, executionIdentity: { projectId, definitionRevision },
    collectionId: oid(4), collectionName: "existing", startedAt: "2026-10-30T00:00:00.000Z", finishedAt: "2026-10-30T00:00:01.000Z",
    total: 1, passed: 0, failed: 1, cases: [{ apiId: oid(5), apiName: "saved", caseId: oid(6), caseName: "saved-case",
      locator, passed: false, durationMs: 1, assertions: [], evidence: {
        identity: { projectId, definitionRevision, locator }, state: "collected", scriptDiagnostics: "not-collected", truncated: false,
        response: { status: 503, headers: { text: "", truncated: false }, body: { text: "PRIVATE_RESPONSE", truncated: false } },
      } }] };
  const path = join(directory, name);
  writeFileSync(path, JSON.stringify(data));
  return { path, data, reportId: localReportId(f.workspaceRoot, projectId, name, "legacy") };
}

it("E07-9 private CLI config saves and revokes a credential without generation or desktop access", async () => {
  const f = await localCaseExecutionFixture(), p = provider(), removed: string[] = [], events: string[] = [];
  const document = createDefaultAiConfigDocument(), repository = createAiConfigRepository({ privateRoot: join(f.privateRoot, ".apicc", "ai") });
  const backend: AiSecretBackend = { availability: "available", async put() { return "isolated-key"; },
    async get() { return "SYNTHETIC_SECRET"; }, async remove(ref) { removed.push(ref); } };
  const run = (args: string[]) => runCli(["ai", "config", ...args], registry, line => events.push(line), {
    loadPlugins: false, aiEnv: { DEMO_KEY: "SYNTHETIC_SECRET" }, aiFetch: p.deps.aiFetch, aiHomeDir: f.privateRoot, aiSecretBackend: backend });
  try {
    await repository.write(document, 1);
    await run(["connection", "personal", "--name", "Demo", "--base-url", "https://provider.invalid/v1", "--protocol", protocol, "--auth", "bearer"]);
    await run(["model", "selected", "--connection", "personal", "--model", "example", "--protocol", protocol, "--output-mode", "json-object",
      "--budget", "candidateCount=3", "--no-streaming"]);
    await run(["bind", "case-suggestion", "selected"]);
    await run(["credential", "personal", "--secret-env", "DEMO_KEY"]);
    await run(["templates"]); await run(["show"]);
    expect((await repository.read()).connections[0]?.credentialRef).toBe("isolated-key");
    await run(["revoke", "personal", "--confirm"]);
    await run(["show"]);
    expect((await repository.read()).connections[0]?.credentialRef).toBeUndefined();
    expect(removed).toEqual(["isolated-key"]);
    expect(events.join("\n")).not.toContain("SYNTHETIC_SECRET");
    expect(p.requests).toHaveLength(0);
  } finally { await f.close(); }
}, 20000);

it("E07 case suggestions require explicit outbound approval, adoption creates a separate proposal only", async () => {
  const f = await localCaseExecutionFixture(), p = provider(), call = operations(f, p, { allowAi: true });
  try {
    const before = await f.source.readProject(f.input.projectId, signal());
    const args = { ...target, via: "provider", limit: 2 };
    const preview = await call("ai-preview", args);
    expect(preview).toMatchObject({ sends: 0, purpose: "case-suggestion", budgets: { maxInputBytes: expect.any(Number) } });
    expect(aiText(preview)).toContain(preview.previewId);
    expect(aiText(preview)).toMatch(/预算.*字节/);
    expect(JSON.stringify(preview)).not.toContain("SYNTHETIC_KEY");
    await expect(operations(f, p)("ai-generate", approved(preview))).rejects.toThrow("operation-forbidden");
    await expect(call("ai-generate", { ...approved(preview), confirmation: "other" })).rejects.toThrow("ai-confirmation");
    expect(p.requests).toHaveLength(0);
    const result = await call("ai-generate", approved(preview));
    expect(p.requests).toHaveLength(1);
    await expect(call("ai-generate", approved(preview))).rejects.toThrow();
    expect(p.requests).toHaveLength(1);
    const review = await call("ai-review", { candidateId: result.candidateId });
    expect(review).toMatchObject({ origin: "provider", items: [{ name: "candidate" }] });
    const draft = await call("ai-adopt", { candidateId: result.candidateId, confirmation: review.confirmation, indices: [0] });
    expect(draft).toMatchObject({ status: "draft", changes: [{ kind: "case", action: "create" }] });
    expect((await f.source.readProject(f.input.projectId, signal())).revision).toBe(before.revision);
    expect(f.requests).toHaveLength(0);
    const applied = await call("changes-apply", { proposalId: draft.proposalId, confirmation: draft.confirmation });
    expect(applied.status).toBe("applied");
    const after = await f.source.readProject(f.input.projectId, signal());
    expect(after.snapshot.project.collections[0]!.apis[0]!.cases.map(c => c.name)).toEqual(["saved-case", "candidate"]);
    expect(f.requests).toHaveLength(0);
    expect((await f.source.listRuns(f.input.projectId, {}, signal())).items).toHaveLength(0);
  } finally { await f.close(); }
}, 20000);

it("E07 assertions distinguish contract and observed 503, require judgment and allow rejection with zero writes", async () => {
  const f = await localCaseExecutionFixture(), p = provider(), call = operations(f, p);
  try {
    const original = await f.source.readProject(f.input.projectId, signal()), saved = await report(f);
    const args = { purpose: "assertion-suggestion", apiId: oid(5), caseId: oid(6), scope: "base" };
    const contract = await call("ai-preview", { ...args, basis: "contract" });
    const assertion = { assertion: { ...wireAssertion, expected: "503" }, basis: "contract", reason: "not supported",
      evidenceIds: ["contract:" + oid(5)], requiresUserJudgment: false };
    await expect(call("ai-offer", { previewId: contract.previewId, candidate: { assertions: [assertion] } })).rejects.toThrow();
    const observed = await call("ai-preview", { ...args, basis: "observation", reportId: saved.reportId, caseIndex: 0 });
    const proposal = await call("ai-offer", { previewId: observed.previewId, candidate: { assertions: [{
      ...assertion, basis: "observation", evidenceIds: [saved.reportId + ":e6"], requiresUserJudgment: true,
    }] } });
    const review = await call("ai-review", { candidateId: proposal.candidateId });
    expect(review).toMatchObject({ basis: "observation", items: [{ requiresUserJudgment: true, assertion: { expected: "503" } }] });
    expect(aiText(review)).toMatch(/503.*人工/);
    await expect(call("ai-adopt", { candidateId: proposal.candidateId, confirmation: review.confirmation, indices: [0] })).rejects.toThrow("ai-judgment");
    expect(await call("ai-discard", { candidateId: proposal.candidateId })).toMatchObject({ status: "discarded" });
    await expect(call("ai-review", { candidateId: proposal.candidateId })).rejects.toThrow();
    expect((await f.source.readProject(f.input.projectId, signal())).revision).toBe(original.revision);
    expect(JSON.parse(readFileSync(saved.path, "utf8"))).toEqual(saved.data);
    expect(p.requests).toHaveLength(0);
    expect(f.requests).toHaveLength(0);
  } finally { await f.close(); }
});

it("E07 report interpretation keeps facts separate, rejects another archive and never sends unselected bodies", async () => {
  const f = await localCaseExecutionFixture(), p = provider(), call = operations(f, p, { allowAi: true });
  try {
    const saved = await report(f);
    const args = { purpose: "report-analysis", reportId: saved.reportId, via: "provider", evidence: [saved.reportId + ":e1"] };
    const preview = await call("ai-preview", args);
    expect(p.requests).toHaveLength(0);
    expect(preview.evidence).toHaveLength(1);
    p.respond({ conclusion: "provider opinion", observedFacts: [{ evidenceIds: args.evidence }], possibleCauses: [], checks: [], limitations: [] });
    const result = await call("ai-generate", approved(preview));
    const review = await call("ai-review", { candidateId: result.candidateId });
    expect(review).toMatchObject({ interpretation: { conclusion: "provider opinion" }, facts: [{ id: args.evidence[0] }] });
    expect(aiText(review)).toMatch(/平台事实[\s\S]*模型解读.*provider opinion/);
    expect(JSON.stringify(review)).not.toContain("PRIVATE_RESPONSE");
    expect(p.requests).toHaveLength(1);
    expect(p.requests[0]).not.toContain("PRIVATE_RESPONSE");
    expect(JSON.parse(readFileSync(saved.path, "utf8"))).toEqual(saved.data);
    const next = await call("ai-preview", args);
    writeFileSync(saved.path, JSON.stringify({ ...saved.data, collectionName: "changed" }));
    await expect(call("ai-generate", approved(next))).rejects.toThrow();
    expect(p.requests).toHaveLength(1);
    expect(f.requests).toHaveLength(0);
  } finally { await f.close(); }
});

it("E07 remote assistant offers reviewed cases without a personal model, no generation endpoint or live write", async () => {
  const f = await onlineFixture(), p = provider(), source = await createMcpSource({ ...f.deps, onlineProfile: "online-member" });
  const call = operations({ source, privateRoot: f.home, input: { projectId: "3" } }, p, { remote: true });
  try {
    const preview = await call("ai-preview", target);
    expect(preview).toMatchObject({ via: "assistant", sends: 0 });
    expect(JSON.stringify(preview)).not.toContain("ONLINE_DEFAULT_BODY");
    await expect(call("ai-preview", { ...target, via: "provider" })).rejects.toThrow("operation-forbidden");
    const result = await call("ai-offer", { previewId: preview.previewId, candidate: { cases: [wireCase] } });
    const review = await call("ai-review", { candidateId: result.candidateId });
    expect(review).toMatchObject({ origin: "assistant", items: [{ name: "candidate" }] });
    expect(await call("ai-adopt", { candidateId: result.candidateId, confirmation: review.confirmation, indices: [0] })).toMatchObject({ status: "draft" });
    const assertions = await call("ai-preview", { purpose: "assertion-suggestion", apiId: oid(5), caseId: oid(6), scope: "base", basis: "contract" });
    const batch = await call("ai-offer", { previewId: assertions.previewId, candidate: { assertions: [{
      assertion: wireAssertion, basis: "contract", reason: "declared success", evidenceIds: ["contract:" + oid(5)], requiresUserJudgment: false,
    }] } });
    const reviewed = await call("ai-review", { candidateId: batch.candidateId });
    expect(await call("ai-adopt", { candidateId: batch.candidateId, confirmation: reviewed.confirmation, indices: [0] }))
      .toMatchObject({ status: "draft", changes: [{ action: "update", kind: "case" }] });
    const reportId = (await source.listRuns("3", {}, signal())).items[0]!.runId;
    const report = await call("ai-preview", { purpose: "report-analysis", reportId });
    const assistant = await call("ai-offer", { previewId: report.previewId, candidate: {
      conclusion: "Independent opinion", observedFacts: [], possibleCauses: [], checks: [], limitations: ["No sampled responses"],
    } });
    expect(await call("ai-review", { candidateId: assistant.candidateId })).toMatchObject({ facts: [], interpretation: { conclusion: "Independent opinion" } });
    expect(p.requests).toHaveLength(0);
    expect(f.assets.version).toBe("1");
  } finally { await source.close(); rmSync(f.home, { recursive: true, force: true }); }
});

it("E07 online generation rechecks approved destination and redacts a credential echoed in a suggestion", async () => {
  const f = await onlineFixture(), p = provider();
  let mode = "personal";
  const source = await createMcpSource({ ...f.deps, onlineProfile: "online-member", mcpFetch: async (url, init) => {
    if (String(url).endsWith("/ai/preview")) return Response.json({ mode, revision: "d".repeat(64), target: "office" });
    return f.deps.mcpFetch!(url, init);
  } });
  const call = operations({ source, privateRoot: f.home, input: { projectId: "3" } }, p, { allowAi: true });
  try {
    const args = { ...target, via: "provider" };
    const preview = await call("ai-preview", args);
    mode = "gateway";
    await expect(call("ai-generate", approved(preview))).rejects.toThrow("ai-changed");
    expect(p.requests).toHaveLength(0);
    mode = "personal";
    p.respond({ cases: [{ ...wireCase, name: "SYNTHETIC_KEY_164" }] });
    const result = await call("ai-generate", approved(await call("ai-preview", args)));
    expect(p.requests).toHaveLength(1);
    expect(p.requests[0]).not.toContain("ONLINE_DEFAULT_BODY");
    const review = await call("ai-review", { candidateId: result.candidateId });
    expect(JSON.stringify(review)).not.toContain("SYNTHETIC_KEY_164");
    expect(f.assets.version).toBe("1");
  } finally { await source.close(); rmSync(f.home, { recursive: true, force: true }); }
});

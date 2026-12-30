import { z } from "zod";
import {
  aiCredentialAudience, createAiInvocationHost, parseAiAssertionWireOutput, parseAiCaseOutput, parseAnalysisOutput,
  runAiAssistance, safeAiValue, type AiAssertionCandidate, type AiBusinessResult, type AiContextPreview,
} from "@apitern/core";
import { createOutputSanitizer } from "../output.js";
import { aiSelection, aiStore, prepareAiPreview, previewView, selectedReport, type AiSelection } from "./aiPreview.js";
import { apis } from "./catalog.js";
import { changeOperations } from "./changes.js";
import type { Operation, OperationContext } from "./operations.js";
import { digest } from "./transferStore.js";

const previewId = z.uuid(), candidateId = z.uuid(), confirmation = z.string().min(1).max(128);
const storedPreview = z.object({ args: aiSelection, fingerprint: z.string() }).strict();
type Prepared = Awaited<ReturnType<typeof prepareAiPreview>>;
type RawCases = ReturnType<typeof parseAiCaseOutput>;
type Items =
  | ({ purpose: "case-suggestion" } & RawCases)
  | { purpose: "assertion-suggestion"; assertions: AiAssertionCandidate[] }
  | { purpose: "report-analysis"; analysis: Omit<ReturnType<typeof parseAnalysisOutput>, "observedFacts">; ids: string[] };

function supplied(preview: AiContextPreview, candidate: unknown): Items {
  const text = JSON.stringify(candidate);
  if (Buffer.byteLength(text) > 65536) throw new Error("ai-budget");
  // These three parsers have no provider host, credentials, transport or repair callback.
  if (preview.purpose === "case-suggestion") return { purpose: preview.purpose, ...parseAiCaseOutput(text, preview) };
  if (preview.purpose === "assertion-suggestion")
    return { purpose: preview.purpose, assertions: parseAiAssertionWireOutput(text, preview) };
  const { observedFacts, ...analysis } = parseAnalysisOutput(text, preview.evidence);
  return { purpose: preview.purpose, analysis, ids: observedFacts.flatMap(item => item.evidenceIds) };
}
function generated(result: AiBusinessResult): Items {
  if (result.purpose !== "report-analysis") return result;
  const { observedFacts, ...analysis } = result.analysis;
  return { purpose: result.purpose, analysis, ids: observedFacts.map(item => item.id) };
}

async function recheck(ctx: OperationContext, args: AiSelection, reportRevision: string | undefined) {
  const current = await ctx.source.readProject(ctx.project.projectId, ctx.signal, ctx.project.groupId);
  if (current.workspaceId !== ctx.project.workspaceId || current.revision !== ctx.project.revision ||
    current.groupId !== ctx.project.groupId || current.preferenceKey !== ctx.project.preferenceKey) throw new Error("ai-changed");
  if (args.reportId && (await selectedReport(ctx, args.reportId)).revision !== reportRevision) throw new Error("ai-changed");
}
async function generate(ctx: OperationContext, args: AiSelection, prepared: Prepared) {
  const { config, policy, resolved, preview, reportRevision } = prepared;
  if (!config || !resolved || !ctx.permissions?.ai || ctx.remote) throw new Error("operation-forbidden");
  const markers: string[] = [];
  const host = createAiInvocationHost({
    credentials: { async resolve(connection) {
      if (policy?.managed) return { audience: aiCredentialAudience(connection), headers: {} };
      const credentials = await config.credentials.resolve(connection);
      for (const value of Object.values(credentials.headers)) {
        markers.push(value);
        if (value.startsWith("Bearer ")) markers.push(value.slice(7));
      }
      return credentials;
    } },
    async fetch(url, init) {
      await recheck(ctx, args, reportRevision);
      const direct = () => (ctx.aiDeps?.aiFetch ?? fetch)(url, init);
      return policy ? policy.send(init ?? {}, direct) : direct();
    },
  });
  try {
    const output = await runAiAssistance(preview, resolved, host, { signal: ctx.signal });
    await recheck(ctx, args, reportRevision);
    await policy?.assertCurrent(ctx.signal);
    return generated(createOutputSanitizer(markers).redactValue(output));
  } catch {
    ctx.signal.throwIfAborted();
    throw new Error(policy?.failure()?.message ?? "ai-generation-failed");
  }
}

function reviewData(result: Items, preview: AiContextPreview) {
  if (result.purpose === "case-suggestion") {
    if (!result.cases.length || result.cases.some(c => c.preOperations.length || c.postOperations.length))
      throw new Error("ai-candidate-invalid");
    return { items: result.cases.map(({ id, name, scope, parameters, assertions }, index) => {
      const explanation = result.explanations.find(e => e.caseId === id);
      return { index, name, scope, parameters, assertions, reason: explanation?.reason, evidenceIds: explanation?.evidenceIds };
    }) };
  }
  if (result.purpose === "assertion-suggestion") {
    if (!result.assertions.length) throw new Error("ai-candidate-invalid");
    return { items: result.assertions.map((candidate, index) => ({ index, ...candidate })) };
  }
  return { interpretation: result.analysis,
    facts: preview.evidence.filter(item => result.ids.includes(item.id)).map(({ id, kind, location, state, value }) => ({
      id, kind, location, state, ...(kind !== "body" && { value: safeAiValue(value) }),
    })), limitations: preview.redaction.limitations };
}

async function receive(ctx: OperationContext, id: string, input: { origin: "assistant"; candidate: unknown } |
  { origin: "provider"; confirmation: string }) {
  const store = aiStore(ctx, "ai-preview");
  const { args, fingerprint } = storedPreview.parse(store.get(id).value);
  if (args.via !== input.origin) throw new Error("ai-selection");
  if (input.origin === "provider" && input.confirmation !== digest("send:" + id + fingerprint)) throw new Error("ai-confirmation");
  const prepared = await prepareAiPreview(ctx, args);
  if (prepared.fingerprint !== fingerprint) throw new Error("ai-changed");
  const { preview, reportRevision } = prepared;
  const offered = input.origin === "assistant" ? supplied(preview, input.candidate) : undefined;
  ctx.signal.throwIfAborted();
  store.consume(id);
  if (!offered) ctx.onDispatch?.({});
  const result = offered ?? await generate(ctx, args, prepared);
  const data = reviewData(result, preview);
  if (Buffer.byteLength(JSON.stringify(data)) > 65536) throw new Error("ai-budget");
  const receipt = aiStore(ctx, "ai-candidate").put({ args, reportRevision, revision: ctx.project.revision, data });
  return { candidateId: receipt.id, purpose: args.purpose, origin: args.via, status: "review", expiresAt: receipt.expiresAt,
    candidateCount: data.items?.length, saved: false, executed: false };
}

const candidateSchema = z.object({ args: aiSelection, revision: z.string(), reportRevision: z.string().optional(),
  data: z.object({ items: z.array(z.record(z.string(), z.unknown())).optional() }).passthrough() });
async function readCandidate(ctx: OperationContext, id: string) {
  const store = aiStore(ctx, "ai-candidate"), record = store.get(id);
  const saved = candidateSchema.parse(record.value);
  if (saved.revision !== ctx.project.revision) throw new Error("ai-changed");
  await recheck(ctx, saved.args, saved.reportRevision);
  return { ...saved, store, confirmation: digest("adopt:" + id + JSON.stringify(saved.data)), expiresAt: record.expiresAt };
}

const adopt = z.object({ candidateId, confirmation, indices: z.array(z.number().int().nonnegative()).min(1).max(20),
  confirmJudgment: z.boolean().default(false) });
async function adoptCandidate(ctx: OperationContext, input: z.infer<typeof adopt>) {
  const saved = await readCandidate(ctx, input.candidateId);
  if (saved.confirmation !== input.confirmation) throw new Error("ai-confirmation");
  const { args, data } = saved;
  if (!data.items || !args.apiId || new Set(input.indices).size !== input.indices.length) throw new Error("ai-selection");
  const chosen = input.indices.map(index => data.items![index]);
  if (chosen.some(item => !item)) throw new Error("ai-selection");
  const edits: unknown[] = [];
  if (args.purpose === "case-suggestion") {
    for (const { name, scope, parameters, assertions } of chosen) {
      edits.push({ kind: "case", action: "create", apiId: args.apiId, scope, fields: { name, parameters, assertions } });
    }
  } else if (args.purpose === "assertion-suggestion") {
    if ((args.basis === "observation" || chosen.some(item => item.requiresUserJudgment)) && !input.confirmJudgment)
      throw new Error("ai-judgment");
    const prior = Array.from(apis(ctx.project)).find(row => row.api.contract.id === args.apiId)?.api.cases
      .find(c => c.scope === args.scope && c.id === args.caseId);
    if (!prior) throw new Error("ai-selection");
    edits.push({ kind: "case", action: "update", apiId: args.apiId, scope: prior.scope, id: prior.id,
      fields: { assertions: [...prior.assertions, ...chosen.map(item => item.assertion)] } });
  } else throw new Error("ai-selection");
  const operation = changeOperations.find(op => op.name === "changes-preview")!;
  const selection = operation.input.strict().parse({ revision: saved.revision, edits });
  ctx.signal.throwIfAborted();
  saved.store.consume(input.candidateId);
  return operation.execute(ctx, selection);
}

export const aiOperations: Operation[] = [
  { name: "ai-preview", description: "预览来源、用途、模型预算、证据和排除项。默认由当前助手提供候选，不另发模型请求。",
    access: "read", input: aiSelection, execute: previewView },
  { name: "ai-generate", description: "确认预览并按已授权预算调用模型。可能产生费用，不保存或运行业务接口。",
    access: "read", requiresAi: true, noRemote: true, input: z.object({ previewId, confirmation }),
    execute: (ctx, args) => receive(ctx, args.previewId, { origin: "provider", confirmation: args.confirmation }) },
  { name: "ai-offer", description: "接收外部助手按预览格式生成的候选，校验依据与结构，不连接其他模型。",
    access: "read", input: z.object({ previewId, candidate: z.record(z.string(), z.unknown()) }),
    execute: (ctx, args) => receive(ctx, args.previewId, { origin: "assistant", candidate: args.candidate }) },
  { name: "ai-review", description: "检查原候选、断言依据或报告解读。平台事实独立列出。", access: "read",
    input: z.object({ candidateId }), async execute(ctx, { candidateId }) {
      const { args, data, confirmation, revision, expiresAt } = await readCandidate(ctx, candidateId);
      return { candidateId, purpose: args.purpose, origin: args.via, revision, expiresAt, basis: args.basis,
        apiId: args.apiId, caseId: args.caseId, scope: args.scope, reportId: args.reportId,
        ...(data.items && { confirmation }), ...data };
    } },
  { name: "ai-discard", description: "丢弃候选，保留项目和报告原状。", access: "write", input: z.object({ candidateId }),
    async execute(ctx, { candidateId }) {
      aiStore(ctx, "ai-candidate").consume(candidateId);
      return { candidateId, status: "discarded" };
    } },
  { name: "ai-adopt", description: "将人工选定的用例或断言转为待确认的项目变更草稿。保存和运行需另行授权。",
    access: "write", input: adopt, execute: adoptCandidate },
];

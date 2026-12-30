import { z } from "zod";
import { aiOutboundFields, inspectAiContextChoices, prepareAiContext, redactAiText,
  type AiBusinessRequest, type AiContextInput, type AiPurpose } from "@apitern/core";
import { resolveCliAiInvocation } from "../ai/config.js";
import { executionCapabilityFor } from "../mcp/executionCapabilities.js";
import { apis } from "./catalog.js";
import type { OperationContext } from "./operations.js";
import { projectReference } from "./scope.js";
import { digest, transferStore } from "./transferStore.js";

const key = z.string().min(1).max(512);
export const aiSelection = z.object({
  purpose: z.enum(["case-suggestion","assertion-suggestion","report-analysis"]), via: z.enum(["assistant","provider"]).default("assistant"),
  apiId: z.uuid().optional(), caseId: key.optional(), scope: key.optional(),
  basis: z.enum(["observation","contract"]).optional(), reportId: key.optional(), caseIndex: z.number().int().min(0).optional(),
  evidence: z.array(key).max(100).default([]), bodies: z.array(key).max(20).default([]),
  excludeFields: z.array(z.enum(aiOutboundFields)).max(30).default([]), limit: z.number().int().min(1).max(20).optional(),
  instruction: z.string().max(8192).optional(), modelProfile: key.optional(), insecureLocalTest: z.boolean().optional(),
  showContent: z.boolean().default(false),
}).strict();
export type AiSelection = z.infer<typeof aiSelection>;
export function aiStore(ctx: OperationContext, kind: "ai-preview"|"ai-candidate") {
  const capability = executionCapabilityFor(ctx.source);
  if (capability.kind === "online" && capability.copySourceProjectId === ctx.project.projectId) throw new Error("operation-forbidden");
  const scope = [projectReference(ctx.source, ctx.project), ctx.project.snapshot.project.id, ctx.remote,
    capability.kind === "local" ? "local" : capability.generation];
  return transferStore(ctx.privateRoot, scope, kind);
}

export async function selectedReport(ctx: OperationContext, reportId: string) {
  const selected = await ctx.source.getReport(reportId, {}, ctx.signal, ctx.project.projectId, ctx.project.groupId);
  if (!selected.report || selected.project.workspaceId !== ctx.project.workspaceId || selected.project.groupId !== ctx.project.groupId
    || selected.project.projectId !== ctx.project.projectId) throw new Error("ai-report-unavailable");
  return { revision: selected.revision, report: selected.report, reportId: selected.reportId };
}
async function requestFor(ctx: OperationContext, args: AiSelection): Promise<{ request: AiBusinessRequest; reportRevision?: string }> {
  const { purpose, apiId, caseId, caseIndex, reportId, scope, basis, evidence } = args;
  if (purpose === "report-analysis") {
    if (!reportId || apiId || caseId || scope || basis || caseIndex !== undefined || args.limit) throw new Error("ai-selection");
    const selected = await selectedReport(ctx, reportId);
    return { request: { purpose, reportId: selected.reportId, report: selected.report,
      evidenceSelection: evidence.length ? evidence : undefined }, reportRevision: selected.revision };
  }
  if (!apiId || evidence.length) throw new Error("ai-selection");
  const match = Array.from(apis(ctx.project)).filter(item => item.api.contract.id === apiId);
  if (match.length !== 1) throw new Error("ai-selection");
  const locator = match[0]!.locator, target = { collectionId: locator.collectionId, folderIds: [...locator.folderIds], apiId };
  if (purpose === "case-suggestion") {
    if (caseId || scope || basis || reportId || caseIndex !== undefined) throw new Error("ai-selection");
    return { request: { purpose, target } };
  }
  if (!caseId || !scope || !basis || !match[0]!.api.cases.some(c => c.id === caseId && c.scope === scope)) throw new Error("ai-selection");
  const selectedCase = { ...target, caseId, scope };
  if (basis === "contract") {
    if (reportId || caseIndex !== undefined) throw new Error("ai-selection");
    return { request: { purpose, target: selectedCase, basis: { kind: "contract" } } };
  }
  if (caseIndex === undefined || !reportId) throw new Error("ai-selection");
  const selected = await selectedReport(ctx, reportId);
  if (!("cases" in selected.report)) throw new Error("ai-report-unavailable");
  return { request: { purpose, target: selectedCase, basis: { kind: "observation", caseIndex,
    report: selected.report, reportId: selected.reportId } }, reportRevision: selected.revision };
}

async function model(ctx: OperationContext, purpose: AiPurpose, input: AiSelection) {
  if (input.via === "assistant") {
    if (input.modelProfile || input.insecureLocalTest || input.bodies.length || input.showContent) throw new Error("ai-selection");
    return undefined;
  }
  if (ctx.remote || !ctx.permissions?.ai) throw new Error("operation-forbidden");
  const config = await resolveCliAiInvocation(ctx.aiDeps ?? {}, { purpose, projectKey: ctx.project.preferenceKey,
    modelProfileId: input.modelProfile, insecureLocalTest: input.insecureLocalTest });
  return config;
}

export async function prepareAiPreview(ctx: OperationContext, args: AiSelection) {
  const config = await model(ctx, args.purpose, args);
  const { request, reportRevision } = await requestFor(ctx, args);
  const input: AiContextInput = { ...request, source: ctx.project.binding, snapshot: ctx.project.snapshot,
    context: ctx.project.snapshot.context, bodySelection: [], excludeFields: args.excludeFields,
    candidateCount: config?.resolved.budgets.candidateCount, limit: args.limit, instruction: args.instruction,
    maxContextBytes: config?.resolved.budgets.maxInputBytes };
  const catalog = input.purpose === "report-analysis" ? { ...input, evidenceSelection: undefined } : input;
  const choices = inspectAiContextChoices(catalog);
  if (args.bodies.some(path => !choices.bodies.some(item => item.location === path))) throw new Error("ai-body-selection");
  if (args.evidence.length) {
    const selected = args.bodies.length ? inspectAiContextChoices({ ...catalog, bodySelection: args.bodies }) : choices;
    const known = new Set(selected.evidence.map(item => item.id));
    if (args.evidence.some(id => !known.has(id))) throw new Error("ai-evidence-selection");
  }
  const preview = prepareAiContext({ ...input, bodySelection: args.bodies });
  const policy = config && await ctx.source.aiPolicy?.(ctx.project.projectId)(preview, config.resolved, ctx.signal);
  if (config && !policy && ctx.source.identity.kind === "online") throw new Error("ai-policy-unavailable");
  const resolved = policy?.resolved ?? config?.resolved;
  if (resolved && (preview.evidence.length > resolved.budgets.evidenceCount && args.purpose === "report-analysis" ||
    Buffer.byteLength(args.instruction ?? "") > resolved.budgets.maxInstructionBytes)) throw new Error("ai-budget");
  const fingerprint = digest(JSON.stringify([args, ctx.project.revision, reportRevision, preview.messages, preview.outputSchema,
    resolved, policy?.target, policy?.mode]));
  return { preview, config, policy, resolved, reportRevision, fingerprint, choices };
}

export async function previewView(ctx: OperationContext, args: AiSelection) {
  const { preview, resolved, policy, reportRevision, fingerprint, choices } = await prepareAiPreview(ctx, args);
  const receipt = aiStore(ctx, "ai-preview").put({ args, fingerprint });
  const included = preview.included.filter(path => !choices.bodies.some(b => b.location === path) ||
    path === "contract:request-body" || preview.evidence.some(e => e.kind === "body" && e.location === path));
  const truncated = [included, preview.omitted, choices.bodies, preview.evidence].some(list => list.length > 100);
  return { previewId: receipt.id, expiresAt: receipt.expiresAt, purpose: args.purpose, via: args.via, sends: 0,
    revision: ctx.project.revision, reportRevision, apiId: args.apiId, caseId: args.caseId, basis: args.basis, reportId: args.reportId,
    included: included.slice(0, 100), omitted: preview.omitted.slice(0, 100), truncated, inputBytes: preview.bytes, limits: preview.redaction.limitations,
    bodies: choices.bodies.slice(0, 100).map(item => ({ ...item, selected: included.includes(item.location) })),
    evidence: preview.evidence.slice(0, 100).map(({ id, kind, state, location }) => ({ id, kind, state, location })),
    evidenceCount: preview.evidence.length, limit: preview.limit,
    ...(resolved && { target: policy?.managed ? redactAiText(policy.target) : new URL(resolved.connection.baseUrl).origin,
      model: redactAiText(resolved.model.modelId), modelProfile: redactAiText(resolved.model.id), protocol: resolved.model.protocol, budgets: resolved.budgets,
      confirmation: digest("send:" + receipt.id + fingerprint) }),
    ...(args.showContent && { content: preview.messages.find(m => m.role === "user")?.content }),
    ...(args.via === "assistant" && { outputSchema: preview.outputSchema }) };
}

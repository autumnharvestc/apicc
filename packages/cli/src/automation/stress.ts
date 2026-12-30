import { randomUUID } from "node:crypto";
import type { StressProgress } from "@apitern/core";
import type { Operation } from "./operations.js";
import { z } from "zod";
import { planDetails, selectedPlan, stressDigest, stressPlans } from "./stressCatalog.js";
import { prepareStress } from "./stressPrepare.js";
import { launch, stressCompare, stressStatus } from "./stressRun.js";
import { stressSelector, stressVault } from "./stressVault.js";
export { closeStress } from "./stressRun.js";

const confirmation = (previewId: string, digest: string) => stressDigest([previewId, digest]);

const planSelector = { planRef: z.string().min(1).max(120), version: z.string().min(1).max(120).optional() };
export const stressOperations: Operation[] = [
  { name: "stress-plans-list", description: "按名称查找项目压测计划，区分来源、版本和可用状态。", access: "read",
    input: z.object({ name: z.string().max(160).optional(), offset: z.number().int().nonnegative().default(0),
      limit: z.number().int().min(1).max(100).default(30) }), execute: stressPlans },
  { name: "stress-plan-get", description: "读取计划的场景顺序、负载、数据来源及同 Key 依赖。", access: "read",
    input: z.object(planSelector), async execute(ctx, args) {
      const { plan, ...item } = await selectedPlan(ctx, args);
      return { ...item, ...planDetails(plan) };
    } },
  { name: "stress-preview", description: "核对实际目标、材料、授权预算和分配。本次预览不发送业务请求。", access: "read",
    input: stressSelector, async execute(ctx, spec) {
      const runId = randomUUID();
      const prepared = await prepareStress(ctx, spec, runId);
      try {
        const receipt = stressVault(ctx).preview(runId, prepared.spec, prepared.digest);
        return { ...prepared.preview, runId, ...receipt, confirmation: confirmation(receipt.previewId, prepared.digest) };
      } finally { await prepared.discard(); }
    } },
  { name: "stress-approve", description: "按已核对的预览确认本次试跑或正式压力负载，授权只能使用一次。", access: "stress",
    input: z.object({ previewId: z.uuid(), confirmation: z.string().min(1).max(128) }), async execute(ctx, args) {
      const vault = stressVault(ctx), row = vault.find("previewId", args.previewId);
      if (args.confirmation !== confirmation(row.previewId, row.digest)) throw new Error("stress-confirmation-required");
      const prepared = await prepareStress(ctx, row.spec, row.runId);
      try {
        if (prepared.digest !== row.digest) throw new Error("stress-plan-changed");
        return { ...prepared.spec, runId: row.runId, previewId: row.previewId, ...vault.approve(row) };
      } finally { await prepared.discard(); }
    } },
  { name: "stress-start", description: "实际发送请求。试跑结束后不会启动正式计划。", access: "stress",
    input: z.object({ approvalId: z.uuid() }), async execute(ctx, args) {
      const row = stressVault(ctx).find("approvalId", args.approvalId);
      const last: { sample?: StressProgress } = {};
      const prepared = await prepareStress(ctx, row.spec, row.runId, sample => { last.sample = sample; });
      try {
        if (prepared.digest !== row.digest) throw new Error("stress-plan-changed");
        return await launch(ctx, row, prepared, last);
      } catch (error) { await prepared.discard(); throw error; }
    } },
  { name: "stress-status", description: "查询本次压测进度及可用的分片、场景和汇总。", access: "read",
    input: z.object({ runId: z.uuid() }), execute: (ctx, args) => stressStatus(ctx, args.runId) },
  { name: "stress-stop", description: "停止此压测的所有所属分片，保留每个分片的确认状态。", access: "stress",
    input: z.object({ runId: z.uuid() }), execute: (ctx, args) => stressStatus(ctx, args.runId, true) },
  { name: "stress-compare", description: "比较本项目压测及历史基线的业务迭代、请求和延迟。", access: "read",
    input: z.object({ runId: z.string().min(1).max(519), baselineId: z.string().min(1).max(519) }),
    execute: (ctx, args) => stressCompare(ctx, args.runId, args.baselineId) },
];

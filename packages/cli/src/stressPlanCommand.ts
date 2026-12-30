import { readFileSync } from "node:fs";
import { basename } from "node:path";
import type { Command } from "commander";
import { z } from "zod";
import {
  StressPlanSchema, PreparedTestDataSchema, createProjectSnapshot, compileStressPlan, bindPreparedStressExecution,
  createExecutionEvidenceCollector, createPreparedStressHost, serveLocalStressWorker,
  type StressPlan, type PluginRegistry, type PreparedTestData, type StressWorkerChannel,
  StressWorkerSpecSchema, type StressWorkerRuntime,
  parseStressReport, compareStressReports,
  stressArrivalWindowNotices,
  createUserPluginHostFromSnapshot, assertPluginRuntimeSnapshot, type PluginRuntimeSnapshotV1,
} from "@apitern/core";
import { prepareExecutionRunFromSnapshot, type CredentialHostOptions } from "./credentials.js";
import { assertWorkspaceUsable, loadWorkspace, locateProject } from "./workspace.js";
import { checkLegacyOwner, readLegacyStressPlan } from "./legacyScope.js";
import { localStressClockDomain, processStressWorkerChannel, spawnLocalStressWorker } from "./stressWorkerTransport.js";
import { localStressClock } from "./nodeStressClock.js";
import { prepareReports } from "./reporting.js";
import type { CliMachineOutput } from "./machineOutput.js";
import { runNodeStressPlan } from "@apitern/execution/host";
export { localStressClock } from "./nodeStressClock.js";
const workerConfigSchema = z.object({ kind: z.literal("plan"), root: z.string(), projectPath: z.string(), plan: StressPlanSchema,
  definitionRevision: z.string(), credentialVersions: StressWorkerSpecSchema.shape.credentialVersions, networkIdentity: z.string(),
  preparedTestData: PreparedTestDataSchema, confirmedTargetOrigins: z.array(z.string()), pluginRuntimeVersion: z.literal(1), pluginRuntimeSnapshot: z.unknown() }).strict();
const legacyWorkerConfigSchema = StressWorkerSpecSchema.omit({ protocolVersion: true, shardId: true }).extend({ kind: z.literal("legacy"), pluginRuntimeVersion: z.literal(1), pluginRuntimeSnapshot: z.unknown() }).strict();
export async function prepareCliStressPlan(registry: PluginRegistry, root: string, projectPath: string, plan: StressPlan, credentials: CredentialHostOptions,
  signal: AbortSignal, expected?: { definitionRevision: string; credentialVersions: Record<string, string>; networkIdentity: string; preparedTestData: PreparedTestData },
  loaded?: Awaited<ReturnType<typeof loadWorkspace>>): Promise<{
    execution: ReturnType<typeof bindPreparedStressExecution>;
    prepared: Awaited<ReturnType<typeof prepareExecutionRunFromSnapshot>>;
    evidence: ReturnType<typeof createExecutionEvidenceCollector>;
  }> {
  const state = loaded ?? await loadWorkspace(registry, root); assertWorkspaceUsable(state);
  const { project, group } = locateProject(state.workspace, projectPath);
  const snapshot = createProjectSnapshot(project), compiled = compileStressPlan(snapshot, plan);
  const prepared = await prepareExecutionRunFromSnapshot(state.workspace, group.id, project, snapshot, compiled.targets.flatMap((target) => [...target.requests]), credentials,
    expected?.credentialVersions, expected?.definitionRevision, { workspaceRoot: root, environmentId: plan.environmentId, signal,
      ...(expected ? { expectedNetworkIdentity: expected.networkIdentity, preparedTestData: expected.preparedTestData } : {}) });
  const execution = bindPreparedStressExecution(compiled, prepared.run);
  const evidence = createExecutionEvidenceCollector({ projectId: snapshot.project.id, definitionRevision: snapshot.definitionRevision, environmentId: plan.environmentId, dataDigest: prepared.run.preparedTestData?.digest }, prepared.secrets, { maxSamples: 20, privateMarkers: true });
  return { execution, prepared, evidence };
}

export { createPlanGate } from "@apitern/execution/host";

export interface StressPlanCommandDeps {
  projectSelector?: string;
  machine?: CliMachineOutput;
  hostVersion: string; pluginSnapshot(): Promise<PluginRuntimeSnapshotV1>;
  registry: PluginRegistry; root(): string | undefined; credentials: CredentialHostOptions; log(line: string): void;
  workerArgs(identity: { runId: string; workerId: string }): string[];
  spawnWorker?: (identity: { runId: string; workerId: string }, timeoutMs: number, prepare: (configuration: unknown, signal?: AbortSignal) => Promise<StressWorkerRuntime>) => Promise<StressWorkerChannel>;
  prepareLegacy(configuration: z.infer<typeof legacyWorkerConfigSchema>, signal: AbortSignal, registry: PluginRegistry): Promise<StressWorkerRuntime>;
}
export function registerStressPlanCommands(program: Command, deps: StressPlanCommandDeps): (configuration: unknown, signal?: AbortSignal) => Promise<StressWorkerRuntime> {
  const prepareWorker = async (value: unknown, signal = new AbortController().signal): Promise<StressWorkerRuntime> => {
    const envelope = value as { pluginRuntimeVersion?: unknown; pluginRuntimeSnapshot?: unknown } | null;
    if (envelope?.pluginRuntimeVersion !== 1) throw Object.assign(new Error("plugin_runtime_mismatch: 插件运行版本缺失或无效"), { code: "plugin_runtime_mismatch" });
    assertPluginRuntimeSnapshot(envelope.pluginRuntimeSnapshot, envelope.pluginRuntimeSnapshot);
    const expected = envelope.pluginRuntimeSnapshot;
    const workerHost = createUserPluginHostFromSnapshot(expected, { hostVersion: deps.hostVersion });
    assertPluginRuntimeSnapshot(expected, await workerHost.snapshot());
    const registry = await workerHost.registry();
    const legacy = legacyWorkerConfigSchema.safeParse(value); if (legacy.success) return deps.prepareLegacy(legacy.data, signal, registry);
    const config = workerConfigSchema.parse(value);
    const { execution, evidence } = await prepareCliStressPlan(registry, config.root, config.projectPath, config.plan, deps.credentials, signal, config);
    return { clock: localStressClock, metricPlan: execution.compiled.metricPlan, lifecycle: config.plan.lifecycle, evidence,
      host: createPreparedStressHost(execution, { registry, evidence, workspaceRoot: config.root }, { confirmedTargetOrigins: config.confirmedTargetOrigins }) };
  };
  program.command("run-stress-plan").argument("<projectPath>").requiredOption("--plan <file>", "当前项目 .apicc/stress-plans/<groupId>/<projectId> 内的计划文件或本项目桌面计划")
    .option("--shards <n>", "本机 worker 数", Number, 1).option("--shard-timeout <s>", "worker 超时秒数", Number, 300)
    .option("--allow-target <origin>", "本次确认 origin", (value: string, all: string[]) => [...all, value], []).option("--runs-dir <dir>")
    .option("--reporters <list>", "压测报告格式 json,html 或支持压测 V2 的插件，逗号分隔。默认保存 JSON")
    .option("--html <file>", "自包含离线 HTML 报告").option("--baseline <reportFile>", "显式基线报告文件")
    .action(async (projectPath: string, opts: { plan: string; shards: number; shardTimeout: number; allowTarget: string[]; runsDir?: string; html?: string; baseline?: string; reporters?: string }) => {
      const root = deps.root(); if (!root) throw new Error("未找到 apitern.workspace.yaml");
      const state = await loadWorkspace(deps.registry,root); assertWorkspaceUsable(state);
      const {group, project}=locateProject(state.workspace, projectPath);
      const owner=checkLegacyOwner(root,state.workspace,group.id,project.id,deps.projectSelector);
      const plan=readLegacyStressPlan(root,opts.plan,owner);
      let baseline: ReturnType<typeof parseStressReport> | undefined;
      if (opts.baseline !== undefined) {
        try { baseline = parseStressReport(JSON.parse(readFileSync(opts.baseline, "utf8"))); }
        catch { throw new Error("压测基线报告不可读或格式无效"); }
      }
      if (!Number.isSafeInteger(opts.shards) || opts.shards < 1 || opts.shards > plan.maxVus) throw new Error("shards exceeds VU capacity");
      const timeout = opts.shardTimeout * 1000; if (!Number.isFinite(timeout) || timeout <= 0 || timeout > Number.MAX_SAFE_INTEGER) throw new Error("Invalid shard-timeout");
      const confirmedTargetOrigins = opts.allowTarget.map((value) => { const parsed = new URL(value); if (!["http:", "https:"].includes(parsed.protocol) || parsed.origin !== value) throw new Error("Invalid target origin"); return parsed.origin; });
      const controller = new AbortController(), cancel = () => controller.abort(); process.on("SIGINT", cancel); process.on("SIGTERM", cancel);
      try {
        const { execution, evidence, prepared } = await prepareCliStressPlan(deps.registry, root, projectPath, plan, deps.credentials, controller.signal,undefined,state);
        if (baseline && baseline.projectId !== execution.compiled.projectId) throw new Error("压测基线报告不属于当前项目或缺少归属");
        const publish = prepareReports({ kind: "stress-plan", registry: deps.registry, root, projectId: execution.compiled.projectId,
          runsDir: opts.runsDir, reporters: opts.reporters ?? (opts.html === undefined ? "json" : "json,html"), html: opts.html });
        deps.machine?.started();
        const report = await runNodeStressPlan(execution, { registry: deps.registry, evidence, workspaceRoot: root }, { signal: controller.signal, confirmedTargetOrigins,
          ...(opts.shards > 1 ? { workers: { count: opts.shards, timeoutMs: timeout, argsFor: deps.workerArgs,
          configuration: { kind: "plan", root, projectPath, plan, definitionRevision: prepared.snapshot.definitionRevision, credentialVersions: prepared.run.credentialBindings.versions,
            networkIdentity: prepared.network!.identity, preparedTestData: prepared.run.preparedTestData, confirmedTargetOrigins,
            pluginRuntimeVersion: 1, pluginRuntimeSnapshot: await deps.pluginSnapshot() },
          spawnWorker: (identity: { runId: string; workerId: string }) => deps.spawnWorker ? deps.spawnWorker(identity, timeout, prepareWorker) : Promise.resolve(spawnLocalStressWorker(deps.workerArgs(identity), timeout)) } } : {}) });
        const pair = baseline ? compareStressReports(baseline, report, {
          base: { file: basename(opts.baseline!) }, candidate: { location: "local" },
        }) : undefined;
        const comparison = pair?.sameRun ? undefined : pair;
        const outcome = await publish(report, deps.log, comparison);
        deps.machine?.setReport(outcome);
        if (comparison) deps.log(`基线比较：${JSON.stringify(comparison)}`);
        deps.log(`压测完成：迭代 ${report.iterations.completed}/${report.iterations.planned} · 请求 ${report.requests.eligibleCompleted} · verdict: ${report.verdict.status}`);
        for (const notice of stressArrivalWindowNotices(report)) deps.log(notice.message);
        process.exitCode = report.verdict.passed && !outcome.errors.length ? 0 : 1;
      } finally { process.off("SIGINT", cancel); process.off("SIGTERM", cancel); }
    });
  program.command("stress-plan-worker").requiredOption("--run-id <id>").requiredOption("--worker-id <id>")
    .action((opts: { runId: string; workerId: string }) => {
      const peer = serveLocalStressWorker(processStressWorkerChannel(), opts, prepareWorker, localStressClockDomain);
      process.once("disconnect", () => { void peer.close(); });
    });
  return prepareWorker;
}

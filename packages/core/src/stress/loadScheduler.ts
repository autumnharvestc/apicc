import type { StressExecutionDeps, StressFinishContext, StressIterationContext, StressLifecycleResult, StressMetricEvent, StressMetricsSummary, StressStopReason, StressVuSession } from "./execution.js";
import type { StressPhase, StressSchedule } from "./plan.js";
import type { StressCompleteness, StressCompletenessReason, StressLifecycleSummary } from "./reportV2.js";
import { JsonValueSchema, StringRecordSchema, type JsonValue } from "../contract/schemaNode.js";
import { StressMetricsError } from "./metrics.js";
import { arrivalPolicyA, areaAt } from "./arrivalPolicy.js";
import { advanceLoadWindow, loadWindows, scenarioWindows, segments, type LoadWindow } from "./loadWindows.js";

import { createStopMonitor } from "./stopPolicy.js";
import { createStressActivity } from "./activity.js";
import { createKeyPool } from "./keyPool.js";
import { createRowAllocator } from "./dataAllocation.js";

interface Vu { id: string; session: StressVuSession; busy: boolean; readyAt: number; stage: string | null; reports: Set<string> }
/** Single coordinator for local sessions and remote VU proxies. No per-slot task queue. */
export async function runStressSchedule(schedule: StressSchedule, deps: StressExecutionDeps): Promise<StressMetricsSummary> {
  const runStart = deps.clock.now(), runWall = deps.clock.wallNow(); let lastNow = runStart;
  const now = () => { const n = deps.clock.now(); if (Number.isFinite(n)) lastNow = Math.max(lastNow, n); return lastNow; };
  const offset = () => Math.max(0, now() - runStart);
  const controller = new AbortController(); let phase: StressPhase = "setup", stopReason: StressStopReason = "duration";
  const vus: Vu[] = [], active = new Set<Promise<void>>(), lifecycle: StressLifecycleSummary[] = [];
  const windows: NonNullable<StressFinishContext["phaseWindows"]>[number][] = [];
  const completeness: StressCompleteness = { execution: { complete: true, reasons: [] }, metrics: { complete: true, reasons: [] }, load: { complete: true, reasons: [] } };
  let measurementStart: number | null = null, launchEnd: number | null = null, measurementEnd: number | null = null;
  let launchStopReason: "duration" | "iteration-budget" | "data-exhausted" | undefined;
  const keyPool = schedule.keyFlows ? createKeyPool() : undefined;
  const allocator = deps.execution?.allocation && createRowAllocator(deps.execution.allocation);
  let activity: ReturnType<typeof createStressActivity> | undefined;
  let monitor: ReturnType<typeof createStopMonitor> | undefined;
  let protection: ReturnType<ReturnType<typeof createStopMonitor>["check"]>;
  let stopObserving: (() => void) | undefined;
  let acceptedAbortOffset: number | null = null;
  let measured: LoadWindow<Vu>[] | undefined;
  let plannedArrivals = 0, planned = 0, started = 0, completed = 0, dropped = 0, iterationNumber = 0, fatal = false;
  let pendingVuSetupStart: number | null = null;
  let measurementDeadline = Infinity;
  const observedDrainStages = new Set<string | null>();
  const measurementCoverageEnds = new Map<string | null, number>();
  let policyWaitBase = 0, policyWaitEnd = 0;
  let wake: (() => void) | undefined;
  const changed = () => wake?.();
  const mark = (part: keyof StressCompleteness, reason: StressCompletenessReason) => { completeness[part].complete = false; if (!completeness[part].reasons.includes(reason)) completeness[part].reasons.push(reason); };
  const fail = (reason: StressCompletenessReason = "execution-failed") => { fatal = true; stopReason = "execution-failed"; mark("execution", reason); controller.abort(); changed(); };
  // A later hop can be rejected after a mutating request already reached the server.
  // Preserve that evidence and stop admission before the next iteration on every host.
  const gate: StressExecutionDeps["gate"] = {
    ...deps.gate,
    recordTarget(target) {
      deps.gate.recordTarget?.(target);
      if (target.confirmation === "rejected" && !controller.signal.aborted) fail();
    },
  };
  const observe = (event: StressMetricEvent) => {
    if (event.phase === "drain") observedDrainStages.add(event.stageId);
    try { deps.metrics.observe(event); }
    catch (error) { if (error instanceof StressMetricsError) { mark("metrics", error.code); fail(); } else throw error; }
  };
  const observation = () => { const atMs = offset(); return { phase: phase === "measurement" && (runStart + atMs >= measurementDeadline || acceptedAbortOffset !== null) ? "drain" as const : phase, atMs }; };
  const phaseHistory: { phase: StressPhase; atMs: number }[] = [{ phase: "setup", atMs: 0 }];
  const changePhase = (value: StressPhase) => { phase = value; phaseHistory.push({ phase: value, atMs: offset() }); };
  const observationAt = (atMs: number) => {
    if (!Number.isFinite(atMs) || atMs < 0 || atMs > offset()) throw new StressMetricsError("timeline-unaligned");
    let entry: typeof phaseHistory[number] | undefined;
    for (let i = phaseHistory.length - 1; i >= 0; i--) if (phaseHistory[i]!.atMs <= atMs) { entry = phaseHistory[i]; break; }
    if (!entry) throw new StressMetricsError("phase-window-missing");
    return { atMs, phase: entry.phase === "measurement" && (runStart + atMs >= measurementDeadline || acceptedAbortOffset !== null && atMs >= acceptedAbortOffset) ? "drain" as const : entry.phase };
  };
  let progressState: "preparing" | "ready" | "running" | "stopping" | "finished" = "preparing";
  const notify = (state: typeof progressState, terminal?: StressMetricsSummary) => {
    progressState = state;
    if (!deps.onProgress) return;
    const atMs = offset();
    const stageId = phase === "measurement" && measurementStart !== null && schedule.load.kind === "stages"
      ? (parts.find((part) => atMs - measurementStart! < part.end) ?? parts.at(-1))!.id : null;
    const numbers = deps.metrics.readProgress();
    const source = terminal?.completeness ?? completeness;
    const status: StressCompleteness = { execution: { complete: source.execution.complete, reasons: [...source.execution.reasons] },
      metrics: { complete: source.metrics.complete, reasons: [...source.metrics.reasons] }, load: { complete: source.load.complete, reasons: [...source.load.reasons] } };
    for (const reason of numbers.incompleteReasons) { status.metrics.complete = false; if (!status.metrics.reasons.includes(reason)) status.metrics.reasons.push(reason); }
    deps.onProgress?.({ runId: deps.runId, state, phase, stageId, atMs, activeVus: vus.filter((v) => v.busy).length, startedIterations: started, completedIterations: completed, droppedIterations: dropped,
      ...(numbers.scenarios && { scenarios: numbers.scenarios }),
      requests: terminal ? { ...terminal.requests } : numbers.requests, completeness: status });
  };
  const abort = () => { acceptedAbortOffset ??= offset(); stopReason = deps.signal.reason === "user" ? "user" : "root-abort"; mark("execution", "cancelled"); controller.abort(); changed(); };
  deps.signal.addEventListener("abort", abort, { once: true }); if (deps.signal.aborted) abort();
  const addWindow = (value: NonNullable<StressFinishContext["phaseWindows"]>[number]) => {
    const old = windows.find((w) => w.phase === value.phase && w.stageId === value.stageId);
    if (old) { const index = windows.indexOf(old); windows[index] = { ...old, startOffsetMs: Math.min(old.startOffsetMs, value.startOffsetMs), endOffsetMs: Math.max(old.endOffsetMs, value.endOffsetMs) }; }
    else windows.push(value);
  };
  const wait = async (until = Infinity) => {
    const timerController = new AbortController();
    let resolveChange!: () => void;
    const change = new Promise<void>((resolve) => { resolveChange = resolve; wake = resolve; });
    try {
      if (Number.isFinite(until)) await Promise.race([change, deps.clock.sleep(Math.min(2_147_000_000, Math.max(1, until - now())), timerController.signal)]);
      else await change;
    } finally { if (wake === resolveChange) wake = undefined; timerController.abort(); }
  };
  const mapOutputs = (inputs: Readonly<Record<string, JsonValue>>, mapping: Readonly<Record<string, string>> | undefined, result: StressLifecycleResult) => {
    const next = { ...inputs };
    for (const [source, destination] of Object.entries(mapping ?? {})) { if (!Object.hasOwn(result.outputs, source)) throw new Error("Lifecycle mapped output is missing"); next[destination] = structuredClone(result.outputs[source]!); }
    return next;
  };
  const runLifecycle = async (role: "setup" | "teardown"): Promise<StressLifecycleResult | undefined> => {
    const step = deps.execution?.lifecycle?.[role]; if (!step) return;
    changePhase(role); const begin = offset();
    let result: StressLifecycleResult;
    try { if (!deps.runLifecycle) throw new Error("Lifecycle host is missing"); result = await deps.runLifecycle(role, StringRecordSchema(JsonValueSchema).parse(step.inputs ?? {}), controller.signal,
      { runId: deps.runId, signal: controller.signal, gate, clock: deps.clock, observation, observationAt, observe: (event) => observe({ ...event, stageId: null }) }); }
    catch { result = { state: controller.signal.aborted ? "aborted" : "failed", durationMs: Math.max(0, offset() - begin), outputs: {}, failureKind: "config" }; }
    lifecycle.push({ role, vuId: null, state: result.state, durationMs: result.durationMs, ...(result.failureKind ? { failureKind: result.failureKind } : {}) });
    addWindow({ phase, stageId: null, startOffsetMs: begin, endOffsetMs: offset() });
    if (result.state !== "passed") { mark("execution", role === "setup" ? "setup-failed" : "teardown-failed"); if (role === "setup") { stopReason = "setup-failed"; fatal = true; } }
    return result;
  };
  const launch = (window: LoadWindow<Vu>, vu: Vu, scheduled: number, stageId: string | null, admissionSignal: AbortSignal, expiresAt?: number) => {
    const timestamp = schedule.scenarioSchedules ? now() : undefined;
    if (timestamp !== undefined && timestamp >= window.end) return "expired";
    if (timestamp !== undefined && expiresAt !== undefined && timestamp >= expiresAt) return "slot-expired";
    const iterationId = String(iterationNumber + 1);
    const allocatedRow = allocator?.claim(vu.id, iterationId, phase === "warmup");
    if (allocatedRow === null) {
      stopReason = launchStopReason = "data-exhausted";
      mark("load", "data-exhausted");
      return false;
    }
    const keyBinding = window.keyFlow && keyPool?.claim(window.keyFlow);
    if (window.keyFlow && !keyBinding) return "blocked";
    iterationNumber++;
    const began = timestamp ?? now(), sourcePhase = phase; vu.busy = true; vu.stage = stageId;
    const ctx: StressIterationContext = { runId: deps.runId, vuId: vu.id, iterationId, stageId, phase: sourcePhase, scheduledOffsetMs: scheduled - runStart,
      ...(keyBinding && { keyBinding }),
      ...(allocatedRow !== undefined && { allocatedRow }),
      signal: controller.signal, admissionSignal, observation,
      observe: (event) => observe({ ...event, stageId, vuId: vu.id, iterationId }) };
    if (sourcePhase === "measurement") {
      started++;
      if (window.activity) window.activity.vus(began - window.begin, ++window.active);
      activity?.vus(began - runStart, active.size + 1);
    }
    observe({ kind: "iteration", ...observation(), stageId, vuId: vu.id, iterationId, started: 1, passed: 0, failed: 0, aborted: 0, dropped: 0, durationMs: null, startDelayMs: Math.max(0, began - scheduled) });
    let task!: Promise<void>;
    let settled = false;
    task = (async () => {
      try {
        // Register the promise before a synchronous worker error can reach finally.
        const result = await Promise.resolve().then(() => vu.session.execute(ctx));
        const state = keyBinding ? keyPool!.settle(keyBinding, controller.signal.aborted
          ? { state: "aborted", durationMs: result.durationMs } : result) : result.state;
        settled = true;
        observe({ kind: "iteration", ...observation(), stageId, vuId: vu.id, iterationId, started: 0, passed: state === "passed" ? 1 : 0, failed: state === "failed" ? 1 : 0, aborted: state === "aborted" ? 1 : 0, dropped: 0, durationMs: result.durationMs, startDelayMs: null });
        if (sourcePhase === "measurement" && state !== "aborted") {
          completed++;
          if (phase === "measurement") monitor?.complete(state === "failed", result.durationMs);
        }
      } catch {
        if (!settled && keyBinding) keyPool!.settle(keyBinding, { state: "aborted", durationMs: 0 });
        observe({ kind: "iteration", ...observation(), stageId, vuId: vu.id, iterationId, started: 0, passed: 0, failed: 0, aborted: 1, dropped: 0, durationMs: Math.max(0, now() - began), startDelayMs: null });
        if (!controller.signal.aborted) fail();
      } finally {
        if (sourcePhase === "measurement" && observation().phase === "measurement") measurementCoverageEnds.set(stageId, Math.max(measurementCoverageEnds.get(stageId) ?? 0, offset()));
        vu.readyAt = now() + Math.max(schedule.thinkTimeMs, schedule.pacingMs - (now() - began), 0); vu.busy = false; active.delete(task);
        if (window.activity && !window.stop) window.activity.vus(Math.min(now(), window.end) - window.begin, --window.active);
        if (window.stop && !window.poolEmpty && controller.signal.aborted) window.stop.reason = stopReason;
        activity?.vus(offset(), active.size);
        changed();
      }
    })();
    active.add(task);
    return true;
  };
  const parts = segments(schedule), arrival = schedule.load.kind === "constant-arrival" || (schedule.load.kind === "stages" && schedule.load.executor === "arrival");
  const initial = parts[0]!.from;
  const arrivalPolicy = deps.arrivalPolicy ?? arrivalPolicyA;
  let revokePermits: AbortController | undefined;
  let detachGuard: (() => void) | undefined;
  const runWindow = async (warmup: boolean) => {
    changePhase(warmup ? "warmup" : "measurement");
    const begin = now(), duration = warmup ? schedule.warmupMs : schedule.durationMs ?? Infinity, end = begin + duration;
    const loads = loadWindows(schedule, vus, begin, warmup);
    let keyPhase = 1, barrierDeadline = Infinity, nextBorrower = 0;
    if (!warmup && schedule.scenarioSchedules) measured = loads;
    const admissionController = new AbortController();
    const onAbort = () => admissionController.abort(); controller.signal.addEventListener("abort", onAbort, { once: true });
    const closeWindow = (window: LoadWindow<Vu>, reason: StressStopReason, at: number) => {
      if (window.stop) return;
      const cutoff = Math.min(at, window.end);
      window.stop = { at: cutoff, reason };
      if (window.activity && cutoff >= window.begin) window.activity.vus(cutoff - window.begin, window.active);
    };
    if (!warmup) {
      measurementStart = begin - runStart;
      measurementDeadline = end;
      if (schedule.stopPolicy) {
        monitor = createStopMonitor(schedule.stopPolicy, begin);
        revokePermits = new AbortController();
        detachGuard = deps.gate.guardAdmissions?.(revokePermits.signal);
      }
      policyWaitBase = deps.gate.audit?.().policyLimitedMs ?? 0;
      activity = createStressActivity(measurementStart, !!deps.gate.observeInFlight);
      stopObserving = deps.gate.observeInFlight?.(count => activity?.requests(offset(), count));
    }
    // VU cooldown belongs to the session, including across warmup/measurement windows.
    notify("running");
    try {
      dispatch: while (!controller.signal.aborted && !fatal) {
        const current = now();
        if (current < end && monitor && (protection = monitor.check(current, plannedArrivals, dropped))) {
          stopReason = "auto-stop";
          mark("load", "auto-stop");
          if (protection.reason === "coordinator-cpu") mark("load", "resource-saturated");
          // Normal duration/iteration limits still allow started workflows to drain.
          // A protection trip also withdraws queued requests and future hops.
          revokePermits?.abort();
          admissionController.abort();
          break;
        }
        let next = end;
        let open = false;
        // Resume after the last borrower. A single circulating key must not starve
        // the other windows in its phase when all are ready at the same time.
        const firstWindow = nextBorrower;
        for (let n = 0; n < loads.length; n++) {
          const index = (firstWindow + n) % loads.length;
          const window = loads[index]!;
          if (window.stop || (window.keyFlow && window.keyFlow.phase !== keyPhase)) continue;
          const at = schedule.scenarioSchedules ? now() : current;
          if (window.keyFlow && keyPool?.empty(window.keyFlow)) {
            window.poolEmpty = true;
            closeWindow(window, "iteration-budget", at);
            stopReason = "iteration-budget";
            continue;
          }
          // A stage belongs to its scenario. The shared phase timeline must not
          // conflate unrelated stages with the same ID or multiply its key budget.
          const stage = (id: string | null) => warmup || schedule.scenarioSchedules ? null : id;
          const wakeAt = advanceLoadWindow(window, at, arrivalPolicy,
            (vu, due, stageId, expiresAt) => {
              if (controller.signal.aborted || fatal) return false;
              const launched = launch(window, vu, due, stage(stageId), admissionController.signal, expiresAt);
              if (launched !== true) return launched;
              if (window.keyFlow?.action === "borrow") nextBorrower = (index + 1) % loads.length;
              if (!warmup) {
                planned++;
                if (window.arrival) plannedArrivals++;
              }
              return true;
            },
            (count, stageId, saturated) => {
              if (!warmup) {
                planned += count; plannedArrivals += count; dropped += count; window.dropped += count;
                mark("load", "dropped");
                if (saturated) mark("load", deps.gate.audit?.().policyWaiting ? "policy-limited" : "resource-saturated");
              }
              const stamp = at >= end ? { phase: warmup ? "warmup" as const : "drain" as const, atMs: end - runStart } : observation();
              observe({ kind: "iteration", ...stamp, stageId: stage(stageId), started: 0, passed: 0, failed: 0, aborted: 0, dropped: count, durationMs: null, startDelayMs: null });
            });
          if (controller.signal.aborted || fatal || launchStopReason === "data-exhausted") break dispatch;
          if (window.keyFlow && keyPool?.empty(window.keyFlow) && window.budget > 0 && at < window.end) {
            window.poolEmpty = true;
            closeWindow(window, "iteration-budget", now());
            stopReason = "iteration-budget";
          } else if (wakeAt === null || at >= window.end || window.budget <= 0) {
            const reason = wakeAt !== null && at < window.end && window.budget <= 0 ? "iteration-budget" : "duration";
            closeWindow(window, reason, now());
            if (!warmup) stopReason = reason;
          } else {
            open = true;
            next = Math.min(next, wakeAt);
          }
        }
        if (!open && keyPool && loads.some(w => w.keyFlow!.phase > keyPhase)) {
          // No subsequent phase may use a key until every prior worker has settled.
          if (active.size) {
            if (!Number.isFinite(barrierDeadline)) barrierDeadline = now() + schedule.gracefulStopMs;
            if (now() >= barrierDeadline) {
              mark("execution", "drain-timeout"); stopReason = "drain-timeout"; fatal = true;
              controller.abort(); break;
            }
            await wait(Math.min(barrierDeadline, monitor?.deadline ?? Infinity));
          } else {
            barrierDeadline = Infinity;
            keyPhase++;
            const elapsed = now() - begin;
            for (const w of loads) if (w.keyFlow!.phase === keyPhase) {
              w.delay += elapsed;
              w.begin = begin + w.delay;
              w.end = w.begin + w.duration;
            }
          }
          continue;
        }
        if (!open) break;
        await wait(monitor ? Math.min(next, monitor.deadline) : next);
      }
    } finally {
      if (now() >= end || controller.signal.aborted) admissionController.abort();
      controller.signal.removeEventListener("abort", onAbort);
    }
    const stoppedAt = Math.min(now(), end, acceptedAbortOffset === null ? Infinity : runStart + acceptedAbortOffset);
    for (const window of loads) closeWindow(window, stopReason, stoppedAt);
    if (warmup) addWindow({ phase: "warmup", stageId: null, startOffsetMs: begin - runStart, endOffsetMs: stoppedAt - runStart });
    else {
      launchEnd = stoppedAt - runStart;
      if (!controller.signal.aborted && !fatal && (stopReason === "duration" || stopReason === "iteration-budget")) launchStopReason = stopReason;
      for (const s of parts) if (begin + s.start <= stoppedAt) addWindow({ phase: "measurement", stageId: s.id, startOffsetMs: begin + s.start - runStart,
        endOffsetMs: Math.max(Math.min(stoppedAt, begin + s.end) - runStart, measurementCoverageEnds.get(s.id) ?? 0) });
      changePhase("drain"); notify("stopping");
    }
    const drainStages = new Set([...vus.filter((v) => v.busy).map((v) => v.stage), ...(!warmup ? observedDrainStages : [])]);
    const drainUntil = stoppedAt + schedule.gracefulStopMs;
    while (active.size) {
      if (!controller.signal.aborted && now() >= drainUntil) { mark("execution", warmup ? "warmup-drain-timeout" : "drain-timeout"); stopReason = "drain-timeout"; fatal = true; controller.abort(); }
      await wait(controller.signal.aborted ? Infinity : drainUntil);
    }
    const drainedAt = now();
    admissionController.abort();
    if (warmup) addWindow({ phase: "warmup", stageId: null, startOffsetMs: begin - runStart, endOffsetMs: drainedAt - runStart });
    else { measurementEnd = Math.min(drainedAt - runStart, acceptedAbortOffset ?? Infinity); policyWaitEnd = deps.gate.audit?.().policyLimitedMs ?? 0;
      for (const stageId of drainStages) addWindow({ phase: "drain", stageId, startOffsetMs: stoppedAt - runStart, endOffsetMs: drainedAt - runStart }); }
  };
  // Progress owns one cancellable wait, independent of load/admission wakeups and root abort.
  // Boundary notifications (especially real finished) are not delayed by the regular 4Hz flow.
  const progressStop = new AbortController(); let progressFailure: { error: unknown } | undefined;
  const progressTask = deps.onProgress ? (async () => {
    let deadline = now() + 250;
    try {
      while (!progressStop.signal.aborted) {
        const before = now();
        await deps.clock.sleep(Math.max(1, deadline - before), progressStop.signal);
        if (progressStop.signal.aborted) return;
        const current = now();
        if (current >= deadline) { notify(controller.signal.aborted ? "stopping" : progressState); deadline = current + 250; }
        // A non-advancing injected clock must not become an unbounded microtask loop.
        else if (current <= before) return;
      }
    } catch (error) { if (!progressStop.signal.aborted) { progressFailure = { error }; fail(); } }
  })() : undefined;
  try {
    notify("preparing");
    const setup = !controller.signal.aborted ? await runLifecycle("setup") : undefined;
    let inputs = { ...(deps.execution?.targetInputs ?? {}) };
    if (setup?.state === "passed") inputs = mapOutputs(inputs, deps.execution?.lifecycle?.setup?.outputs, setup);
    if (!deps.execution?.lifecycle?.vuSetup) deps.execution?.validateTargetInputs?.(inputs);
    changePhase("vu-setup"); const vuSetupBegin = offset(); pendingVuSetupStart = vuSetupBegin;
    for (let n = 0; n < schedule.maxVus && !controller.signal.aborted && !fatal; n++) {
      const id = `${n + 1}`, reported = new Set<string>(); let vuInputs: Readonly<Record<string, JsonValue>> = inputs;
      const session = await deps.createVu(id, inputs, { runId: deps.runId, vuId: id, runStart, signal: controller.signal, gate, clock: deps.clock, lifecycle: deps.execution?.lifecycle,
        observation, observationAt, observe: (event) => observe({ ...event, stageId: null, vuId: id }),
        reportLifecycle(role, result) {
          if (reported.has(role)) throw new Error("VU lifecycle reported twice"); reported.add(role);
          lifecycle.push({ role, vuId: id, state: result.state, durationMs: result.durationMs, ...(result.failureKind ? { failureKind: result.failureKind } : {}) });
          if (result.state !== "passed") { mark("execution", role === "vuSetup" ? "vu-setup-failed" : "vu-teardown-failed"); if (role === "vuSetup") { fatal = true; stopReason = "setup-failed"; } }
          if (role === "vuSetup" && result.state === "passed") { vuInputs = mapOutputs(inputs, deps.execution?.lifecycle?.vuSetup?.outputs, result); deps.execution?.validateTargetInputs?.(vuInputs); }
          return vuInputs;
        },
      });
      vus.push({ id, session, busy: false, readyAt: now(), stage: null, reports: reported });
      if (deps.execution?.lifecycle?.vuSetup && !reported.has("vuSetup")) {
        lifecycle.push({ role: "vuSetup", vuId: id, state: "failed", durationMs: 0, failureKind: "config" });
        mark("execution", "vu-setup-failed"); fatal = true; stopReason = "setup-failed";
      }
    }
    addWindow({ phase: "vu-setup", stageId: null, startOffsetMs: vuSetupBegin, endOffsetMs: offset() }); pendingVuSetupStart = null; notify("ready");
    if (!controller.signal.aborted && !fatal && schedule.warmupMs > 0) await runWindow(true);
    if (!controller.signal.aborted && !fatal && launchStopReason !== "data-exhausted") await runWindow(false);
  } catch { if (!controller.signal.aborted) { stopReason = measurementStart === null ? "setup-failed" : "execution-failed"; fatal = true; mark("execution", stopReason); controller.abort(); } }
  finally {
    if (pendingVuSetupStart !== null) addWindow({ phase: "vu-setup", stageId: null, startOffsetMs: pendingVuSetupStart, endOffsetMs: offset() });
    // Never advertise finished while an uncooperative execution/close still owns resources.
    while (active.size) await wait();
    detachGuard?.();
    stopObserving?.();
    changePhase("vu-teardown"); const begin = offset();
    for (const vu of vus) { try { await vu.session.close({ reason: stopReason, signal: controller.signal, allowNetworkCleanup: !controller.signal.aborted && !deps.signal.aborted }); }
      catch { mark("execution", "vu-teardown-failed"); }
      if (deps.execution?.lifecycle?.vuTeardown && !vu.reports.has("vuTeardown")) {
        const skipped = controller.signal.aborted || deps.signal.aborted;
        lifecycle.push({ role: "vuTeardown", vuId: vu.id, state: skipped ? "skipped" : "failed", durationMs: 0, ...(skipped ? {} : { failureKind: "config" as const }) });
        if (!skipped) mark("execution", "vu-teardown-failed");
      }
    }
    addWindow({ phase, stageId: null, startOffsetMs: begin, endOffsetMs: offset() });
    try {
      if (!controller.signal.aborted && !deps.signal.aborted) await runLifecycle("teardown");
    } finally {
      try { await deps.closeRun?.(); } catch { mark("execution", "teardown-failed"); }
      deps.signal.removeEventListener("abort", abort);
      progressStop.abort(); await progressTask;
    }
  }
  if (progressFailure) throw progressFailure.error;
  const audit = deps.gate.audit?.(); if (audit?.incomplete) mark("metrics", "metrics-budget-exhausted");
  const measurementDurationMs = measurementStart === null || launchEnd === null ? 0 : launchEnd - measurementStart;
  const drainDurationMs = launchEnd === null || measurementEnd === null ? 0 : Math.max(0, measurementEnd - launchEnd);
  const cutoff = acceptedAbortOffset;
  const phaseWindows = cutoff === null ? windows : windows.filter((w) => (w.phase !== "measurement" && w.phase !== "drain") || w.startOffsetMs <= cutoff).map((w) =>
    w.phase === "measurement" || w.phase === "drain" ? { ...w, endOffsetMs: Math.min(w.endOffsetMs, cutoff) } : w);
  const summary = deps.metrics.finish({ scenarioWindows: scenarioWindows(schedule, measured, stopReason), activity: activity?.snapshot(), startedAt: measurementStart === null ? runWall : runWall + measurementStart, finishedAt: measurementEnd === null ? runWall + (cutoff ?? offset()) : runWall + measurementEnd,
    measurementStartOffsetMs: measurementStart, measurementEndOffsetMs: measurementEnd, stopReason, plannedIterations: planned, lifecycle, completeness, phaseWindows, thresholds: deps.execution?.thresholds, timelineUncertaintyMs: deps.timelineUncertaintyMs?.(),
    load: { ...activity?.total, stopReason, ...(keyPool && { keyPool: keyPool.summary() }), ...(allocator && { dataAllocation: allocator.summary }),
      ...(protection ? { protection } : {}), ...(launchStopReason ? { launchStopReason } : {}), plannedDurationMs: schedule.durationMs, measurementDurationMs, drainDurationMs, policyLimitedMs: Math.max(0, policyWaitEnd - policyWaitBase), saturated: completeness.load.reasons.includes("resource-saturated"), maxVus: schedule.maxVus,
      maxRequestConcurrency: schedule.effective.maxRequestConcurrency, requestedMaxRequestConcurrency: schedule.requested.maxRequestConcurrency, requestedMaxRps: schedule.requested.maxRps, effectiveMaxRps: schedule.effective.maxRps,
      ...(arrival ? { targetArrivalRate: { availability: "available" as const, value: schedule.durationMs ? areaAt(parts, schedule.durationMs) / (schedule.durationMs / 1000) : initial }, actualStartRate: measurementDurationMs > 0 ? { availability: "available" as const, value: started * 1000 / measurementDurationMs } : { availability: "unavailable" as const, reason: "no-data" as const } } : {}) } });
  notify("finished", summary);
  return summary;
}

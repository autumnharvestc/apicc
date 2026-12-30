// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { ContractWorkspaceSchema, StressPlanSchema, SuiteAssetSchema, type RequestBody } from "@apitern/core/schema";
import { defaultAgentConfig, defaultPolicyConfig, ProjectExecutionAgentsSchema } from "@apitern/execution/contract";
import { workspaceFixture } from "../../../../../packages/core/tests/helpers/contractFixtures.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { createOnlineExecutionStore } from "../../../src/renderer/src/stores/onlineExecution.js";
import { createOnlineProjectAdapter } from "../../../src/renderer/src/stores/onlineProjectAdapter.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";

it.each(["zh-CN","en"] as const)("RUN-8 describes a script refusal without promising a missing list (%s)",locale=>{
  const {i18n}=createI18nInstance();
  i18n.global.locale.value=locale;
  const note=i18n.global.t("onlineExecution.reasons.script-admission-denied");
  expect(note).toMatch(/未获批准|approval|approve/i);
  expect(note).toMatch(/管理员|administrator/i);
  expect(note).not.toMatch(/[:：]\s*$/);
});
import OnlineRunLaunch from "../../../src/renderer/src/components/online/OnlineRunLaunch.vue";
import TestView from "../../../src/renderer/src/components/TestView.vue";
import { previewOnlineSuite, runOnlineSuite } from "../../../src/renderer/src/execution/launch.js";
import OnlineExecutionPanel from "../../../src/renderer/src/components/online/OnlineExecutionPanel.vue";
import type { OnlineExecutionInput } from "../../../src/shared/online/execution.js";
import { scheduleAgents } from "../../helpers/scheduling.js";

enableAutoUnmount(afterEach);

const csv = "data/rows.csv";
const upload = "data/upload.csv";
const firstFile = { refId: "first", version: "1", hash: "a".repeat(64) };
const nextFile = { refId: "next", version: "1", hash: "b".repeat(64) };
const material = (file: typeof firstFile) => ({...file, fileName: file.refId + ".csv", size: 12, kind: "file" as const});

async function fileSuite(entry: "test" | "launch", nestedAgent = false,
  options: { body?: RequestBody; override?: RequestBody; noDriver?: boolean } = {}) {
  const calls: Extract<OnlineExecutionInput, {operation: "run"}>[] = [];
  const metadata = {
    credentials: [], attachments: [material(firstFile), material(nextFile)],
    defaults: { version: "1", attachmentPaths: { [csv]: firstFile, ...(options.body ? { [upload]: firstFile } : {}) } },
    capabilities: ["material.read", "task.execute"],
  };
  let waitForRead: Promise<void> | undefined;
  const execution = createOnlineExecutionStore({ onlineExecution: async input => {
    if (input.operation === "materials") { await waitForRead; return structuredClone(metadata); }
    if (input.operation !== "run") return [];
    calls.push(input);
    return { kind: "not-submitted", reason: "attachment-unavailable", paths:[csv] };
  } });
  const scope = { workspaceId: "11", groupId: "22", projectId: "33" };
  execution.activate({ scope, ownerId: "7", serverId: "https://control.test/api/v1" });
  execution.setVisible(true);
  const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  const collection = project.collections[0]!, asset = collection.apis[0]!;
  asset.cases = [{ id: "File", name: "File case", scope: "base", parameters: {}, assertions: [], preOperations: [], postOperations: [],
    dataDriver: { sourcePath: csv, format: "csv" } }];
  if (options.noDriver) delete asset.cases[0]!.dataDriver;
  if (options.body) {
    const request = asset.contract.request;
    if (request.protocol !== "http") throw new Error("Expected HTTP upload fixture");
    request.body = options.body;
    if (options.override) asset.cases[0]!.requestOverride = { ...request, body: options.override };
  }
  const suite = SuiteAssetSchema.parse({ formatVersion: 1, id: crypto.randomUUID(), name: "File suite",
    selection: { kind: "explicit", entries: [{ kind: "case", id: crypto.randomUUID(), collectionId: collection.id,
      folderIds: [], apiId: asset.contract.id, caseId: "File" }] } });
  if (nestedAgent) {
    const workflowId = crypto.randomUUID();
    project.workflows = [{ id: workflowId, name: "Nested files", executionVersion: 2, status: "enabled", inputs: {}, outputs: {},
      limits: { maxConcurrency: 4, timeoutMs: 300000 }, edges: [],
      nodes: [{ id: "request", kind: "request", apiId: asset.contract.id, caseId: "File" }] }];
    suite.selection = { kind: "explicit", entries: [{ kind: "workflow", workflowId, id: crypto.randomUUID() }] };
    execution.agents = scheduleAgents();
    execution.agents.agents[0]!.runtime!.capabilities.push("task:suite");
    execution.selectLocation({kind:"agent",agentId:"5"});
  }
  project.suites = [suite];
  execution.project = project;
  execution.saved = JSON.stringify(project);
  execution.view = { project, problems: [], assets: { ...scope, format: "contract-files-v1", contractProjectId: project.id,
    version: "17", manifestHash: "a".repeat(64), files: [] } };
  await execution.reloadMaterials();
  const adapter = createOnlineProjectAdapter(execution, createMemoryApi(), () => false, () => false);
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = entry === "test" ? "zh-CN" : "en";
  const global = { plugins: [i18n] };
  await flushPromises();
  await adapter.testing.select("suite", suite.id);
  if (nestedAgent) await adapter.editor.load(adapter.apiEntries().find(row => row.asset.contract.id === asset.contract.id)!.locator);
  const panel = entry === "test"
    ? mount(TestView, { props: { editor: adapter.editor, cases: adapter.cases, testing: adapter.testing, pane: "suites",
      reportError: vi.fn(), suiteExecution: execution,
      externalSuitePreview: (allow: boolean) => previewOnlineSuite(project, [asset], "17", suite.id, allow),
      externalSuiteRun: (allow: boolean) => runOnlineSuite(execution, suite, allow) }, global })
    : mount(OnlineRunLaunch, { props: { execution, adapter, reportError: vi.fn() }, global });
  if (entry === "test") await panel.get('[data-testid="suite-preview"]').trigger("click");
  else {
    await panel.get('[data-testid="launch-kind"]').setValue("suite");
    await panel.get('[data-testid="launch-target"]').setValue(true);
  }
  await flushPromises();
  const run = panel.get(entry === "test" ? '[data-testid="suite-run"]' : '[data-testid="run-btn"]');
  const review = async () => {
    await flushPromises();
    const button = panel.get(entry === "test" ? '[data-testid="suite-preview"]' : '[data-testid="launch-suite-review"]');
    expect(button.attributes("disabled")).toBeUndefined();
    await button.trigger("click");
    await flushPromises();
  };
  return { calls, execution, metadata, panel, run, review, adapter,
    delay(read: Promise<void>) { waitForRead = read; },
    close() { execution.setVisible(false); adapter.stop(); } };
}

it.each(["test", "launch"] as const)("RC1-01 %s refuses a rebound path until the replacement is reviewed", async entry => {
  const { execution, calls, panel, run, review, close } = await fileSuite(entry);
  try {
    expect(run.attributes("disabled")).toBeUndefined();
    execution.bindAttachment("unused.csv", "next");
    await flushPromises();
    expect(run.attributes("disabled")).toBeUndefined();
    execution.bindAttachment(csv, "next");
    await flushPromises();
    await run.trigger("click"); await flushPromises();
    expect(calls).toEqual([]);
    expect(execution.submissions).toHaveLength(0);
    expect(run.attributes("disabled")).toBeDefined();
    expect(panel.text()).toMatch(entry === "test" ? /重新预览/ : /review/i);
    await review();
    const shown = panel.get('[data-testid="suite-file-scope"]').text();
    expect(shown).toContain(csv);
    expect(shown).toContain("next");
    expect(shown).toContain("bbbbbbbbbbbb");
    expect(shown).not.toContain("first.csv");
    await panel.get(entry === "test" ? '[data-testid="suite-preview-cancel"]' : '[data-testid="launch-suite-cancel"]').trigger("click");
    expect(run.attributes("disabled")).toBeDefined();
    await run.trigger("click"); expect(calls).toEqual([]);
    await review();
    await Promise.all([run.trigger("click"), run.trigger("click")]); await flushPromises();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({expectedVersion:"17", materials:{attachmentPaths:{[csv]:nextFile}}});
    expect(execution.submissions).toHaveLength(0);
    expect(panel.text()).not.toContain("attachment-unavailable");
  } finally { close(); }
});

it.each([["test", false], ["launch", false], ["test", true], ["launch", true]] as const)(
  "RC1-01 %s invalidates only effective request uploads while the CSV stays fixed (workflow agent %s)", async (entry, nestedAgent) => {
    const { execution, calls, panel, run, review, close } = await fileSuite(entry, nestedAgent, {
      body: { kind: "binary", file: { path: nestedAgent ? "default.csv" : upload }, contentType: "text/csv" },
      override: nestedAgent ? { kind: "multipart", entries: [
        { kind: "file", id: crypto.randomUUID(), name: "old", enabled: false, file: { path: "disabled.csv" } },
        { kind: "text", id: crypto.randomUUID(), name: "note", enabled: true, value: "text.csv" },
        { kind: "file", id: crypto.randomUUID(), name: "active", enabled: true, file: { path: upload } },
      ] } : undefined,
    });
    try {
      expect(run.attributes("disabled")).toBeUndefined();
      for (const path of ["default.csv", "disabled.csv", "text.csv"]) execution.bindAttachment(path, "next");
      await flushPromises();
      expect(run.attributes("disabled")).toBeUndefined();
      execution.bindAttachment(upload, "next");
      await flushPromises();
      await run.trigger("click"); await flushPromises();
      expect(calls).toHaveLength(0);
      expect(execution.submissions).toHaveLength(0);
      expect(run.attributes("disabled")).toBeDefined();
      await review();
      expect(panel.text()).toContain(entry === "test" ? "文件行数待执行端读取" : "Row count depends on the file");
      const files = panel.get('[data-testid="suite-file-scope"]').findAll("li").map(row => row.text());
      expect(files).toHaveLength(2);
      expect(files).toEqual(expect.arrayContaining([
        expect.stringMatching(/data\/rows\.csv.*first\.csv/),
        expect.stringMatching(/data\/upload\.csv.*next\.csv/),
      ]));
      await run.trigger("click"); await flushPromises();
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ materials: { attachmentPaths: { [csv]: firstFile, [upload]: nextFile } } });
    } finally { close(); }
  },
);

it.each(["test", "launch"] as const)("RC1-01 %s reviews upload-only bindings without obscuring known execution counts", async entry => {
  const { execution, calls, panel, run, close } = await fileSuite(entry, false, {
    body: { kind: "binary", file: { path: upload }, contentType: "text/csv" }, noDriver: true,
  });
  try {
    expect(panel.text()).toContain(entry === "test" ? "预计 1 次用例执行" : "Up to 1 execution");
    expect(panel.text()).not.toContain("Up to 1 executions");
    expect(panel.text()).not.toMatch(/文件行数待执行端读取|Row count depends on the file/);
    expect(panel.get('[data-testid="suite-file-scope"]').text()).toContain(upload);
    execution.unbindAttachment(upload); await flushPromises();
    expect(run.attributes("disabled")).toBeDefined();
    await run.trigger("click"); await flushPromises();
    expect(calls).toHaveLength(0);
  } finally { close(); }
});

it.each(["binary", "multipart"] as const)("RC1-01 skips attachment review for path-free %s samples", async kind => {
  const { panel, run, close } = await fileSuite("launch", false, {
    noDriver: true,
    body: kind === "binary"
      ? { kind, file: { path: "", sampleBytes: 0 }, contentType: "application/octet-stream" }
      : { kind, entries: [{ kind: "file", id: crypto.randomUUID(), name: "sample", enabled: true, file: { path: "", sampleBytes: 8 } }] },
  });
  try {
    expect(panel.find('[data-testid="suite-file-scope"]').exists()).toBe(false);
    expect(run.attributes("disabled")).toBeUndefined();
  } finally { close(); }
});

it.each(["test", "launch"] as const)("RC1-01 %s rejects missing, replaced and revoked file selections", async entry => {
  const {execution, metadata, calls, panel, run, review, close} = await fileSuite(entry);
  try {
    execution.unbindAttachment(csv); await flushPromises();
    await run.trigger("click"); await flushPromises();
    expect(calls).toHaveLength(0);
    expect(panel.text()).toMatch(entry === "test" ? /未绑定/ : /not bound/i);
    execution.bindAttachment(csv, "first"); await flushPromises(); await review();
    metadata.attachments[0] = material({...firstFile, version:"2", hash:"c".repeat(64)});
    await run.trigger("click"); await flushPromises();
    expect(calls).toHaveLength(0);
    expect(panel.text()).toMatch(entry === "test" ? /版本或摘要已变化/ : /version or digest|version or hash/i);
    execution.bindAttachment(csv, "first"); await flushPromises(); await review();
    metadata.attachments.shift();
    await execution.reloadMaterials(); await flushPromises();
    expect(run.attributes("disabled")).toBeDefined();
    expect(panel.text()).toMatch(entry === "test" ? /附件已删除/ : /deleted|unavailable/i);
    execution.bindAttachment(csv, "next"); await flushPromises(); await review();
    metadata.capabilities = ["history.read"];
    await run.trigger("click"); await flushPromises();
    expect(calls).toHaveLength(0);
    expect(execution.submissions).toHaveLength(0);
    expect(run.attributes("disabled")).toBeDefined();
    expect(panel.text()).not.toContain("next.csv");
  } finally { close(); }
});

it.each(["test", "launch"] as const)("RC1-01 %s drops pending confirmation on cancellation or a remote default change", async entry => {
  const {execution, metadata, delay, calls, panel, run, review, close} = await fileSuite(entry);
  let release!: () => void;
  try {
    delay(new Promise<void>(resolve => { release = resolve; }));
    await run.trigger("click");
    await panel.get(entry === "test" ? '[data-testid="suite-preview-cancel"]' : '[data-testid="launch-suite-cancel"]').trigger("click");
    release(); await flushPromises();
    expect(calls).toEqual([]);
    await review();
    metadata.defaults = {version:"2",attachmentPaths:{[csv]:nextFile}};
    await run.trigger("click"); await flushPromises();
    expect(calls).toEqual([]);
    expect(execution.materials.attachmentPaths[csv]).toEqual(nextFile);
    expect(run.attributes("disabled")).toBeDefined();
    expect(panel.text()).not.toContain("first.csv");
  } finally { release(); close(); }
});

it.each(["test", "launch"] as const)("RC1-01 %s checks full agent file digests and revokes saved-case consent for a nested workflow", async entry => {
  const {execution, metadata, adapter, calls, panel, run, review, close} = await fileSuite(entry, true);
  try {
    const key = adapter.editor.activeKey!;
    const owner = JSON.stringify([key, adapter.editor.sessions[key]!.generation]);
    const unit = JSON.stringify([owner, "File", "base"]);
    adapter.cases.overrideDrafts.set(unit, { text: "{", error: "invalid" });
    await flushPromises();
    const consent = panel.get<HTMLInputElement>(entry === "test" ? '[data-testid="suite-saved-only"]' : '[data-testid="launch-saved-only"]');
    await consent.setValue(true);
    expect(run.attributes("disabled")).toBeUndefined();
    const changed = {...firstFile, hash:"a".repeat(63) + "b"};
    metadata.attachments[0] = material(changed);
    await run.trigger("click"); await flushPromises();
    expect(calls).toHaveLength(0);
    expect(consent.element.checked).toBe(false);
    expect(run.attributes("disabled")).toBeDefined();
    execution.bindAttachment(csv, "first");
    await review();
    expect(run.attributes("disabled")).toBeDefined();
    await consent.setValue(true);
    expect(run.attributes("disabled")).toBeUndefined();
    await run.trigger("click"); await flushPromises();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({location:{kind:"agent",agentId:"5"},materials:{attachmentPaths:{[csv]:changed}}});
    expect(consent.element.checked).toBe(false);
    expect(adapter.cases.overrideDrafts.get(unit)?.text).toBe("{");
  } finally { close(); }
});

it.each([["test", "local"], ["test", "agent"], ["launch", "local"], ["launch", "agent"], ["workflow", "local"], ["workflow", "agent"]] as const)(
  "RA-13 online %s / %s binds one consent to the saved workflow case and location", async (entry, kind) => {
    const requests: OnlineExecutionInput[] = [];
    const execution = createOnlineExecutionStore({ onlineExecution: async input => {
      if (input.operation !== "run") return [];
      requests.push(input);
      return { kind: "not-submitted", reason: "preparation-failed" };
    } });
    const scope = { workspaceId: "11", groupId: "22", projectId: "33" };
    execution.activate({ scope, ownerId: "7", serverId: "https://control.test/api/v1" });
    execution.setVisible(true);
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const asset = project.collections[0]!.apis[0]!;
    asset.cases = ["Target", "Other"].map(name => ({ id: name, name, scope: "base", parameters: {}, assertions: [], preOperations: [], postOperations: [] }));
    const workflowId = crypto.randomUUID();
    project.workflows = [{ executionVersion: 2, inputs: {}, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 },
      id: workflowId, name: "Saved flow", status: "enabled", edges: [],
      nodes: [{ id: "request", kind: "request", apiId: asset.contract.id, caseId: "Target" }] }];
    const parentId = crypto.randomUUID(), environmentId = crypto.randomUUID();
    const selectedScope = entry === "workflow" ? "Staging" : "base";
    if (entry === "workflow") {
      project.environments = [{ id: environmentId, name: selectedScope, variables: {}, baseUrls: {} }];
      execution.environmentId = environmentId;
      asset.cases.push({ ...asset.cases[0]!, name: "Saved staging case", scope: selectedScope });
      project.workflows.push({ executionVersion: 2, inputs: {}, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 },
        id: parentId, name: "Parent", status: "published", edges: [],
        nodes: [{ id: "call", kind: "subflow", workflowId, inputs: {}, outputs: {} }] });
    }
    const suite = SuiteAssetSchema.parse({ formatVersion: 1, id: crypto.randomUUID(), name: "Indirect",
      selection: { kind: "explicit", entries: [{ kind: "workflow", workflowId, id: crypto.randomUUID() }] } });
    project.suites = [suite];
    execution.project = project;
    execution.saved = JSON.stringify(project);
    execution.view = { project, problems: [], assets: { ...scope, format: "contract-files-v1", contractProjectId: project.id,
      version: "17", manifestHash: "a".repeat(64), files: [] } };
    const configuration = { configVersion: "1", appliedConfigVersion: "1", pendingFields: [], restartRequiredFields: [], status: "applied" };
    const agent = Object.fromEntries(["maxConcurrentStressJobs", "maxStressProcesses", "maxStressVus", "maxStressRequestConcurrency", "maxStressRps", "maxStressMetricMemoryBytes"]
      .map(key => [key, defaultAgentConfig[key as keyof typeof defaultAgentConfig]]));
    execution.agents = ProjectExecutionAgentsSchema.parse({ defaultAgentId: "5", canManageScripts: false, policy: defaultPolicyConfig, policyVersion: "1",
      agents: [{ id: "5", name: "Agent 5", acceptingJobs: true, availability: "available", lastSeenAt: null, configuration,
        policy: defaultPolicyConfig, policyVersion: "1", scriptsAllowed: false,
        runtime: { protocolVersion: 1, sessionId: "test", coreBuildId: "a".repeat(64), scriptApiId: "b".repeat(64),
          nodeVersion: "22.19.0", v8Version: "12.4", runtimeCompatibilityId: "recorded", capabilities: ["task:suite", "task:workflow"], configuration },
        stressConfiguration: { agent, sources: { "agent.maxStressRps": "default", "agent.maxStressRequestConcurrency": "default",
          "policy.maxStressRps": "default", "policy.maxStressRequestConcurrency": "default" } },
        scriptGrant: { version: "0", scope: "script-version", scripts: [] } }] });
    const remote = { kind: "agent", agentId: "5" } as const, local = { kind: "local" } as const;
    execution.selectLocation(kind === "local" ? remote : local);
    const adapter = createOnlineProjectAdapter(execution, createMemoryApi(), () => false, () => false);
    const { i18n } = createI18nInstance();
    i18n.global.locale.value = "en";
    const locate = vi.fn();
    const global = { plugins: [i18n], provide: entry === "test" ? { openTestUsage: locate } : { openLaunchTarget: locate } };
    try {
      await flushPromises();
      await adapter.testing.select("suite", suite.id);
      await adapter.editor.load(adapter.apiEntries().find(row => row.asset.contract.id === asset.contract.id)!.locator);
      const key = adapter.editor.activeKey!;
      const owner = JSON.stringify([key, adapter.editor.sessions[key]!.generation]);
      const unit = JSON.stringify([owner, "Target", selectedScope]);
      adapter.cases.overrideDrafts.set(JSON.stringify([owner, "Other", "base"]), { text: "{", error: "invalid" });
      if (entry === "workflow") adapter.cases.overrideDrafts.set(JSON.stringify([owner, "Target", "base"]), { text: "{", error: "invalid" });
      const panel = entry === "test"
        ? mount(TestView, { props: { editor: adapter.editor, cases: adapter.cases, testing: adapter.testing, pane: "suites",
          reportError: vi.fn(), executionLocation: [execution.location, execution.environmentId],
          externalSuitePreview: (allow: boolean) => previewOnlineSuite(project, [asset], execution.view!.assets.version, suite.id, allow),
          externalSuiteRun: (allow: boolean) => runOnlineSuite(execution, suite, allow) }, global })
        : mount(OnlineRunLaunch, { props: { execution, adapter, reportError: vi.fn() }, global });
      if (entry === "launch") {
        await panel.get('[data-testid="launch-kind"]').setValue("suite");
        await panel.get('[data-testid="launch-target"]').setValue(true);
      } else if (entry === "workflow") {
        await panel.get('[data-testid="launch-kind"]').setValue("workflow");
        await panel.get(`[data-testid="launch-target"][value="${workflowId}"]`).setValue(true);
      }
      await flushPromises();
      const run = panel.get(entry === "test" ? '[data-testid="suite-run"]' : '[data-testid="run-btn"]');
      const consent = entry === "test" ? '[data-testid="suite-saved-only"]' : '[data-testid="launch-saved-only"]';
      expect(run.attributes("disabled")).toBeUndefined();
      expect(panel.find(consent).exists()).toBe(false);
      adapter.cases.overrideDrafts.set(unit, { text: "{", error: "invalid" });
      await flushPromises();
      expect(run.attributes("disabled")).toBeDefined();
      if (entry === "workflow") {
        await panel.get(consent).setValue(true);
        await panel.get(`[data-testid="launch-target"][value="${parentId}"]`).setValue(true);
        expect(run.attributes("disabled")).toBeDefined();
        expect(panel.text()).toContain("Saved staging case");
        expect(panel.get(".field-error").text()).toContain("select the saved version");
      }
      await panel.get('[data-testid="suite-draft-target"]').trigger("click");
      expect(locate).toHaveBeenCalledWith("case", "Target", { locator: adapter.editor.locator, caseId: "Target", scope: selectedScope });
      await run.trigger("click");
      expect(requests).toEqual([]);
      expect(execution.submissions).toHaveLength(0);
      const choice = panel.get<HTMLInputElement>(consent);
      expect(panel.text()).toContain(i18n.global.t("runImprovements.useSavedVersion", { revision: "17" }));
      await choice.setValue(true);
      execution.selectLocation(kind === "local" ? local : remote);
      if (entry === "test") await panel.setProps({ executionLocation: [execution.location, execution.environmentId] });
      await flushPromises();
      expect(choice.element.checked).toBe(false);
      expect(run.attributes("disabled")).toBeDefined();
      await choice.setValue(true);
      adapter.cases.overrideDrafts.get(unit)!.text = "[";
      await flushPromises();
      expect(choice.element.checked).toBe(false);
      expect(run.attributes("disabled")).toBeDefined();
      await choice.setValue(true);
      await Promise.all([run.trigger("click"), run.trigger("click")]);
      await flushPromises();
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({ operation: "run", expectedVersion: "17", location: { kind },
        ...(entry === "workflow" ? { environmentId, target: { kind: "workflow", workflowId: parentId } }
          : { target: { kind: "suite", suiteId: suite.id, allowDraft: false } }) });
      expect(adapter.cases.overrideDrafts.get(unit)?.text).toBe("[");
      expect(choice.element.checked).toBe(false);
      expect(run.attributes("disabled")).toBeDefined();
      adapter.cases.overrideDrafts.delete(unit);
      await flushPromises();
      expect(run.attributes("disabled")).toBeUndefined();
    } finally { execution.setVisible(false); adapter.stop(); }
  },
);
it.each(['selection','remount','cancel'] as const)('launches the saved stress environment and revokes hidden origin consent after %s', async change => {
  const requests: OnlineExecutionInput[]=[];
  const execution=createOnlineExecutionStore({onlineExecution:async input=>{
    requests.push(input);
    if(change==='cancel' && input.operation==='report') throw Error('run-record-unavailable');
    if(input.operation!=='run')throw Error('unexpected-operation');
    if(change==='cancel')throw Error("Error invoking remote method 'online:execution': Error: local-run-cancelled");
    return {location:{kind:'local'},runId:input.runId,snapshotId:'66',manifestHash:'a'.repeat(64),runtimeCompatibilityId:'compatible',scriptTimeoutMs:3000,output:{kind:'stress-failure',error:'worker-failed',started:false,requests:{started:0,completed:0}}};
  }});
  const scope={workspaceId:'11',groupId:'22',projectId:'33'};
  execution.activate({scope,ownerId:'7',serverId:'https://control.test/api/v1'}); execution.setVisible(true);
  const project=ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  const planEnvironment='00000000-0000-4000-8000-000000000019', projectEnvironment='00000000-0000-4000-8000-000000000029';
  project.workflows = [{ executionVersion: 2 as const, inputs: {}, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 },id:"00000000-0000-4000-8000-000000000091",name:"Saved workflow",status:"enabled",nodes:[{id:"noop",kind:"noop"}],edges:[]}];
  project.environments=[{id:planEnvironment,name:'Bound plan environment',variables:{},baseUrls:{}},{id:projectEnvironment,name:'Other project environment',variables:{},baseUrls:{}}];
  project.stressPlans=[{formatVersion:1,id:'bound-stress-environment',name:'Bound plan',updatedAt:0,plan:StressPlanSchema.parse({formatVersion:1,target:{kind:'workflow',workflowId:'00000000-0000-4000-8000-000000000091'},environmentId:planEnvironment,load:{kind:'constant-vus',vus:1},termination:{maxIterations:1}})}];
  execution.project=project; execution.saved=JSON.stringify(project); execution.environmentId=projectEnvironment;
  execution.view={project,problems:[],assets:{...scope,format:'contract-files-v1',contractProjectId:project.id,version:'1',manifestHash:'a'.repeat(64),files:[]}};
  const adapter=createOnlineProjectAdapter(execution,createMemoryApi(),()=>false,()=>false);
  const {i18n}=createI18nInstance(); i18n.global.locale.value='zh-CN';
  const options={props:{execution,adapter,reportError:vi.fn()},global:{plugins:[i18n]}};
  let view=mount(OnlineRunLaunch,options);
  try {
    await view.get('[data-testid="launch-kind"]').setValue('stress'); await view.get('[data-testid="launch-target"]').setValue(true); await flushPromises();
    expect(view.get('.launch-preview').text()).toContain('Bound plan environment');
    await view.get('.stress-launch input:not([type=number])').setValue('http://127.0.0.1:8123');
    await view.get('[data-testid="launch-stress-confirm"]').trigger('click'); await flushPromises();
    expect(view.get('[data-testid="run-btn"]').attributes('disabled')).toBeUndefined();
    if(change==='cancel'){
      await view.get('[data-testid="run-btn"]').trigger('click'); await flushPromises();
      expect(execution.submissions).toHaveLength(1);
      const {runId, context, location} = execution.submissions[0]!;
      expect(requests).toEqual([
        expect.objectContaining({operation:'run', runId, context, location:{kind:'local'}, environmentId:planEnvironment}),
        {operation:'report', runId, context, location},
      ]);
      expect(execution.submissions[0]).toMatchObject({pending:false, stopRequested:true});
      expect(view.text()).not.toContain('local-run-cancelled');
      expect(view.text()).toContain(i18n.global.t('runRecords.cancelledLocal'));
      return;
    }
    if(change==='selection'){
      await view.get('[data-testid="launch-kind"]').setValue('workflow');
      await view.get('[data-testid="launch-kind"]').setValue('stress');
      await view.get('[data-testid="launch-target"]').setValue(true); await flushPromises();
    } else {
      view.unmount(); view=mount(OnlineRunLaunch,options); await flushPromises();
      await view.get('[data-testid="launch-kind"]').setValue('stress');
      await view.get('[data-testid="launch-target"]').setValue(true); await flushPromises();
    }
    expect(view.get<HTMLInputElement>('.stress-launch input:not([type=number])').element.value).toBe('');
    expect(view.get('[data-testid="run-btn"]').attributes('disabled')).toBeDefined();
    expect(requests).toHaveLength(0);
    await view.get('.stress-launch input:not([type=number])').setValue('http://127.0.0.1:8123');
    await view.get('[data-testid="launch-stress-confirm"]').trigger('click'); await flushPromises();
    await view.get('[data-testid="run-btn"]').trigger('click'); await flushPromises();
    expect(requests).toHaveLength(1); expect(requests[0]).toMatchObject({environmentId:planEnvironment,target:{kind:'stress',plan:{environmentId:planEnvironment}}});
    expect(execution.environmentId).toBe(projectEnvironment);
  } finally {execution.setVisible(false); adapter.stop();}
});
it("shows the recovered local report verdict, request fact and reason only for its exact run ID", async () => {
  const execution = createOnlineExecutionStore({onlineExecution:async () => []});
  const runId = crypto.randomUUID();
  execution.resultSelection = {kind:"local",runId};
  execution.report = {executionId:runId,verdict:"timed-out",executionFact:"uncertain",reasonCode:"job-timeout"};
  const { i18n } = createI18nInstance(); i18n.global.locale.value = "en";
  const panel = mount(OnlineExecutionPanel,{props:{execution,reportOnly:true},global:{plugins:[i18n]}});
  const report = panel.get('[data-testid="online-execution-report"]');
  expect(report.text()).toContain(i18n.global.t("onlineExecution.states.timed-out"));
  expect(report.text()).toContain(i18n.global.t("onlineExecution.states.uncertain"));
  expect(report.get('[role="alert"]').text()).toBeTruthy();
  execution.resultSelection = {kind:"local",runId:crypto.randomUUID()}; await flushPromises();
  expect(panel.find('[data-testid="online-execution-report"]').exists()).toBe(false);
});
it("keeps online selection read-only, preserves the exact dispatched case and only opens that submission", async () => {
  const requests: Array<Extract<OnlineExecutionInput, {operation:"run"}>> = [];
  let settle!: () => void;
  const gate = new Promise<void>(resolve => { settle = resolve; });
  let finishWorkflow: (() => void) | undefined;
  const execution = createOnlineExecutionStore({ onlineExecution: async input => {
    if (input.operation !== "run") return [];
    requests.push(input);
    if (input.target.kind === "workflow") {
      await new Promise<void>(resolve => { finishWorkflow = resolve; });
      return { location:{kind:"local"}, runId:input.runId, snapshotId:"66", manifestHash:"a".repeat(64), runtimeCompatibilityId:"local", scriptTimeoutMs:3000,
        output:{kind:"failure",targetKind:"workflow",error:"fixture workflow",result:{collectionId:"",collectionName:"workflow",startedAt:"2026-10-26T16:00:00.000Z",finishedAt:"2026-10-26T16:00:00.001Z",total:0,passed:0,failed:1,cases:[]}} };
    }
    await gate;
    throw new Error("submission-uncertain");
  }});
  const scope = {workspaceId:"11",groupId:"22",projectId:"33"};
  execution.activate({scope,ownerId:"7",serverId:"https://control.test/api/v1"});
  execution.setVisible(true);
  const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  const asset = project.collections[0]!.apis[0]!;
  const linuxId = "00000000-0000-4000-8000-000000000055";
  asset.contract.request.path = " https://tester:synthetic@private.example/users?key=hidden";
  project.environments = [{id:linuxId,name:"Linux",variables:{},baseUrls:{}}];
  asset.cases = ["First", "Second"].map((name, index) => ({id:"case-"+index,name,scope:"base",parameters:{},assertions:[],preOperations:[],postOperations:[]}));
  project.workflows = [{ executionVersion: 2 as const, inputs: {}, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 }, id: "00000000-0000-4000-8000-000000000091", name: "Enabled", status: "enabled", nodes: [{id:"noop",kind:"noop"}], edges: [] }];
  project.stressPlans = [{ formatVersion: 1, id:"saved", name:"Saved plan", updatedAt:0, plan: StressPlanSchema.parse({
    formatVersion:1, target:{kind:"workflow",workflowId:project.workflows[0]!.id}, load:{kind:"constant-vus",vus:1},termination:{maxIterations:1},
  })}];
  execution.project = project; execution.saved = JSON.stringify(project);
  execution.view = { project, problems: [], assets:{...scope,format:"contract-files-v1",contractProjectId:project.id,version:"1",manifestHash:"a".repeat(64),files:[]} };
  const adapter = createOnlineProjectAdapter(execution, createMemoryApi(), () => false, () => false);
  const { i18n } = createI18nInstance(); i18n.global.locale.value = "zh-CN";
  const panel = mount(OnlineRunLaunch, {props:{execution,adapter,reportError:vi.fn()},global:{plugins:[i18n]}});
  try {
    const kind = panel.get('[data-testid="launch-kind"]');
    expect(kind.findAll("option").map(item => item.attributes("value"))).toEqual(["case","suite","workflow","stress"]);
    const search = panel.get<HTMLInputElement>('[data-testid="launch-search"]');
    expect(panel.get(".case-api").text()).not.toContain("synthetic@private");
    await search.setValue("/users");
    expect.soft(panel.findAll('[data-testid="launch-target"]')).toHaveLength(2);
    await search.setValue("Second");
    const filtered = panel.get('[data-testid="launch-target"]'); await filtered.setValue(true); await flushPromises();
    expect(panel.get(".launch-preview h3").text()).toBe("Second");
    expect(panel.get(".launch-preview dl").findAll("dt").map(item => item.text())).toEqual(["接口","用例","环境","执行位置"]);
    await panel.get('[data-testid="launch-clear"]').trigger("click"); await flushPromises();
    expect(search.element.value).toBe("Second");
    expect(panel.find(".launch-preview h3").exists()).toBe(false);
    expect(panel.get('[data-testid="run-btn"]').attributes("disabled")).toBeDefined();
    await search.setValue("");
    const pick = panel.findAll('[data-testid="launch-target"]')[1]!;
    await pick.setValue(true); await flushPromises();
    await search.setValue("First");
    const submit = panel.get('[data-testid="run-btn"]');
    expect(submit.attributes("disabled")).toBeDefined();
    await submit.trigger('click');
    expect(requests).toHaveLength(0);
    await panel.get('[data-testid="reveal-selected"]').trigger('click');
    expect(search.element.value).toBe("");
    expect(panel.get<HTMLInputElement>('input:checked').element.value).toBe(pick.attributes('value'));
    expect(adapter.editor.locator).toBeNull(); expect(requests).toHaveLength(0);
    await panel.setProps({readOnly:true}); expect(panel.get('[data-testid="run-btn"]').attributes("disabled")).toBeDefined();
    await panel.setProps({readOnly:false});
    const button = panel.get('[data-testid="run-btn"]');
    await adapter.editor.load(adapter.apiEntries().find(row=>row.asset.contract.id===asset.contract.id)!.locator);
    const owner=adapter.editor.activeKey!;
    const context=JSON.stringify([owner,adapter.editor.sessions[owner]!.generation]);
    const unit=JSON.stringify([context,"case-1","base"]);
    adapter.cases.overrideDrafts.set(unit,{text:"{",error:"invalid"});
    await flushPromises();
    expect(button.attributes("disabled")).toBeDefined();
    await button.trigger("click");expect(requests).toHaveLength(0);
    await panel.get('[data-testid="launch-saved-only"]').setValue(true);
    adapter.cases.overrideDrafts.set(unit,{text:"[",error:"invalid"});
    await flushPromises();
    expect(panel.get<HTMLInputElement>('[data-testid="launch-saved-only"]').element.checked).toBe(false);
    expect(button.attributes("disabled")).toBeDefined();
    await panel.get('[data-testid="launch-saved-only"]').setValue(true);
    await Promise.all([button.trigger("click"),button.trigger("click")]); await flushPromises();
    expect(requests).toHaveLength(1);
    expect(adapter.cases.overrideDrafts.get(unit)?.text).toBe("[");
    expect(panel.get<HTMLInputElement>('[data-testid="launch-saved-only"]').element.checked).toBe(false);
    adapter.cases.overrideDrafts.delete(unit);
    await flushPromises();
    expect(requests[0]).toMatchObject({operation:"run",expectedVersion:"1",location:{kind:"local"},target:{kind:"debug",invocation:{mode:"case",case:{apiId:asset.contract.id,caseId:"case-1",scope:"base"}}}});
    const recordsButton = panel.findAll("button").find(item => item.text().includes("本次运行") || item.text().includes("View this run"))!;
    await recordsButton.trigger("click"); expect(panel.emitted("records")?.[0]).toEqual([requests[0]!.runId]);
    await panel.findAll('[data-testid="launch-target"]')[0]!.setValue(true); settle(); await flushPromises();
    expect(panel.text()).not.toContain("查看本次运行");
    expect(panel.text()).not.toContain("submission-uncertain");
    await panel.findAll('[data-testid="launch-target"]')[1]!.setValue(true); await button.trigger("click"); await flushPromises();
    expect(panel.text()).toContain("已选中原提交");
    expect(requests).toHaveLength(1);
    await panel.findAll("button").find(item => item.text() === "查看本次运行")!.trigger("click");
    expect(panel.emitted("records")?.at(-1)).toEqual([requests[0]!.runId]);
    await kind.setValue("stress"); await flushPromises();
    await panel.get('[data-testid="launch-target"]').setValue(true); await flushPromises();
    expect(panel.get(".plan-scope").text()).toContain("Enabled");
    expect(button.attributes("disabled")).toBeDefined();
    const origins = panel.get(".stress-launch input:not([type=number])");
    await origins.setValue("http://127.0.0.1:8123"); await panel.get('[data-testid="launch-stress-confirm"]').trigger("click");
    expect(button.attributes("disabled")).toBeUndefined();
    await panel.setProps({ dirtyStressPlanId: "saved" });
    expect(button.attributes("disabled")).toBeDefined();
    expect(panel.text()).toContain("请先保存所选目标");
    await button.trigger("click"); expect(requests).toHaveLength(1);
    await panel.setProps({ dirtyStressPlanId: "other" });
    expect(button.attributes("disabled")).toBeUndefined();
    await origins.setValue("http://127.0.0.1:8124");
    expect(button.attributes("disabled")).toBeDefined(); expect(requests).toHaveLength(1);
    await kind.setValue("workflow"); await panel.get('[data-testid="launch-target"]').setValue(true); await flushPromises();
    await button.trigger("click"); finishWorkflow!(); await flushPromises();
    expect(panel.text()).toContain("查看本次运行"); expect(panel.text()).toContain("运行已结束");
    execution.environmentId = linuxId; await flushPromises();
    expect(panel.text()).not.toContain("查看本次运行"); expect(panel.text()).not.toContain("运行已结束"); expect(requests).toHaveLength(2);
    await button.trigger("click");
    execution.selectLocation({kind:"agent",agentId:"11"}); await flushPromises();
    expect(panel.get('[data-testid="active-run"]').text()).toContain("Enabled");
    expect(panel.get('[data-testid="launch-cancel"]').attributes("disabled")).toBeUndefined();
    finishWorkflow!(); await flushPromises();
    expect(panel.text()).not.toContain("查看本次运行"); expect(panel.text()).not.toContain("运行已结束"); expect(requests).toHaveLength(3);
    expect(execution.submissions[0]).toMatchObject({environmentId:linuxId,location:{kind:"local"},runId:requests[2]!.runId});
  } finally { settle(); finishWorkflow?.(); adapter.stop(); execution.setVisible(false); }
});

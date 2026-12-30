import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDefaultRegistry, fileStorage, type Workspace } from "@apitern/core";
import { runCli } from "../src/main.js";
import { localReportDirectory, readLocalReport } from "../src/mcp/reports.js";
import { CliInputError, CliMachineOutput } from "../src/machineOutput.js";
import { exportStoredReport } from "../src/reporting.js";
import { spawnOwnedCliProcess } from "./helpers/ownedCliProcess.js";

const projectId = randomUUID(), groupId = randomUUID(), collectionId = randomUUID(), apiId = randomUUID();
const caseId = randomUUID(), workflowId = randomUUID(), suiteId = randomUUID(), envId = randomUUID();
const project = `groups/${groupId}/projects/${projectId}`, collection = `${project}/collections/${collectionId}`;
const root = mkdtempSync(join(tmpdir(), "apicc-cli-reports-"));
const prev = process.cwd(), planDir = join(root, ".apicc", "stress-plans", groupId, projectId), plan = join(planDir, "plan.json");
const received: string[] = [];
let onRequest: (() => void) | undefined;
let statusCode = 200;
const server = createServer((req, res) => {
  received.push(req.url!);
  onRequest?.();
  res.statusCode = statusCode;
  res.end("ok");
});
const actions = {
  "A04-1": ["run", collection, "--env", "dev"],
  "A04-2": ["run-workflow", `${project}/workflows/${workflowId}`, "--env", "dev"],
  "A04-3": ["test", "run", suiteId, "--project", project, "--env", "dev"],
  "A04-4": ["run-stress", `${collection}/apis/${apiId}`, "--case", caseId, "--env", "dev", "--concurrency", "1", "--iterations", "1"],
  "A04-7": ["run-stress-plan", project, "--plan", plan],
};
let revision: string;
let runsDir: string;
beforeAll(async () => {
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const workspace: Workspace = {
    formatVersion: 1, id: randomUUID(), name: "A04", variables: {},
    groups: [{ id: groupId, name: "orders", projects: [{
      id: projectId, name: "reports", variables: {}, globals: { query: [], headers: [], cookies: [], body: [] },
      stressPolicy: { trustedOrigins: [baseUrl], deniedOrigins: [] },
      environments: [{ id: envId, name: "dev", variables: { baseUrl }, baseUrls: {} }], models: [], components: [],
      collections: [{ id: collectionId, name: "orders", variables: {}, preOperations: [], postOperations: [], folders: [], apis: [{
        contract: { formatVersion: 1, id: apiId, metadata: { name: "order", description: "", tags: [], version: "1", status: "published" },
          request: { protocol: "http", method: "GET", baseUrl: "{{baseUrl}}", path: "/orders/{{order}}", query: [], pathParams: [], headers: [], cookies: [], auth: { kind: "none" }, body: { kind: "none" } }, responses: [] },
        documentation: "", cases: [{ id: caseId, name: "normal", scope: "base", parameters: { order: "case-a04" },
          assertions: [{ id: "status", target: "status", op: "eq", expected: "200" }], preOperations: [], postOperations: [] }],
      }] }],
      workflows: [{ executionVersion: 2, inputs: {}, outputs: {}, limits: { maxConcurrency: 1, timeoutMs: 30000 },
        id: workflowId, name: "order flow", status: "enabled", nodes: [{ id: "order", kind: "request", apiId, caseId }], edges: [] }],
      suites: [{ formatVersion: 1, id: suiteId, name: "order suite", tags: [], failFast: false, reporters: ["json"],
        selection: { kind: "explicit", entries: [{ id: randomUUID(), kind: "case", collectionId, folderIds: [], apiId, caseId }] } }],
    }] }],
  };
  const initial = await fileStorage.load(root);
  await fileStorage.save(root, workspace, { expectedRevision: initial.revision, deletions: [] });
  mkdirSync(planDir, {recursive:true});
  writeFileSync(plan, JSON.stringify({ formatVersion: 1, environmentId: envId, maxVus: 1,
    target: { kind: "case", collectionId, apiId, caseId }, load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 1 } }));
  revision = (await fileStorage.load(root)).revision;
  process.chdir(root);
});
beforeEach(() => {
  received.length = 0;
  runsDir = join(root, ".apicc", randomUUID());
});
afterEach(async () => {
  process.exitCode = 0;
  onRequest = undefined;
  statusCode = 200;
  expect((await fileStorage.load(root)).revision).toBe(revision);
});
afterAll(async () => {
  process.chdir(prev);
  await new Promise<void>(resolve => server.close(() => resolve()));
  rmSync(root, { recursive: true, force: true });
});

async function run(action: keyof typeof actions, flags: string[] = [], registry = createDefaultRegistry()) {
  const lines: string[] = [];
  const code = await runCli([...actions[action], "--runs-dir", runsDir, ...flags], registry,
    line => lines.push(line), { loadPlugins: false, networkPrivateRoot: join(root, ".apicc", "network") })
    .catch((error: Error) => { lines.push(error.message); return 1; });
  return { code, text: lines.join("\n") };
}

async function runBinary(args: string[]) {
  const entry = fileURLToPath(new URL("../dist/bin.js", import.meta.url));
  const home = join(root, ".apicc", "cli-home");
  const result = await spawnOwnedCliProcess({ args: [entry, "--no-plugins", ...args], cwd: root,
    env: { ...process.env, HOME: home, USERPROFILE: home }, timeoutMs: 15000 }).result;
  expect(result.termination).toBe("exit");
  return { code: result.exitCode, stdout: result.stdout, stderr: result.stderr };
}

describe("CLI report preflight", () => {
  it("F02-6 checks compatibility before sending, then uses one explicitly compatible reporter on collection, workflow and suite",async()=>{
    const registry=createDefaultRegistry();
    const seen:string[]=[];
    const format="local.demo/reporter.orders";
    const base={format,async render(report:import("@apitern/core").RunResult,dir:string) {
      const file=join(dir,"orders.txt");
      const kind=report.suite?"suite":report.workflow?"workflow":"collection";
      seen.push(kind);
      writeFileSync(file,kind+" "+report.passed+"/"+report.total,{flag:"wx"});
      return file;
    }};
    registry.registerReporter({...base,supports:["collection"]});
    const rejected=await run("A04-2",["--reporters",format],registry);
    expect(rejected.code).toBe(1);
    expect(received).toEqual([]);
    registry.registerReporter({...base,supports:["collection","workflow","suite"]});
    for(const id of ["A04-1","A04-2","A04-3"] as const) {
      const result=await run(id,["--reporters",format],registry);
      expect(result.code,result.text).toBe(0);
    }
    expect(seen).toEqual(["collection","workflow","suite"]);
    expect(received).toHaveLength(3);
  });
  it.each(["A04-4","A04-7"] as const)("F02-8 %s renders compatible stress statistics and recovers from the saved result only",async id=>{
    const registry=createDefaultRegistry();
    const format="local.demo/reporter.stress";
    const flags=["--reporters",format];
    const versions:(1|2)[]=[id==="A04-4"?2:1];
    let fail=true;
    registry.registerReporter({format,async render(){throw Error("wrong renderer");},
      stress:{versions,evidence:"summary",async render(result,dir){
        if(fail) throw Error("PRIVATE_BODY");
        const file=join(dir,"summary.txt");
        writeFileSync(file,"用例行 "+result.totalRequests,{flag:"wx"});
        return file;
      }}});
    expect((await run(id,flags,registry)).code).toBe(1);
    expect(received).toEqual([]);
    versions.push(id==="A04-4"?1:2);
    const failed=await run(id,flags,registry);
    expect(received).toHaveLength(1);
    expect(failed.code).toBe(1);
    expect(failed.text).not.toContain("PRIVATE_BODY");
    const report=JSON.parse(readFileSync(join(runsDir,readdirSync(runsDir).find(p=>p.endsWith(".json"))!),"utf8"));
    fail=false;
    const result=await exportStoredReport(report,{registry,runsDir,reporters:format,log:()=>{}});
    expect(result.errors).toEqual([]);
    expect(readFileSync(result.files[0]!.path,"utf8")).toBe("用例行 1");
    expect(received).toHaveLength(1);
  });
  it.each(Object.keys(actions) as (keyof typeof actions)[])("%s rejects an unwritable output before sending", async id => {
    writeFileSync(runsDir, "existing");
    const result = await run(id);
    expect(received).toEqual([]);
    expect(result.code).toBe(1);
    expect(result.text).toContain("报告");
    expect(readFileSync(runsDir, "utf8")).toBe("existing");
  });
  it.each(["A04-1", "A04-2", "A04-3"] as const)("%s rejects the entire list before any request or write", async id => {
    for (const formats of ["html,missing", "json,", "json,json"]) {
      const result = await run(id, ["--reporters", formats]);
      expect(received).toEqual([]);
      expect(result.code).toBe(1);
      expect(result.text).toContain("报告");
      expect(existsSync(runsDir)).toBe(false);
    }
  });
  it.each(["A04-1", "A04-2", "A04-3"] as const)("%s treats JSON as the durable result and reports real requests", async id => {
    const result = await run(id, ["--reporters", "json"]);
    expect(result.code, result.text).toBe(0);
    expect(received).toEqual(["/orders/case-a04"]);
    expect(readdirSync(runsDir)).toHaveLength(1);
    const file = join(runsDir, readdirSync(runsDir)[0]!);
    expect(result.text).toContain(file);
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ projectId, passed: 1, failed: 0,
      requestFacts: { requestStarted: 1, requestCompleted: 1, httpExchanges: 1 } });
  });
  it("A04-7 protects an existing HTML file and rejects an unusable baseline before load", async () => {
    const html = join(root, ".apicc", "existing.html");
    writeFileSync(html, "keep");
    for (const args of [["--html", html], ["--baseline", html]]) {
      const result = await run("A04-7", args);
      expect(received).toEqual([]);
      expect(result.code).toBe(1);
      expect(readFileSync(html, "utf8")).toBe("keep");
    }
  });
  it.each(["A04-4", "A04-7"] as const)("%s validates stress-specific formats and exports HTML alongside JSON", async id => {
    const args = [...actions[id], "--runs-dir", runsDir, "--reporters"];
    const rejected = await runBinary([...args, "json,junit"]);
    expect(rejected.code).toBe(1);
    expect(rejected.stderr).toContain("报告");
    expect(received).toEqual([]);
    const accepted = await runBinary([...args, "json,html"]);
    expect(accepted.code, accepted.stderr).toBe(0);
    expect(received).toEqual(["/orders/case-a04"]);
    const files = readdirSync(runsDir);
    expect(files).toHaveLength(2);
    const json = JSON.parse(readFileSync(join(runsDir, files.find(file => file.endsWith(".json"))!), "utf8"));
    expect(json).toMatchObject({ projectId, verdict: { passed: true } });
    expect(readFileSync(join(runsDir, files.find(file => file.endsWith(".html"))!), "utf8")).toContain("Stress report");
  }, 20000);
  it("A04-1 isolates custom reporters with fixed file names across runs", async () => {
    const registry = createDefaultRegistry();
    registry.registerReporter({ format: "custom", async render(_result, directory) {
      const file = join(directory, "custom.txt");
      writeFileSync(file, String(received.length), { flag: "wx" });
      return file;
    } });
    for (let i = 0; i < 2; i++) {
      const result = await run("A04-1", ["--reporters", "custom"], registry);
      expect(result.code, result.text).toBe(0);
    }
    const files = readdirSync(runsDir, { recursive: true, encoding: "utf8" }).filter(path => path.endsWith(".txt"));
    expect(files.map(path => readFileSync(join(runsDir, path), "utf8")).sort()).toEqual(["1", "2"]);
  });
  it("A04-5 preserves a successful verdict, request facts and other files on a plugin failure", async () => {
    const registry = createDefaultRegistry();
    registry.registerReporter({ format: "broken", async render() { throw new Error("private diagnostic"); } });
    const result = await run("A04-1", ["--reporters", "broken,junit"], registry);
    expect(result.code).toBe(1);
    expect(received).toEqual(["/orders/case-a04"]);
    const files = readdirSync(runsDir);
    expect(files.some(file => file.endsWith(".xml"))).toBe(true);
    const json = join(runsDir, files.find(file => file.endsWith(".json"))!);
    expect(JSON.parse(readFileSync(json, "utf8"))).toMatchObject({ passed: 1, failed: 0 });
    expect(result.text).toContain(json);
    expect(result.text).toContain("broken 报告渲染失败");
    expect(result.text).toContain("业务通过");
    expect(result.text).toContain("请求开始 1");
    expect(result.text).not.toContain("private diagnostic");
  });
  it("A04-5 reports both write and render errors if the output disappears after preflight", async () => {
    onRequest = () => {
      if (existsSync(runsDir)) rmSync(runsDir, { recursive: true, force: true });
      writeFileSync(runsDir, "busy");
    };
    const result = await run("A04-2", ["--reporters", "html"]);
    expect(received).toEqual(["/orders/case-a04"]);
    expect(result.code).toBe(1);
    expect(result.text).toContain("JSON 存档失败");
    expect(result.text).toContain("html 报告渲染失败");
    expect(result.text).toContain("业务通过");
    expect(result.text).not.toContain("JSON 已保留");
  });
  it("A04-6 re-exports only the chosen formats from the original project without another send", async () => {
    const lines: string[] = [];
    const registry = createDefaultRegistry();
    registry.registerReporter({ format: "broken", async render() { throw new Error("private diagnostic"); } });
    const code = await runCli([...actions["A04-2"], "--reporters", "broken"], registry, line => lines.push(line),
      { loadPlugins: false, networkPrivateRoot: join(root, ".apicc", "network") });
    expect(code).toBe(1);
    expect(received).toEqual(["/orders/case-a04"]);
    const id = lines.join("\n").match(/report:[a-f0-9]{64}/)?.[0]!;
    expect(id).toBeTruthy();
    expect(readLocalReport(root, randomUUID(), id)).toBeUndefined();
    const stored = readLocalReport(root, projectId, id)!;
    expect(stored.report).toMatchObject({ workflow: { verdict: "passed" } });
    const outcome = await exportStoredReport(stored.report, { registry, runsDir, reporters: "junit", log: line => lines.push(line) });
    expect(outcome).toMatchObject({ verdict: "passed", requestsStarted: 1, errors: [], files: [{ format: "junit" }] });
    expect(readdirSync(runsDir)).toHaveLength(1);
    expect(readFileSync(outcome.files[0]!.path, "utf8")).toContain('tests="1" failures="0"');
    expect(readLocalReport(root, projectId, id)?.revision).toBe(stored.revision);
    expect(received).toEqual(["/orders/case-a04"]);
  });
});

describe("B03 CLI machine output", () => {
  it("I02-17 refuses a custom destination inside another project's archive before send", async () => {
    const foreign = localReportDirectory(root, randomUUID());
    runsDir = join(foreign, "nested");
    const result = await run("A04-1", ["--reporters", "json"]);
    expect(received).toEqual([]);
    expect(result.code).toBe(1);
    expect(readdirSync(foreign)).toEqual([]);
  });
  it("I02-17 checks linked ancestors before preparing a custom output or HTML path", async () => {
    const foreign = localReportDirectory(root, randomUUID());
    const alias = join(root, ".apicc", "alias");
    symlinkSync(foreign, alias, "junction");
    const html = await run("A04-7", ["--html", join(alias, "summary.html")]);
    runsDir = join(alias, "nested");
    const json = await run("A04-1", ["--reporters", "json"]);
    expect(received).toEqual([]);
    expect([html.code, json.code]).toEqual([1, 1]);
    expect(readdirSync(foreign)).toEqual([]);
  });
  it("I02-17 protects a previous export even across the old and new output flags", async () => {
    const file = join(root, ".apicc", "existing.md");
    writeFileSync(file, "other-project");
    const result = await runBinary(["--output", "json", "export", project, "--format", "markdown", "--output-file", file]);
    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout)).toMatchObject({ status: "rejected" });
    expect(readFileSync(file, "utf8")).toBe("other-project");
  }, 20000);
  it("B03-2 retains report identity and a retry-safe reference after a renderer fails", async () => {
    const registry = createDefaultRegistry();
    registry.registerReporter({ format: "broken", async render() { throw new Error("private diagnostic"); } });
    const lines: string[] = [];
    const code = await runCli(["--output", "json", ...actions["A04-2"], "--reporters", "broken"], registry, line => lines.push(line),
      { loadPlugins: false, networkPrivateRoot: join(root, ".apicc", "network") });
    expect(received).toEqual(["/orders/case-a04"]);
    expect(code).toBe(3);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({ status: "report_failed", exitCode: 3, safeToRetry: false,
      report: { projectId, runId: expect.any(String), definitionRevision: expect.any(String), verdict: "passed", requestsStarted: 1,
        reportId: expect.stringMatching(/^report:/), errors: [{ format: "broken", stage: "render" }] } });
    expect(lines[0]).not.toContain("private diagnostic");
  });
  it.each([["accepted", 0], ["cancelled", 4], ["timeout", 5], ["unknown", 6]] as const)(
    "B03-2 preserves %s and never recommends resending a submitted operation", (status, code) => {
      const output = new CliMachineOutput(), lines: string[] = [];
      output.started();
      output.set({ status, data: { runId: "original" }, safeToRetry: true });
      expect(output.finish(1, line => lines.push(line))).toBe(code);
      expect(JSON.parse(lines[0]!)).toMatchObject({ status, exitCode: code, safeToRetry: false, data: { runId: "original" } });
    });
  it.each([true, false])("RA-05 distinguishes a verified permission error after dispatch (%s) without implying retry", typed => {
    const output = new CliMachineOutput(), lines: string[] = [];
    output.started({ projectRef: "original" });
    output.fail(typed ? new CliInputError("forbidden", "private-diagnostic") : Object.assign(new Error("private-diagnostic"), { code: "forbidden" }));
    expect(output.finish(2, line => lines.push(line))).toBe(6);
    const receipt = JSON.parse(lines[0]!);
    expect(receipt).toMatchObject({ status: "unknown", safeToRetry: false, data: { projectRef: "original" }, error: { code: "outcome_unknown" } });
    expect(receipt.error.message.includes("权限不足")).toBe(typed);
    expect(receipt.error.message).toContain("勿重复提交");
    expect(lines[0]).not.toContain("private-diagnostic");
  });
  it("B03-2 keeps the submitted reference if acknowledgement is lost", () => {
    const output = new CliMachineOutput(), lines: string[] = [];
    output.started({ intentId: "known-intent" });
    output.fail(new Error("private network details"));
    expect(output.finish(0, line => lines.push(line))).toBe(6);
    expect(JSON.parse(lines[0]!)).toMatchObject({ status: "unknown", exitCode: 6, safeToRetry: false, data: { intentId: "known-intent" } });
    expect(lines[0]).not.toContain("private network details");
  });
  it.each(["preflight", "legacy", "submitted"] as const)("B03-2 avoids leaking %s adapter failures or retrying submissions", stage => {
    const output = new CliMachineOutput(), lines: string[] = [];
    if (stage === "preflight") output.fail(new Error("private-keyring-diagnostic"));
    if (stage === "legacy") output.log("private-keyring-diagnostic");
    if (stage === "submitted") { output.started(); output.set({ status: "rejected", safeToRetry: true }); }
    output.finish(1, line => lines.push(line));
    expect(lines[0]).not.toContain("private-keyring-diagnostic");
    if (stage === "submitted") expect(JSON.parse(lines[0]!).safeToRetry).toBe(false);
  });
  it.each(["no-data", "unknown", "incomplete"] as const)("B03-2 never treats %s as a business assertion failure", verdict => {
    const output = new CliMachineOutput(), lines: string[] = [];
    output.setReport({ verdict, requestsStarted: null, files: [], errors: [] });
    expect(output.finish(1, line => lines.push(line))).toBe(6);
    expect(JSON.parse(lines[0]!)).toMatchObject({ status: "unknown", safeToRetry: false, report: { verdict } });
  });
  it("B03-1 emits a single versioned result with the original suite name and no human preamble", async () => {
    const result = await runBinary(["--output", "json", "test", "list", "--project", project]);
    expect(result.code, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ schemaVersion: 1, status: "succeeded", exitCode: 0,
      data: [{ name: "order suite", id: suiteId }] });
  }, 20000);
  it.each(["--output", "--output-file"])("B03-1 keeps export %s independent of global result format", async option => {
    const file = join(root, ".apicc", `document-${option}.md`);
    const result = await runBinary(["--output=json", "export", project, "--format", "markdown", option, file]);
    expect(result.code, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ status: "succeeded", data: { file } });
    expect(readFileSync(file, "utf8")).toContain("order");
  }, 20000);
  it("B03-2 distinguishes rejected commands from business failure after one request", async () => {
    const args = ["--output", "json", ...actions["A04-1"], "--runs-dir", runsDir];
    for (const flag of ["--invalid-option", "--reporters=missing"]) {
      const result = await runBinary([...args, flag]);
      expect(result.code).toBe(2);
      expect(JSON.parse(result.stdout)).toMatchObject({ schemaVersion: 1, status: "rejected", exitCode: 2, safeToRetry: true,
        error: { code: expect.any(String), message: expect.any(String) } });
      expect(result.stderr).not.toBe("");
      expect(received).toEqual([]);
    }
    statusCode = 500;
    const result = await runBinary([...args, "--reporters=json"]);
    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ status: "failed", exitCode: 1, safeToRetry: false,
      report: { verdict: "failed", requestsStarted: 1, errors: [], files: [{ format: "json" }] } });
    expect(received).toEqual(["/orders/case-a04"]);
  }, 30000);
});

import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { localCaseExecutionFixture } from "./mcp-execution.fixture.js";
import { expect, it } from "vitest";

type Snapshot = { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> };
type Lockfile = {
  importers: Record<string, { dependencies: Record<string, { specifier: string; version: string }> }>;
  snapshots: Record<string, Snapshot>;
  packages: Record<string, { resolution: { integrity?: string } }>;
};

// A frozen workspace install caches only the locked tarballs, not every version
// allowed by a published range. Keep the consumer outside the checkout and pin
// each runtime edge separately, including different versions below two parents.
function pinRuntime(lock: Lockfile, roots: string[]) {
  const overrides: Record<string, string> = {};
  const visited = new Set<string>();
  function pin(parent: string, name: string, ref: string) {
    const key = name + "@" + ref;
    const snapshot = lock.snapshots[key];
    if (!snapshot) throw new Error(`No locked runtime dependency for ${parent} > ${key}`);
    // A peer suffix identifies the snapshot to walk, not the tarball version.
    const version = ref.split("(")[0];
    const selector = parent + ">" + name;
    if (overrides[selector] && overrides[selector] !== version) throw new Error(`Conflicting lock entries for ${selector}`);
    overrides[selector] = version;
    if (visited.has(key)) return;
    visited.add(key);
    for (const [child, childRef] of Object.entries({ ...snapshot.dependencies, ...snapshot.optionalDependencies })) {
      pin(name + "@" + version, child, childRef);
    }
  }
  for (const root of roots) {
    for (const [name, { version }] of Object.entries(lock.importers["packages/" + root].dependencies)) {
      if (!version.startsWith("link:")) pin("@apitern/" + root, name, version);
    }
  }
  return overrides;
}

it("keeps parent-specific transitive and optional versions, including peer-qualified snapshots", () => {
  const lock: Lockfile = {
    importers: { "packages/cli": { dependencies: { a: { specifier: "^1.0.0", version: "1.0.0(b@2.0.0)" } } } },
    snapshots: {
      "a@1.0.0(b@2.0.0)": { dependencies: { b: "2.0.0", shared: "1.0.0" } },
      "b@2.0.0": { optionalDependencies: { shared: "2.0.0" } },
      "shared@1.0.0": {}, "shared@2.0.0": {},
    },
    packages: {},
  };
  expect(pinRuntime(lock, ["cli"])).toEqual({
    "@apitern/cli>a": "1.0.0", "a@1.0.0>b": "2.0.0",
    "a@1.0.0>shared": "1.0.0", "b@2.0.0>shared": "2.0.0",
  });
  delete lock.snapshots["shared@2.0.0"];
  expect(() => pinRuntime(lock, ["cli"])).toThrow("b@2.0.0 > shared@2.0.0");
});

// pnpm writes its failure code to stdout. execFileSync's default message loses it.
// Report the failing phase and public registry tarball, never arbitrary child output.
function installFailure(cause: unknown) {
  const failure = cause as { stdout?: string; stderr?: string; status?: number; code?: string };
  const output = `${failure.stdout ?? ""}\n${failure.stderr ?? ""}`;
  const code = output.match(/\bERR_PNPM_[A-Z0-9_]+\b/)?.[0] ?? failure.code ?? "install failed";
  const archive = output.match(/https:\/\/registry\.npmjs\.org\/(?:@[\w.-]+\/)?[\w.-]+\/-\/([\w.-]+\.tgz)\b/)?.[1];
  return new Error(`pnpm install --offline (exit ${failure.status ?? "unknown"}): ${code}${archive ? " " + archive : ""}`);
}

it("identifies an offline tarball error without logging registry credentials or raw diagnostics", () => {
  const error = installFailure({
    status: 1,
    stdout: "[ERR_PNPM_NO_OFFLINE_TARBALL] https://registry.npmjs.org/@example/order/-/order-1.0.0.tgz?private=secret",
    stderr: "https://member:private@registry.invalid",
  });
  expect(error.message).toBe("pnpm install --offline (exit 1): ERR_PNPM_NO_OFFLINE_TARBALL order-1.0.0.tgz");
});

it("Q01-6 installs the five real tarballs offline and starts the CLI outside the checkout", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "apicc-cli-install-"));
  const run = (file: string, args: string[]) => execFileSync(file, args, { cwd, windowsHide: true, encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024, timeout: 90000 });
  const pnpm = (args: string[]) => {
    const path = process.env.npm_execpath;
    if (path && /pnpm\.[cm]?js$/i.test(path)) return run(process.execPath, [path, ...args]);
    if (process.platform === "win32") return run("cmd.exe", ["/d","/c","pnpm",...args]);
    return run("pnpm", args);
  };
  try {
    const lock: Lockfile = parse(readFileSync(new URL("../../../pnpm-lock.yaml", import.meta.url), "utf8"));
    const roots = ["plugin-sdk", "core", "execution", "cli"];
    const dependencies: Record<string,string> = {};
    for (const name of roots) {
      const source = fileURLToPath(new URL("../../" + name + "/", import.meta.url));
      const info = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
      const file = "apitern-" + name + "-" + info.version + ".tgz";
      const candidate=name==="execution"?process.env.APICC_EXECUTION_CANDIDATE:undefined;
      if(candidate){
        expect(isAbsolute(candidate)).toBe(true);
        cpSync(candidate,join(cwd,file));
        const digest=createHash("sha256").update(readFileSync(join(cwd,file))).digest("hex");
        expect(process.env.APICC_EXECUTION_CANDIDATE_SHA256?.toLowerCase()).toBe(digest);
      }
      const output=candidate?"prebuilt execution candidate":pnpm(["-C", source, "pack", "--pack-destination", cwd]);
      expect(existsSync(join(cwd, file)), output).toBe(true);
      const entries = run("tar", ["-tf", file]).split(/\r?\n/);
      expect(entries).toContain("package/dist/" + (name === "cli" ? "main.js" : name === "execution" ? "client/index.js" : "index.js"));
      if (name === "cli") expect(entries).toContain("package/dist/automation/stressRun.js");
      expect(entries.some(path => /^package\/(?:src|tests|node_modules)\//.test(path))).toBe(false);
      const packed = JSON.parse(run("tar", ["-xOf", file, "package/package.json"]));
      expect(packed).toMatchObject({name:info.name,version:info.version});
      if(name==="execution"){
        const resources=["index.js","process.js","tools.js","owned-process.cs"];
        if(process.platform==="win32" || candidate)resources.push("owned-process.exe","owned-process.resource.json");
        for(const resource of resources)expect(entries).toContain("package/dist/source-host/"+resource);
      }
      // The test's install overrides must not mask a broken published manifest.
      for (const [dep, { specifier, version }] of Object.entries(lock.importers["packages/" + name].dependencies)) {
        const expected = version.startsWith("link:")
          ? JSON.parse(readFileSync(join(source, version.slice(5), "package.json"), "utf8")).version
          : specifier;
        expect(packed.dependencies[dep], info.name + " > " + dep).toBe(expected);
      }
      dependencies[info.name] = "file:./" + file;
    }
    const sdkArchive = run(process.execPath, [fileURLToPath(new URL("../scripts/pack-platform.mjs", import.meta.url)), cwd]).trim();
    dependencies["@apitern/platform-sdk"] = "file:./" + sdkArchive.slice(cwd.length + 1);
    dependencies["@modelcontextprotocol/sdk"] = JSON.parse(readFileSync(
      fileURLToPath(new URL("../node_modules/@modelcontextprotocol/sdk/package.json", import.meta.url)), "utf8")).version;
    writeFileSync(join(cwd, "package.json"), JSON.stringify({ type: "module", private: true, dependencies }));
    const overrides = { ...dependencies, ...pinRuntime(lock, roots) };
    writeFileSync(join(cwd, "pnpm-workspace.yaml"), "overrides: " + JSON.stringify(overrides) + "\n");
    try {
      pnpm(["install", "--offline", "--ignore-scripts", "--no-frozen-lockfile"]);
    } catch (error) {
      throw installFailure(error);
    }
    const installed: Lockfile = parse(readFileSync(join(cwd, "pnpm-lock.yaml"), "utf8"));
    for (const [key, entry] of Object.entries(installed.packages)) {
      if (key.startsWith("@apitern/")) continue;
      expect(lock.packages[key]?.resolution.integrity, key).toBeTruthy();
      expect(entry.resolution.integrity, key).toBe(lock.packages[key].resolution.integrity);
    }
    const bin = join(cwd, "node_modules", "@apitern", "cli", "dist", "bin.js");
    const stdout = execFileSync(process.execPath, [bin, "--no-plugins", "--help"], { cwd, encoding: "utf8", windowsHide: true,
      env: { ...process.env, HOME: cwd, USERPROFILE: cwd, NODE_PATH: "" }, timeout: 30000 });
    expect(stdout).toContain("run-stress-plan");
    expect(stdout).toContain("mcp");
    const standalone = (...args:string[]) => execFileSync(process.execPath, [bin, ...args],
      { cwd, windowsHide:true, encoding:"utf8", timeout:30_000,
        env:{...process.env,HOME:cwd,USERPROFILE:cwd,APPDATA:cwd,LOCALAPPDATA:cwd,NODE_PATH:""} });
    const manifest = JSON.parse(readFileSync(join(cwd,"node_modules/@apitern/cli/package.json"),"utf8"));
    expect(standalone("--version").trim()).toBe(manifest.version);
    const diagnostic = JSON.parse(standalone("--output","json","doctor"));
    expect(diagnostic.data).toMatchObject({node:process.versions.node,v8:process.versions.v8});
    for (const name of ["apitern", "apicc"]) {
      const invoke = (...args: string[]) => {
        const command = join("node_modules", ".bin", name);
        const windows = process.platform === "win32";
        const result = spawnSync(windows ? "cmd.exe" : join(cwd, command),
          [...(windows ? ["/d", "/c", command + ".cmd"] : []), "--no-plugins", ...args],
          { cwd, windowsHide:true, encoding:"utf8", timeout:30_000,
            env:{...process.env,HOME:cwd,USERPROFILE:cwd,APPDATA:cwd,LOCALAPPDATA:cwd,NODE_PATH:""} });
        expect(result.error).toBeUndefined();
        return result;
      };
      const version = invoke("--version");
      expect(version.status).toBe(0);
      expect(version.stdout.trim()).toBe(manifest.version);
      const help = invoke("--help");
      expect(help.status).toBe(0);
      expect(help.stdout).toMatch(/Usage: apitern .*\s+ApiTern /);
      const doctor = invoke("--output", "json", "doctor");
      expect(doctor.status).toBe(0);
      expect(JSON.parse(doctor.stdout)).toEqual(diagnostic);
      const error = invoke("--output", "json", "invalid-command");
      expect(error.status).toBe(2);
      expect(JSON.parse(error.stdout)).toMatchObject({ exitCode: 2, error: { message: expect.stringContaining("apitern --help") } });
      expect(error.stderr).toContain("apitern --help");
    }
    const sync=join(cwd,"installed-source-sync.mjs");
    cpSync(fileURLToPath(new URL("./fixtures/installed-source-sync.mjs",import.meta.url)),sync);
    for(const file of ["synthetic-target-ca.pem","synthetic-target-server.pem","synthetic-target-server.key"])
      cpSync(fileURLToPath(new URL("../../core/tests/http/fixtures/network/"+file,import.meta.url)),join(cwd,file));
    const portable=!!process.env.APICC_EXECUTION_CANDIDATE;
    const gitPath=process.env.APICC_TEST_GIT??(process.platform==="win32"
      ? ["C:/Program Files/Git/cmd/git.exe","D:/env/Git/cmd/git.exe"].find(path=>existsSync(path)) : "/usr/bin/git");
    const receipt=execFileSync(process.execPath,[sync,...(portable?["--portable"]:[])],{
      cwd,windowsHide:true,encoding:"utf8",timeout:60000,env:{...process.env,APICC_TEST_GIT:gitPath,
        NODE_PATH:"",HOME:cwd,USERPROFILE:cwd,APPDATA:cwd,LOCALAPPDATA:cwd}
    });
    expect(JSON.parse(receipt)).toMatchObject({platform:process.platform,windowsResource:portable||process.platform==="win32",status:"read",released:1});
    const demo=join(cwd,"author-demo");
    mkdirSync(demo);
    for (const name of ["package.json","apitern-plugin.json","tsconfig.json","src"])
      cpSync(fileURLToPath(new URL("../../../examples/plugin-sdk-v1/"+name,import.meta.url)),join(demo,name),{recursive:true});
    const modules=fileURLToPath(new URL("../node_modules",import.meta.url));
    run(process.execPath,[join(modules,"typescript/bin/tsc"),"-p",demo,"--typeRoots",join(modules,"@types")]);
    run(process.execPath,["--input-type=module","--eval",`
      import {readFileSync} from 'node:fs';
      import assert from 'node:assert/strict';
      import {plugin} from './author-demo/dist/index.js';
      import {checkPluginContract} from '@apitern/plugin-sdk/testing';
      const staticManifest=JSON.parse(readFileSync('author-demo/apitern-plugin.json','utf8'));
      const checked=checkPluginContract(plugin,{staticManifest,config:{},hostVersion:${JSON.stringify(manifest.version)}});
      assert.deepEqual(checked.problems,[]);
      assert.equal(checked.contributions.some(item=>item.kind==='reporter'),true);
    `]);
    mkdirSync(join(cwd,".apicc"),{recursive:true});
    const registry=join(cwd,".apicc","plugins.json");
    const inspect=(plugins:unknown[])=>{
      writeFileSync(registry,JSON.stringify({plugins}));
      return JSON.parse(standalone("plugins","list","--json"));
    };
    expect(inspect([{source:demo}])).toMatchObject({hostVersion:manifest.version,
      loaded:[{source:demo,pluginId:"local.apitern-plugin-demo",apiVersion:1}],problems:[]});
    expect(inspect([{source:demo,enabled:false}])).toMatchObject({loaded:[],disabled:[{source:demo}]});
    expect(inspect([])).toMatchObject({loaded:[],disabled:[],problems:[]});
    const example = join(cwd, "stdio-project.mjs");
    writeFileSync(example, readFileSync(new URL("../examples/stdio-project.mjs", import.meta.url)));
    // Exercise the copied, installed example as a process with deterministic protocol receipts.
    const receiptServer=join(cwd,"receipt-server.mjs");
    writeFileSync(receiptServer,`
      import {createInterface} from "node:readline";
      import {appendFileSync} from "node:fs";
      if (process.env.APITERN_AUTOMATION_GATEWAY || process.env.APICC_AUTOMATION_GATEWAY) process.exit(41);
      for await (const line of createInterface({input:process.stdin})) {
        const {id,method,params}=JSON.parse(line);
        if(id===undefined)continue;
        let result;
        if(method==="initialize")result={protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:"fixture",version:"1"}};
        else {
          const name=params.name,mode=params.arguments.runId;
          appendFileSync("operations.log",name+"\\n");
          let data;
          if(name==="list-assets")data={items:[{projectRef:"project:"+"a".repeat(43)}]};
          else if(name==="get-run")data=mode==="timeout"?{code:"timeout",message:"Timed out"}:{
            runId:mode,state:mode==="unknown"?"unknown":"ended",reportState:mode==="expired"?"expired":"archived",
            ...(mode==="cancelled"?{verdict:"cancelled"}:{})};
          else if(name==="get-report")data={state:mode==="missing"?"not-collected":"collected",
            items:[mode==="missing"?{reasonCode:"cancelled"}:mode==="failed"?{total:1,passed:0,failed:1}:
              mode==="incomplete"?{failed:0}:{total:1,passed:1,failed:0}]};
          else throw Error("unexpected submission");
          result={content:[],structuredContent:{schemaVersion:1,data},isError:mode==="timeout"};
        }
        console.log(JSON.stringify({jsonrpc:"2.0",id,result}));
      }
    `);
    for (const [mode,exit] of Object.entries({passed:0,failed:1,cancelled:1,expired:2,missing:2,incomplete:2,unknown:2,timeout:2})) {
      const result=spawnSync(process.execPath,[example,"--cli",receiptServer,"--workspace",cwd,
        "--project","project:"+"a".repeat(43),"--run",mode],{cwd,encoding:"utf8",timeout:15000,windowsHide:true,
          env:{...process.env,APITERN_AUTOMATION_GATEWAY:"synthetic",APICC_AUTOMATION_GATEWAY:"synthetic"}});
      expect(result.status,result.stderr).toBe(exit);
      expect(result.stdout+result.stderr).toContain(mode);
    }
    const operations=readFileSync(join(cwd,"operations.log"),"utf8").trim().split(/\r?\n/);
    expect(operations.filter(item=>item==="get-run")).toHaveLength(8);
    expect(operations).not.toContain("start-run");
    const fixture = await localCaseExecutionFixture();
    try {
      const invoke = (...args: string[]) => execFileSync(process.execPath,
        [example, "--cli", bin, "--workspace", fixture.workspaceRoot, ...args],
        { cwd, encoding: "utf8", windowsHide: true, timeout: 30_000,
          env: { ...process.env, HOME: cwd, USERPROFILE: cwd, NODE_PATH: "" } });
      const projects = invoke();
      expect(projects).toContain("local-case-project");
      expect(projects).not.toContain("target:");
      const ref = projects.match(/project:[\w-]+/)?.[0];
      expect(ref).toBeTruthy();
      const target = invoke("--project", ref!).match(/target:[\w-]+/)?.[0];
      expect(target).toBeTruthy();
      const preview = invoke("--project", ref!, "--target", target!);
      expect(preview).toContain(fixture.baseUrl);
      expect(preview).toContain("/saved-case");
      expect(fixture.requests).toEqual([]);
    } finally { await fixture.close(); }
  } finally { rmSync(cwd, { recursive: true, force: true, maxRetries: 3 }); }
}, 150000);

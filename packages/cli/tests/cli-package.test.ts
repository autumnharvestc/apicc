import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { localCaseExecutionFixture } from "./mcp-execution.fixture.js";
import { expect, it } from "vitest";

it("Q01-6 installs the four real tarballs offline and starts the CLI outside the checkout", async () => {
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
    const dependencies: Record<string,string> = {};
    for (const name of ["plugin-sdk","core","execution","cli"]) {
      const source = fileURLToPath(new URL("../../" + name + "/", import.meta.url));
      const info = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
      const output = pnpm(["-C", source, "pack", "--pack-destination", cwd]);
      const file = "apicc-" + name + "-" + info.version + ".tgz";
      expect(existsSync(join(cwd, file)), output).toBe(true);
      const entries = run("tar", ["-tf", file]).split(/\r?\n/);
      expect(entries).toContain("package/dist/" + (name === "cli" ? "main.js" : name === "execution" ? "client/index.js" : "index.js"));
      if (name === "cli") expect(entries).toContain("package/dist/automation/stressRun.js");
      expect(entries.some(path => /^package\/(?:src|tests|node_modules)\//.test(path))).toBe(false);
      dependencies[info.name] = "file:./" + file;
    }
    const sdkArchive = run(process.execPath, [fileURLToPath(new URL("../scripts/pack-platform.mjs", import.meta.url)), cwd]).trim();
    dependencies["@apicc/platform-sdk"] = "file:./" + sdkArchive.slice(cwd.length + 1);
    dependencies["@modelcontextprotocol/sdk"] = JSON.parse(readFileSync(
      fileURLToPath(new URL("../node_modules/@modelcontextprotocol/sdk/package.json", import.meta.url)), "utf8")).version;
    writeFileSync(join(cwd, "package.json"), JSON.stringify({ type: "module", private: true, dependencies }));
    writeFileSync(join(cwd, "pnpm-workspace.yaml"), "overrides: " + JSON.stringify(dependencies) + "\n");
    pnpm(["install", "--offline", "--ignore-scripts", "--no-frozen-lockfile"]);
    const bin = join(cwd, "node_modules", "@apicc", "cli", "dist", "bin.js");
    const stdout = execFileSync(process.execPath, [bin, "--no-plugins", "--help"], { cwd, encoding: "utf8", windowsHide: true,
      env: { ...process.env, HOME: cwd, USERPROFILE: cwd, NODE_PATH: "" }, timeout: 30000 });
    expect(stdout).toContain("run-stress-plan");
    expect(stdout).toContain("mcp");
    const standalone = (...args:string[]) => execFileSync(process.execPath, [bin, ...args],
      { cwd, windowsHide:true, encoding:"utf8", timeout:30_000,
        env:{...process.env,HOME:cwd,USERPROFILE:cwd,APPDATA:cwd,LOCALAPPDATA:cwd,NODE_PATH:""} });
    const manifest = JSON.parse(readFileSync(join(cwd,"node_modules/@apicc/cli/package.json"),"utf8"));
    expect(standalone("--version").trim()).toBe(manifest.version);
    const diagnostic = JSON.parse(standalone("--output","json","doctor"));
    expect(diagnostic.data).toMatchObject({node:process.versions.node,v8:process.versions.v8});
    const example = join(cwd, "stdio-project.mjs");
    writeFileSync(example, readFileSync(new URL("../examples/stdio-project.mjs", import.meta.url)));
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

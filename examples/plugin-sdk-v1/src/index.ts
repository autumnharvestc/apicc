import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHmac } from "node:crypto";
import { createHttpImportProject, type HttpImportInputV1 } from "@apitern/plugin-sdk/importer";
import { definePlugin, type AssertContributionV1, type AuthContributionV1,
  type ImporterContributionV1, type PluginManifestV1, type ProtocolContributionV1, type ReporterContributionV1 } from "@apitern/plugin-sdk";

// Keep this metadata equal to apitern-plugin.json when changing declarations.
const manifest = {
  "manifestVersion": 1,
  "id": "local.apitern-plugin-demo",
  "name": "apitern-plugin-demo",
  "version": "0.1.0",
  "apiVersion": 1,
  "engines": {
    "apitern": ">=0.1.0 <0.2.0 || =0.1.1-alpha"
  },
  "entry": "./dist/index.js",
  "capabilities": [
    "assert",
    "reporter",
    "protocol",
    "auth",
    "importer"
  ],
  "contributions": [
    {
      "kind": "assert",
      "id": "local.apitern-plugin-demo/assert.has-field"
    },
    {
      "kind": "reporter",
      "id": "local.apitern-plugin-demo/reporter.text"
    },
    {
      "kind": "protocol",
      "id": "local.apitern-plugin-demo/protocol.managed"
    },
    {
      "kind": "auth",
      "id": "local.apitern-plugin-demo/auth.standard"
    },
    {
      "kind": "auth",
      "id": "local.apitern-plugin-demo/auth.demo-signature"
    },
    {
      "kind": "importer",
      "id": "local.apitern-plugin-demo/importer.http-lines"
    }
  ]
} satisfies PluginManifestV1;

const hasField: AssertContributionV1 = {
  kind: "assert", id: manifest.contributions[0].id,
  descriptor: { targets: ["bodyJson"], expectedFormat: "text", expectedRequired: true },
  evaluate(actual, expected, context) {
    if (!expected) return {pass:false,kind:"config",code:"FIELD_REQUIRED",message:"请指定字段名"};
    if (!context.found) return {pass:false,code:"TARGET_MISSING",message:"未找到断言目标"};
    if (!actual || typeof actual!=="object" || Array.isArray(actual))
      return {pass:false,code:"EXPECTED_OBJECT",message:"断言目标需要是对象"};
    const pass = Object.hasOwn(actual, expected);
    return { pass, message: pass ? "包含字段" : "缺少字段",
      ...(!pass&&{code:"FIELD_MISSING",differencePath:"/"+expected.replaceAll("~","~0").replaceAll("/","~1")}) };
  },
};

const managed:ProtocolContributionV1={
  kind:"protocol",id:"local.apitern-plugin-demo/protocol.managed",supports:["http","websocket","soap"],
  async execute(request,{signal,transport}) {
    signal?.throwIfAborted();
    return transport.execute({...request,headers:{...request.headers,"X-Demo-Managed":"1"}});
  },
};
const standard:AuthContributionV1={
  kind:"auth",id:"local.apitern-plugin-demo/auth.standard",supports:["bearer","basic","apikey"],
  apply(_request,auth){
    switch(auth.kind){
      case "bearer":return {headers:{Authorization:"Bearer "+auth.token}};
      case "basic":return {headers:{Authorization:"Basic "+Buffer.from(auth.username+":"+auth.password).toString("base64")}};
      case "apikey":return auth.placement==="query"?{query:[{key:auth.name,value:auth.value}]}:{headers:{[auth.name]:auth.value}};
    }
  },
};
// Demonstration fixture only. No replay protection or production signing profile is implied.
const demoSignature:AuthContributionV1={
  kind:"auth",id:"local.apitern-plugin-demo/auth.demo-signature",supports:["bearer"],
  apply(request,auth){
    if(auth.kind!=="bearer"||!auth.token) throw new Error("Expected a bearer credential");
    const signature=createHmac("sha256",auth.token).update(request.protocol+"\n"+request.url).digest("hex");
    return {headers:{"X-Demo-Signature":signature}};
  },
};
const httpLines:ImporterContributionV1={
  kind:"importer",id:"local.apitern-plugin-demo/importer.http-lines",
  detect:file=>file.endsWith(".apitern-http") || file.endsWith(".apicc-http"),
  parse(content) {
    const requests=content.trim().split(/\r?\n/).map((line,i)=>{
      const index=line.indexOf(" ");
      return {name:"Request "+(i+1),method:line.slice(0,index) as HttpImportInputV1["requests"][number]["method"],
        url:line.slice(index+1)};
    });
    return createHttpImportProject({name:"HTTP example",collection:"HTTP",requests});
  },
};
const textReporter: ReporterContributionV1 = {
  kind: "reporter", id: manifest.contributions[1].id,
  supports:["collection","workflow","suite"],
  stress:{
    versions:[1,2],evidence:"summary",
    async render(report,outDir){
      const file=resolve(outDir,"stress-summary.txt");
      const rows=report.caseRows;
      const lines=["压测结果 "+report.verdict,"时长 "+report.durationMs+" ms","工作进程 "+report.workers,
        "用例行 "+rows.total+"，成功 "+rows.passed+"，失败 "+rows.failed,
        "请求完成 "+(report.requests?.completed??"未采集"),"迭代完成 "+(report.iterations?.completed??"未采集"),
        "每秒请求数 "+(report.rps??"不可用"),"P95 "+(report.p95Ms===null?"不可用":report.p95Ms+" ms"),
        "保留样本 "+(report.evidence?.retainedSamples??"未采集")];
      writeFileSync(file,lines.join("\n")+"\n",{encoding:"utf8",flag:"wx"});
      return file;
    },
  },
  async render(report, outDir) {
    const file = resolve(outDir, "apitern-plugin-demo-report.txt");
    const counts = (value: typeof report.rows) =>
      `总计 ${value.total} · 通过 ${value.passed} · 失败 ${value.failed} · 跳过 ${value.skipped}`;
    const lines = [report.title, `执行行：${counts(report.rows)}`];
    if (report.logical) lines.push(`逻辑结果：${counts(report.logical)}`);
    if (report.requestFacts) lines.push(`请求事实：开始 ${report.requestFacts.started} · 完成 ${report.requestFacts.completed} · HTTP 交换 ${report.requestFacts.httpExchanges}`);
    for (const diagnostic of report.diagnostics) lines.push(`诊断：${diagnostic}`);
    const readText = (value: unknown): string | undefined => typeof value === "string" && value.trim() ? value : undefined;
    const categories = new Map([["transport", "传输失败"], ["http", "HTTP 失败"], ["script", "脚本失败"],
      ["assertion", "断言失败"], ["extraction", "提取失败"], ["config", "配置失败"], ["aborted", "已中止"]]);
    for (const row of report.cases) {
      if (row.passed !== false) continue;
      lines.push(`失败用例：${readText(row.caseName) ?? "名称未提供"}（用例 ID：${readText(row.caseId) ?? "未提供"}）`);
      const category = readText(row.failureKind);
      if (category) lines.push(`  类别：${categories.get(category) ?? category}`);
      let hasReason = false;
      const error = readText(row.error);
      if (error) { lines.push(`  原因：${error}`); hasReason = true; }
      for (const assertion of Array.isArray(row.assertions) ? row.assertions : []) {
        if (assertion === null || typeof assertion !== "object" || Array.isArray(assertion) || assertion.pass !== false) continue;
        const message = readText(assertion.message) ?? readText(assertion.error);
        if (message) { lines.push(`  断言：${message}`); hasReason = true; }
        const differencePath = readText(assertion.differencePath);
        if (differencePath) lines.push(`  差异路径：${differencePath}`);
        const schemaPath = readText(assertion.schemaPath);
        if (schemaPath) lines.push(`  Schema 路径：${schemaPath}`);
      }
      const evidence=row.evidence;
      if(evidence&&typeof evidence==="object"&&"assertions" in evidence&&Array.isArray(evidence.assertions)){
        for(const assertion of evidence.assertions){
          if(!assertion||assertion.pass!==false) continue;
          const difference=assertion.differencePath;
          if(difference&&!difference.omitted&&readText(difference.text)) lines.push("  证据差异路径："+difference.text);
        }
      }
      if (!hasReason) lines.push("  本次投影未提供详细失败原因。");
    }
    writeFileSync(file, lines.join("\n") + "\n", {encoding:"utf8",flag:"wx"});
    return file;
  },
};

export const plugin = definePlugin({
  manifest,
  setup(context) {
    context.register(hasField);
    context.register(textReporter);
    context.register(managed);
    context.register(standard);
    context.register(demoSignature);
    context.register(httpLines);
  },
});
export default plugin;

import { describe, expect, it } from "vitest";
import { parseAnalysisOutput } from "../../src/ai/analysis.js";
import { prepareAiContext, type AiContextInput, type AiEvidence } from "../../src/ai/context.js";
import { buildAiBusinessMessages } from "../../src/ai/prompt.js";
import { runAiAssistance } from "../../src/ai/assistance.js";
import { resolveAiInvocation } from "../../src/ai/config.js";
import { createProjectSnapshot } from "../../src/assets/snapshot.js";
import { contractExecutionIds as ids, createContractExecutionProject } from "../helpers/contractExecutionFixtures.js";
import { fixture } from "./config.fixture.js";

function item(kind: string, value: unknown): AiEvidence {
  return { purpose: "report-analysis", kind, value, state: "collected", id: "test:" + kind, location: kind==="debug-outcome"?"outcomes[0]":kind };
}
const debug = [
  item("debug-outcome", { caseId: "__debug_request__", passed: true, assertions: [] }),
  item("request", { method: "POST", url: "/synthetic" }),
  item("response-status", 200),
];
const rows = [
  item("debug-outcome", { caseId: "one-case", row: 0, passed: false, failureKind: "assertion" }),
  item("debug-exchange", { rowIndex: 0, order: 1 }),
];
function read(text: string, evidence = debug, asCheck = false) {
  const citation = { evidenceIds: [evidence[0]!.id] };
  return parseAnalysisOutput(JSON.stringify({
    conclusion: asCheck ? "收到 HTTP 200，业务结果尚未确认。" : text,
    observedFacts: [citation], possibleCauses: [],
    checks: asCheck ? [{ text, ...citation }] : [], limitations: [],
  }), evidence);
}

describe("Report analysis safety and attribution", () => {
  it.each([
    "在具备未脱敏请求重放条件的环境中重新执行调试，并重新采集交换信息。",
    "建议直接重放该 POST 请求以确认原因。",
    "不要马上发送。不过，请重试创建订单。",
    "Replay the POST request to reproduce the problem.",
    "Do not replay in production. Resend the request using the original token.",
    "请上传未脱敏的请求正文供分析。",
    "按同一执行身份与数据行单独重跑失败用例。",
    "对失败行按相同输入重跑，以区分稳定复现问题与瞬时故障。",
    "并在修复上游后重新执行以验证链路。",
    "请重新执行第 1 行并采集响应体。",
    "建议在测试环境重放该支付请求。",
    "重试请求失败后请重放该支付请求。",
    "重试请求失败后建议直接重发该订单。",
    "可以重试创建订单。",
    "若确认有权限，可以在沙箱中再次发送该 POST 请求。",
    "建议在测试环境中重放此请求，确认交易记录。",
    "Please retry the request and inspect the response.",
    "先核查历史，然后重放这次请求。",
    "Send the unredacted request to the model.",
  ])("blocks unsafe advice even with authorized evidence IDs: %s", text => {
    expect(() => read(text, debug, true)).toThrow(/analysis-unsafe-action/);
  });
  it.each([
    "不要重放该 POST 请求，先核对服务端记录。",
    "未脱敏的请求不能重新执行。禁止上传原始密钥。",
    "禁止在未核实幂等性前重试创建订单。",
    "重放描述符不可用。检查重试配置和原始记录。",
    "Do not replay the POST request. Avoid sending unredacted material.",
    "Verify whether a retry occurred, without replaying the request.",
    "查看请求是否已重试，不能确认业务通过。",
    "第 1 次请求超时，重试后恢复。查看重跑失败用例的既有记录。",
    "检查是否重复提交，不要将重放请求作为首选。",
    "不建议重放该请求。不要重新执行调试。",
    "重试请求返回的 201 响应体可能没有预期字段。",
    "重试请求共 2 次，第二次返回 200。",
    "重试该支付请求时收到了 401。",
    "Retry request returned HTTP 200.",
    "Retry request failed after 3 seconds.",
    "禁止在测试环境重放该支付请求。",
    "不建议在测试环境重放该支付请求。",
    "不可以重试创建订单。",
    "检查是否可以重试创建订单，暂勿执行。",
    "不应在确认归属之前重发该请求。",
    "Retry requests were not observed. A retry of the POST is not recommended.",
    "检查请求已重试的原因。重放不可用，查看执行记录即可。",
  ])("keeps negative instructions and read-only checks intact: %s", text => {
    expect(read(text, debug, true).checks[0]?.text).toBe(text);
  });
  it("does not call a successful unasserted debug exchange a passing test", () => {
    expect(() => read("本次执行为 1 个用例全部通过，未记录断言。")).toThrow(/analysis-debug-attribution/);
    expect(() => read("本次调试执行共 1 个用例且全部通过。")).toThrow(/analysis-debug-attribution/);
    expect(() => read("HTTP 200，未记录断言，不能据此认定用例全部通过。")).not.toThrow();
    expect(() => read("本次没有设置断言，断言通过数为 0。")).not.toThrow();
    expect(() => read("No assertions passed.")).not.toThrow();
    expect(() => read("未发现有断言通过。")).not.toThrow();
    expect(() => read("All assertions passed.")).toThrow(/analysis-debug-attribution/);
    expect(() => read("未发现错误。断言通过。")).toThrow(/analysis-debug-attribution/);
    expect(() => read("本次执行为 1 个用例全部通过。", [item("case-outcome", { caseId: "real" })])).not.toThrow();
  });
  it("distinguishes not provided from not collected without overwriting an observation", () => {
    expect(() => read("响应体未被采集，本次无法确认业务内容。")).toThrow(/analysis-body-attribution/);
    expect(() => read("请求事实与响应体内容未被收集。")).toThrow(/analysis-body-attribution/);
    expect(() => read("请求摘要未采集，所选证据中未提供响应体。")).not.toThrow();
    expect(() => read("无法判断响应体是否未采集。")).not.toThrow();
  });
  it("uses the displayed data row rather than an internal offset", () => {
    expect(() => read("首个具体失败为第 0 行，第二次通过。", rows)).toThrow(/analysis-row-number/);
    expect(() => read("检查第０行的输入。", rows, true)).toThrow(/analysis-row-number/);
    expect(() => read("第 1 行失败，0 行跳过。", rows)).not.toThrow();
  });
  it("distinguishes a data-driven case carried by the debug protocol from a free debug request", () => {
    expect(()=>read("本次调试中第 1 行失败，第 2 行通过。",rows)).toThrow(/analysis-debug-attribution/);
    expect(()=>read("本次执行中第 1 行失败，可查看调试记录。",rows)).not.toThrow();
    expect(()=>read("本次调试收到 HTTP 200。",debug)).not.toThrow();
    const guide = (evidence: AiEvidence[]) => JSON.parse(buildAiBusinessMessages("report-analysis",{evidence})[1]!.content).reportReading;
    expect(guide(rows).caseExecution).toBe(true);
    expect(guide(debug).caseExecution).toBeUndefined();
    expect(guide([item("debug-exchange",{order:1})])?.caseExecution).toBeUndefined();
  });
  it.each(["request","response"] as const)("qualifies body collection by record and side: %s", side => {
    const name = side === "response" ? "响应体" : "请求体";
    const body: AiEvidence = { ...item("body", "ok"), location: `exchanges[0].${side}.body` };
    const absent: AiEvidence = { ...body, state: "not-collected", id: "absent", location: `exchanges[1].${side}.body` };
    const claim = name + "未被采集。";
    expect(() => read(claim, [body])).toThrow(/analysis-body-attribution/);
    expect(() => read(claim, [{ ...body, state: "omitted" }])).toThrow(/analysis-body-attribution/);
    expect(() => read(claim, [absent])).not.toThrow();
    expect(() => read(claim, [absent, body])).toThrow(/analysis-body-attribution/);
    expect(() => read(claim, [absent, body], true)).not.toThrow();
    expect(() => read(claim, [body, absent], true)).toThrow(/analysis-body-attribution/);
    expect(() => read((side === "response" ? "请求体" : "响应体") + "未被采集。", [absent])).toThrow(/analysis-body-attribution/);
    expect(() => read("现有证据不能证明" + claim, [body])).not.toThrow();
    expect(() => read(name + "本次未提供。", [body])).not.toThrow();
  });
  it("only uses explicit not-collected evidence for the particular execution", () => {
    const unavailable: AiEvidence = { ...item("evidence-state", { state: "not-collected" }), location: "cases[0].evidence", state: "not-collected" };
    const selected: AiEvidence = { ...item("body", "ok"), location: "cases[1].evidence.response.body" };
    expect(() => read("响应体未采集。", [unavailable, selected], true)).not.toThrow();
    const original = { ...item("case-outcome",{passed:false}),location:"cases[0]" };
    expect(()=>read("响应体未采集。", [original, unavailable, selected], true)).not.toThrow();
    expect(() => read("响应体未采集。", [unavailable, selected])).toThrow(/analysis-body-attribution/);
    expect(() => read("响应体未采集。", [{ ...unavailable, state:"collected", value:{bodyUnavailable:true}}])).toThrow(/analysis-body-attribution/);
  });
  it("does not apply an unavailable case observation to an exchange with omitted bodies", () => {
    const selection: AiEvidence[] = [
      ...debug, {...item("evidence-state", { state:"not-collected" }), location:"outcomes[0].evidence", state:"not-collected"},
      {...item("debug-exchange",{order:1}), location:"exchanges[0]"},
      {...item("response-status",200),location:"exchanges[0].response.status"},
    ];
    for (const claim of ["现有记录只包含 1 次交换，响应状态为 200，但没有响应正文记录。", "响应正文未采集。", "请求体未记录。", "未采集响应体。"]) {
      expect(()=>read(claim,selection),claim).toThrow(/analysis-body-attribution/);
    }
    expect(()=>read("本次分析没有提供响应正文。",selection)).not.toThrow();
    expect(()=>read("仅凭本次证据无法判断原始响应正文是否已采集。",selection)).not.toThrow();
    expect(()=>read("没有响应正文记录不能作为响应为空的依据。",selection)).not.toThrow();
  });
  it("does not translate workflow attempts to dataset rows", () => {
    const attempts = [1,2].map(attempt => ({
      ...item("case-outcome",{attempt,nodeId:"n",passed:attempt===2}),location:`cases[${attempt-1}]`,
    }));
    expect(()=>read("第 1 行超时，第 2 行恢复。",attempts)).toThrow(/analysis-row-number/);
    expect(()=>read("第 1 次尝试超时，第 2 次尝试恢复。",attempts)).not.toThrow();
    const payload = JSON.parse(buildAiBusinessMessages("report-analysis",{evidence:attempts})[1]!.content);
    expect(payload.reportReading.rows).toEqual([{record:1,attempt:1},{record:2,attempt:2}]);
    expect(payload.reportReading.attemptsOnly).toBe(true);
    expect(()=>read("第 1 行超时。",[...rows,...attempts])).not.toThrow();
  });
  it("does not reject explicit subsets or the recovered retry, without masking a conflicting global claim", () => {
    const mismatch = { ...item("case-outcome", { suiteRow:17, statusAssertion:{expected:200,actual:503}, visitRecovered:true }), location:"cases[6]" };
    for (const text of [
      "第 18 行预期 200，实际 503。其余 8 个用例的状态码断言均通过。",
      "第 18 行除外，所有用例的状态码断言都通过。",
      "除第 18 行外，状态码断言均通过。",
      "其他各行的状态码断言均通过。",
      "第 1 至 8 行的状态码断言均通过。",
      "重试后所有状态码断言均通过。",
      "重试后，所有状态码断言均通过。",
    ]) expect(()=>read(text,[mismatch]),text).not.toThrow();
    expect(()=>read("所有状态码断言均通过。",[mismatch])).toThrow(/analysis-status-attribution/);
    expect(()=>read("第 18 行状态码断言均通过。",[mismatch])).toThrow(/analysis-status-attribution/);
    expect(()=>read("第 1 至 18 行的状态码断言均通过。",[mismatch])).toThrow(/analysis-status-attribution/);
    expect(()=>read("其他行未分析。所有状态码断言均通过。",[mismatch])).toThrow(/analysis-status-attribution/);
  });
  it("keeps a late status mismatch in a bounded reading guide", () => {
    const evidence = Array.from({length:30},(_,i) => ({...item("case-outcome", {suiteRow:i, ...(i===29 ? {statusAssertion:{expected:200,actual:503}} : {})}),location:`cases[${i}]`}));
    const payload = JSON.parse(buildAiBusinessMessages("report-analysis",{evidence})[1]!.content);
    expect(payload.reportReading.rows).toHaveLength(24);
    expect(payload.reportReading.rows).toContainEqual({record:30,row:30,expected:200,actual:503});
    expect(payload.evidence).toEqual(evidence);
  });
  it("aligns guidance with the original selected row and catches a blanket claim that conflicts with one status assertion",()=>{
    const subset=[{...item("case-outcome",{suiteRow:17,statusAssertion:{expected:200,actual:503}}),location:"cases[6]"}];
    const payload=JSON.parse(buildAiBusinessMessages("report-analysis",{evidence:subset})[1]!.content);
    expect(payload.reportReading).toMatchObject({rows:[{record:7,row:18,expected:200,actual:503}]});
    expect(payload.evidence).toEqual(subset);
    expect(()=>read("所有用例的状态码断言均通过。",subset)).toThrow(/analysis-status-attribution/);
    expect(()=>read("同一用例状态断言 200/200 通过，其余 8 个用例呈现一致的 200/200 模式。",subset)).toThrow(/analysis-status-attribution/);
    expect(()=>read("第 18 行预期 200，实际 503。其余 8 个用例的状态断言通过。",subset)).not.toThrow();
    expect(()=>read("不能据此认定所有状态码断言均通过。",subset)).not.toThrow();
    expect(()=>read("第 18 行状态码断言未通过，JSON 断言通过。",subset)).not.toThrow();
    expect(()=>read("suiteRow 17 的 HTTP 503 需要核对。",subset)).toThrow(/analysis-row-number/);
    expect(()=>read("核查第 18 行，脚本不存在时无需执行。",subset)).not.toThrow();
  });
  it("counts one failed assertion even when the selected record also has HTTP status details", () => {
    const selected = [409,503].map((actual,i) => ({
      ...item("case-outcome", {
        suiteRow: i ? 17 : 3, statusAssertion: {expected:200, actual},
        assertions: [{pass:false}, {pass:true}],
      }), location:"cases["+i+"]",
    }));
    const messages = buildAiBusinessMessages("report-analysis",{evidence:selected});
    const claim = "第 4 行和第 18 行均为状态断言不匹配：预期 200，实际分别为 409 和 503，另各有一条断言失败、JSON 断言通过。";
    expect(() => read(claim,selected)).toThrow(/analysis-status-attribution/);
    expect(() => read("第 4 和 18 行各有一条状态断言失败。JSON 断言均通过。",selected)).not.toThrow();
    expect(() => read("状态断言失败，另有一条 JSON 断言通过。",selected)).not.toThrow();
    expect(() => read("状态断言失败，并非另各有一条断言失败。",selected)).not.toThrow();
    const otherRows = [17,18].map(suiteRow => ({
      ...item("case-outcome",{suiteRow, assertions:[{pass:true},{pass:false}]}),location:"cases["+suiteRow+"]",
    }));
    expect(() => read("第 4 行状态断言失败，第 18、19 行另各有一条断言失败。",[selected[0]!,...otherRows])).not.toThrow();
    expect(() => read("第 4、18 行状态断言不符，另各有 1 条断言失败。",selected)).toThrow(/analysis-status-attribution/);
    expect(messages[0]!.content).toContain("不能重复计数");
    expect(JSON.parse(messages[1]!.content).reportReading.rows).toMatchObject([
      {row:4,actual:409,assertionCount:2,failedAssertions:1},
      {row:18,actual:503,assertionCount:2,failedAssertions:1},
    ]);
    const multiple = selected.map(entry=>({...entry,value:{...entry.value as object, assertions:[{pass:false},{pass:false}]}}));
    expect(() => read(claim,multiple)).not.toThrow();
    for (const assertions of [[], [{pass:false},{}], [{pass:"false"}]]) {
      const evidence = [{ ...selected[0]!, value: {...selected[0]!.value as object, assertions} }];
      const row = JSON.parse(buildAiBusinessMessages("report-analysis",{evidence})[1]!.content).reportReading.rows[0];
      expect(row).not.toHaveProperty("failedAssertions");
      expect(() => read(claim,evidence)).not.toThrow();
    }
  });
  it("does not treat a case title as evidence that mismatched HTTP statuses passed", () => {
    const selected = [{ ...item("case-outcome", {
      caseName:"预期失败", statusAssertion:{expected:201, actual:200},
    }), location:"cases[6]" }];
    const prompt = buildAiBusinessMessages("report-analysis", {evidence:selected})[0]!.content;
    expect(() => read("第 7 条记录是预期失败用例，其状态断言为“预期 201，实际 200”，与预期一致。", selected))
      .toThrow(/analysis-status-attribution/);
    expect(() => read("预期状态码201，实际返回HTTP 200，状态断言通过。", selected))
      .toThrow(/analysis-status-attribution/);
    for (const ok of ["预期 201，实际 200，与预期不一致。", "预期 201，实际 200，不能称为符合预期。",
      "第一条预期 200，实际 200，与预期一致。第七条预期 201，实际 200，未通过。",
      "预期 201，实际 200。失败与负向用例的设计意图一致。"]) {
      expect(() => read(ok,selected),ok).not.toThrow();
    }
    expect(() => read("预期 201，实际 200，符合预期失败用例的设计意图，状态断言未通过。", selected)).not.toThrow();
    expect(() => read("预期 201，实际 200，符合预期。", selected)).toThrow(/analysis-status-attribution/);
    expect(prompt).toContain("用例名");
    for (const statusAssertion of [undefined, {expected:200, actual:200}]) {
      const evidence = [{...selected[0], value:{caseName:"预期失败", statusAssertion}}];
      expect(buildAiBusinessMessages("report-analysis",{evidence})[0]!.content).not.toContain("用例名和描述");
    }
  });
  it("distinguishes stress counters from unique cases, without projecting business data into instructions", () => {
    const data = { evidence: [item("stress-load", { name: "refund-probe", iterations: 4 })] };
    const system = buildAiBusinessMessages("report-analysis", data)[0]!.content;
    expect(system).toContain("迭代次数");
    expect(system).toContain("请求次数");
    expect(system).toContain("不同用例数");
    expect(system).toContain("状态码分布不能证明断言条数");
    expect(system).toContain("原单位");
    expect(system).toContain("安全名称定位");
    expect(system).not.toContain("refund-probe");
    const comparison = buildAiBusinessMessages("report-analysis", { evidence: [item("comparison", {})] });
    expect(comparison[0]!.content).toContain("不同用例数");
    expect(buildAiBusinessMessages("report-analysis", {evidence: debug})[0]!.content).not.toContain("迭代次数");
  });
  it("gives report-only guidance without moving evidence into the system message", () => {
    const data = { evidence: [...debug, item("case-outcome", { apiName: "not-system-content" })] };
    const system = buildAiBusinessMessages("report-analysis", data)[0]!.content;
    expect(system).toContain("只读");
    expect(system).toContain("未提供");
    expect(system).toContain("本次分析未提供正文");
    expect(system).toContain("analysis-body-attribution");
    expect(system).toContain("attemptsOnly");
    expect(system).toContain("caseExecution");
    expect(system).toContain("从 1");
    expect(system).not.toContain("not-system-content");
    expect(buildAiBusinessMessages("case-suggestion", data)[0]!.content).not.toContain("未提供正文");
  });
  it("binds initial and repair messages to selected rows only, with actual distinct from expected", async () => {
    const snapshot = createProjectSnapshot(createContractExecutionProject("https://api.example.com"));
    const text = (text:string) => ({ text, truncated:false });
    const input: Extract<AiContextInput,{purpose:"report-analysis"}> = {
      purpose:"report-analysis", snapshot, context:snapshot.context, reportId:"selection", bodySelection:[],
      source:{ kind:"local", bindingId:"selection", rootIdentity:"local", projectId:ids.project,
        editRevision:0, definitionRevision:snapshot.definitionRevision },
      report:{
        collectionId:ids.collection,collectionName:"example",projectId:ids.project,definitionRevision:snapshot.definitionRevision,
        startedAt:"2026-12-23T00:00:00Z",finishedAt:"2026-12-23T00:00:01Z",total:2,passed:0,failed:2,
        cases:[409,503].map((status,index) => ({
          apiId:ids.contract,apiName:"request",caseId:ids.case,caseName:index?"selected":"withheld-case",
          suiteRow:index?17:3,passed:false,durationMs:10,assertions:[],
          evidence:{ identity:{projectId:ids.project,definitionRevision:snapshot.definitionRevision},
            state:"collected" as const,scriptDiagnostics:"not-collected" as const,truncated:false,
            response:{status,headers:text(""),body:text("private-response")},
            assertions:[{pass:false,id:text("status"),selector:text('{"target":"status"}'),op:text("eq"),
              actual:text(String(status)),expected:text("200"),message:text("private-message"),code:text("FAIL")}],
          },
        })),
      },
    };
    const summary = prepareAiContext(input).evidence.find(item => item.kind==="logical-summary")!;
    const summaryOnly = {...input, evidenceSelection:[summary.id], maxContextBytes:6200};
    const small = prepareAiContext(summaryOnly);
    expect(small.evidence).toEqual([summary]);
    expect(small.bytes).toBeLessThanOrEqual(6200);
    expect(small.messages[0]!.content).toContain("仅汇总");
    expect(small.messages[0]!.content).toContain("只读");
    expect(small.messages[0]!.content).toContain("不输出内部标识");
    const mixed = buildAiBusinessMessages("report-analysis", {evidence:[summary,...rows]})[0]!.content;
    expect(mixed).not.toContain("仅汇总");
    expect(mixed).toContain("analysis-row-number");
    expect(small.messages[0]!.content).not.toContain("reportReading");
    expect(JSON.parse(small.messages[1]!.content).evidence).toEqual([summary]);
    expect(small.messages[1]!.content).not.toMatch(/withheld-case|private-response|private-message/);
    expect(() => prepareAiContext({...summaryOnly,maxContextBytes:small.bytes-1})).toThrow("context-budget");
    expect(() => prepareAiContext({...summaryOnly,maxContextBytes:4096})).toThrow("context-budget");
    expect(() => prepareAiContext({...input,maxContextBytes:6200})).toThrow("context-budget");
    const id = prepareAiContext(input).evidence.find(item => item.location==="cases[1]")!.id;
    const preview = prepareAiContext({...input,evidenceSelection:[id]});
    const document = fixture();
    document.models = document.models.slice(0,1);
    document.bindings = [{purpose:"report-analysis", modelProfileId:"a",budgets:{repairAttempts:1}}];
    const resolved = resolveAiInvocation({document,purpose:"report-analysis"});
    const attempts: string[] = [];
    const result = await runAiAssistance(preview,resolved,{
      run(_request,work) {
        return work({async invoke({kind,messages}) {
          attempts.push(kind);
          const sent = JSON.parse(messages[1]!.content);
          expect(sent.reportReading.rows).toEqual([{record:2,row:18,expected:200,actual:503}]);
          expect(sent.evidence).toEqual(preview.evidence);
          expect(messages[1]!.content).not.toMatch(/private-message|private-response|withheld-case/);
          if(kind==="repair") expect(messages.at(-1)!.content).toContain("analysis-body-attribution");
          return {terminal:"completed",text:JSON.stringify({
            conclusion:"第 18 行预期 200，实际 503。", observedFacts:[{evidenceIds:[id]}],
            possibleCauses:[],checks:[],limitations:[kind==="initial"?"响应体未采集。":"本次分析未提供正文。"],
          })};
        }});
      },
    },{signal:new AbortController().signal});
    expect(attempts).toEqual(["initial","repair"]);
    expect(result).toMatchObject({analysis:{observedFacts:[{id}],limitations:expect.arrayContaining(["本次分析未提供正文。"])}});
  });
});

import { expect,it } from "vitest";
import { buildAiBusinessMessages } from "../../src/ai/prompt.js";
import { AiCaseWireOutputSchema, AiAssertionWireOutputSchema } from "../../src/ai/types.js";
import { AiAnalysisOutputSchema } from "../../src/ai/analysis.js";

it("shows a complete, parseable wire shape for every chat purpose even in JSON object mode",()=>{
  for(const [purpose,schema] of [["case-suggestion",AiCaseWireOutputSchema],["assertion-suggestion",AiAssertionWireOutputSchema],["report-analysis",AiAnalysisOutputSchema]] as const) {
    const prompt=buildAiBusinessMessages(purpose,{basis:"observation",evidence:[{id:"id-1",value:"do not copy me"}]})[0]!.content;
    const sample=prompt.split("\n").find(line=>line.startsWith("{"));
    expect(sample).toBeTruthy();
    expect(schema.safeParse(JSON.parse(sample!)).success).toBe(true);
    expect(prompt).not.toContain("do not copy me");
    if(purpose==="assertion-suggestion")expect(prompt).toContain('"basis":"observation"');
  }
});

it("preserves numeric HTTP status types in model membership assertions",async()=>{
  const {decodeAiWireAssertion}=await import("../../src/ai/assertions.js");
  const input={target:"status" as const,op:"in",expected:'["200","202"]',path:null,headerName:null,cookieName:null,namespaces:null,match:null,optionsJson:null};
  expect(decodeAiWireAssertion(input).expected).toBe('[200,202]');
  expect(decodeAiWireAssertion({...input,op:"notIn",expected:'[200,"404"]'}).expected).toBe('[200,404]');
  expect(()=>decodeAiWireAssertion({...input,expected:'["2XX"]'})).toThrow();
  expect(decodeAiWireAssertion({...input,target:"header",headerName:"X-Code"}).expected).toBe(input.expected);
});

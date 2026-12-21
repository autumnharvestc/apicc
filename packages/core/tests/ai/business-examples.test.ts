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

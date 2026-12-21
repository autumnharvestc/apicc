import { expect,it } from "vitest";
import {createExtractionRuntimeState,evaluateExtractions,extractionVariables} from "../../src/testing/extraction.js";
it("rejects a changed response type and never reuses a previous extraction",()=>{
  const state=createExtractionRuntimeState();
  const definitions=[{id:"s",name:"orderId",method:"value" as const,selector:{target:"bodyJson" as const,match:"first" as const,path:"$.orderId"},expectedType:"integer" as const}];
  const run=(value:unknown)=>evaluateExtractions(definitions,{status:200,headers:{},timeMs:0,bodyText:JSON.stringify({orderId:value})},state);
  for (const invalid of [undefined,null,1.2,"12",false,[],{}]){
    expect(run(12).committed).toBe(true);
    expect(extractionVariables(state).orderId).toBe("12");
    const failed=run(invalid);
    expect(failed.committed).toBe(false);
    expect(failed.outcomes[0]?.code).toBe(invalid===undefined?"EXTRACTION_MISSING":"EXTRACTION_TYPE");
    expect(extractionVariables(state).orderId).toBeUndefined();
  }
});

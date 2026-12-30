import {describe, expect, it} from "vitest";
import type {RunResult} from "@apitern/core";
import { suiteReplayTarget } from "../../src/renderer/src/execution/onlineSuiteReplay.js";

const locator = { collectionId:"c", folderIds:[], apiId:"api", caseId:"paid", scope:"base" };
const previous = { projectId:"p", sourceRunId:"prior", definitionRevision:"rev", entryId:"e", environmentId:"stage", dataDigest:"prior-digest" };
function completed(outer = true) {
  const id = { projectId:"p", definitionRevision:"rev", suiteRunId:"run", entryId:"e", environmentId:"stage",
    ...(outer ? { suiteRow:1, datasetId:"pairs" } : {}), rowIndex:1, locator };
  const entry = { entryId:"e", kind:"case", caseLocator:locator, ...(outer ? {suiteRow:1} : {}), rerunDigest:"digest" };
  return { collectionId:"suite", suite:{...id,entries:[entry]}, cases:[{...locator, locator, entryId:"e",suiteRow:id.suiteRow,...(outer ? {} : {row:1}),evidence:{identity:id}}] } as unknown as RunResult;
}
describe("online suite row replay", () => {
  it.each(["projectId","definitionRevision"] as const)("rejects a conflicting top-level %s", key=>{
    const result=completed();
    result[key]="different";
    expect(suiteReplayTarget(result,result.cases[0]!)).toBeUndefined();
  });
  it.each([true,false])("pins the exact entry and original data axis, outer=%s", outer=>{
    const result=completed(outer);
    const target=suiteReplayTarget(result,result.cases[0]!);
    expect(target).toEqual({kind:"suite",suiteId:"suite",allowDraft:false,...(outer?{datasetId:"pairs"}:{}),
      rerun:{projectId:"p",sourceRunId:"run",definitionRevision:"rev",entryId:"e",environmentId:"stage",dataDigest:"digest",
        ...(outer?{suiteRow:1}:{rowIndex:1})}});
  });
  it.each([true,false])("checks the prior selection and uses the current run for the next replay, outer=%s", outer=>{
    const result=completed(outer);
    const axis=outer ? {suiteRow:1} : {rowIndex:1};
    result.suite!.rerun={...previous,...axis};
    expect(suiteReplayTarget(result,result.cases[0]!)?.rerun).toEqual({...previous,...axis,sourceRunId:"run",dataDigest:"digest"});
  });
  it.each([
    {outer:false, selection:{rowIndex:0}},
    {outer:false, selection:{}},
    {outer:false, selection:{suiteRow:1}},
    {outer:true, selection:{suiteRow:0}},
    {outer:true, selection:{suiteRow:1,rowIndex:1}},
    {outer:true, selection:{suiteRow:1,entryId:"other"}},
    {outer:true, selection:{suiteRow:1,projectId:"other"}},
    {outer:true, selection:{suiteRow:1,definitionRevision:"earlier"}},
    {outer:true, selection:{suiteRow:1,environmentId:"other"}},
  ])("rejects a previous selection contradicting the actual execution %j",({outer,selection})=>{
    const result=completed(outer);
    result.suite!.rerun={...previous,...selection};
    expect(suiteReplayTarget(result,result.cases[0]!)).toBeUndefined();
  });
  it("keeps an ordinary case unindexed despite an internal execution counter",()=>{
    const result=completed(false), row=result.cases[0]!;
    delete row.row;
    row.evidence!.identity.rowIndex=0;
    const replay=suiteReplayTarget(result,row);
    expect(replay).toBeDefined();
    expect(replay!.rerun).not.toHaveProperty("rowIndex");
  });
  it("distinguishes a previous ordinary replay from the first data row",()=>{
    const result=completed(false), row=result.cases[0]!;
    delete row.row;
    row.evidence!.identity.rowIndex=0;
    result.suite!.rerun=previous;
    expect(suiteReplayTarget(result,row)?.rerun).toEqual({...previous,sourceRunId:"run",dataDigest:"digest"});
    result.suite!.rerun={...previous,rowIndex:0};
    expect(suiteReplayTarget(result,row)).toBeUndefined();
  });
  it("rejects mismatched independent row evidence",()=>{
    const result=completed(false), row=result.cases[0]!;
    row.row=2;
    expect(suiteReplayTarget(result,row)).toBeUndefined();
  });
  it("does not offer replay from a report where another execution has no matching suite entry",()=>{
    const result=completed(), row=result.cases[0]!;
    result.cases.push({...row,suiteRow:2,evidence:{...row.evidence!,identity:{...row.evidence!.identity,suiteRow:2,rowIndex:2}}});
    expect(suiteReplayTarget(result,row)).toBeUndefined();
    result.suite!.entries!.push({...result.suite!.entries![0]!,suiteRow:2});
    expect(suiteReplayTarget(result,row)?.rerun).toMatchObject({suiteRow:1});
  });
  it("does not confuse a suite row with another outcome or environment",()=>{
    const result=completed(), row=result.cases[0]!;
    row.row=0;
    expect(suiteReplayTarget(result,row)).toBeUndefined();
    row.row=1; row.evidence!.identity.environmentId="other";
    expect(suiteReplayTarget(result,row)).toBeUndefined();
  });
  it.each(["entry","row","project","source","revision","workflow","omitted","locator","ambiguous"])("never broadens an invalid %s to a whole suite", reason=>{
    const result=completed();
    const row=result.cases[0]!, id=row.evidence!.identity, entry=result.suite!.entries![0]!;
    if(reason==="entry")id.entryId="another";
    if(reason==="row")id.suiteRow=2;
    if(reason==="project")id.projectId="q";
    if(reason==="source")id.suiteRunId="elsewhere";
    if(reason==="revision")id.definitionRevision="older";
    if(reason==="workflow")entry.kind="workflow";
    if(reason==="omitted")Object.assign(entry,{rerunDigest:undefined});
    if(reason==="locator")id.locator={...id.locator!,apiId:"other"};
    if(reason==="ambiguous")result.suite!.entries!.push({...entry});
    expect(suiteReplayTarget(result,row)).toBeUndefined();
  });
});

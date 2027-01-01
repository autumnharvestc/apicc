import { describe, expect, it } from "vitest";
import { createProjectSnapshot, type AiResolvedInvocation } from "@apitern/core";
import { IDS, makeWorkspace } from "../helpers/contract-assets.js";
import { preparePlan } from "../../../src/main/ai/plan.js";
import { planSelection, type Planning } from "../../../src/shared/ai/plan.js";

const source = { kind: "local" as const, project: { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne } };
const resolved = { purpose: "case-suggestion", budgets: { maxInputBytes: 256000, maxInstructionBytes: 4096 } } as AiResolvedInvocation;
function setup() {
  const project = makeWorkspace().groups[0]!.projects[0]!;
  const first = project.collections[0]!.folders[0]!.folders[0]!.apis[0]!;
  const second = project.collections[1]!.apis[0]!;
  const targets = [first, second].map((api, i) => ({ kind: "case" as const, collectionId: project.collections[i]!.id,
    apiId: api.contract.id, caseId: api.cases[0]!.id }));
  const projectPlanning: Planning = {kind:"workflow", targets, retained:[0]};
  function prepare(planning: Planning = projectPlanning) {
    const snapshot = createProjectSnapshot(project);
    return preparePlan({ snapshot, source: { kind: "local", projectId: project.id, definitionRevision: snapshot.definitionRevision,
      bindingId: "fixture", rootIdentity: "workspace", editRevision: 0 } },
    { instruction: "顺序查询", bodySelection: [], planning, selection: planSelection(source, planning) }, resolved)
      .messages.find(m => m.role === "user")!.content;
  }
  return { project, first, second, targets, prepare };
}
describe("PLAN safe scope, dependencies and retained metadata", () => {
  it("projects only public dependencies and identifiers in their positional order", () => {
    const { first, second, prepare } = setup();
    first.contract.metadata.name = "Create https://private.test/account?name=internal-person";
    second.contract.request.path = "/private-orders/{{orderId}}";
    const text = prepare();
    expect(text).not.toMatch(/private|internal-person|case-shared|rootIdentity|workspace|00000000-0000|\/items/);
    expect(JSON.parse(text).facts).toMatchObject([{ref:"T1",retained:true},{ref:"T2",inputs:["orderId"],inputKind:"path"}]);
  });
  it("prevents duplicate, out-of-project, all-retained or out-of-range selections", () => {
    const {targets,prepare}=setup();
    expect(()=>prepare({kind:"workflow",targets:[targets[0]!,targets[0]!]})).toThrow("ai-plan-duplicate");
    expect(()=>prepare({kind:"workflow",targets:[targets[0]!,{...targets[1]!,collectionId:IDS.collectionOne}]})).toThrow("ai-plan-target");
    for (const retained of [[0,1],[2],[0,0]]) expect(()=>prepare({kind:"workflow", targets, retained})).toThrow("ai-plan-invalid-selection");
  });
  it("distinguishes body, sensitive and multiple inputs and does not disclose their contents", () => {
    const {second,prepare}=setup();
    const request=second.contract.request;
    if(request.protocol!=="http")throw Error("fixture");
    request.path="/items/{{password}}";
    let text=prepare();
    expect(JSON.parse(text).facts[1]).toMatchObject({inputs:[],blockedInput:"sensitive"});
    expect(text).not.toContain("password");
    request.path="/orders/{{orderId}}/{{account}}";
    expect(JSON.parse(prepare()).facts[1].blockedInput).toBe("multiple");
    request.path="/orders";
    request.body={kind:"json",content:'{"ref":"{{bodyValue}}"}'};
    text=prepare();
    expect(JSON.parse(text).facts[1].blockedInput).toBe("body");
    expect(text).not.toContain("bodyValue");
  });
  it("does not infer a shared route when the active environment can change the request", () => {
    const {second,prepare}=setup();
    const example=structuredClone(second.cases[0]!);
    example.scope="dev";
    example.requestOverride=structuredClone(second.contract.request);
    example.requestOverride.path="/another-endpoint";
    second.cases.push(example);
    expect(prepare).toThrow("ai-plan-ambiguous-scope");
  });
});

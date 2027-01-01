import { describe, expect, it } from "vitest";
import { AiConfigDocumentSchema, effectiveModel, readAiRouting, resolveAiInvocation, wirePurpose, type AiTask } from "../../src/ai/config.js";
import { fixture } from "./config.fixture.js";

describe("personal AI task routes", () => {
  it("keeps every old task on its original provider until merging extraction is explicitly requested", () => {
    const document = fixture();
    document.bindings.push({purpose:"assertion-suggestion",modelProfileId:"b",budgets:{candidateCount:2}});
    document.projectOverrides.push({purpose:"case-suggestion",projectKey:"private",modelProfileId:"b",budgets:{candidateCount:1}});
    const snapshot = structuredClone(document);
    for(const task of ["request","extract","workflow","stress","dataset","bind"] as const){
      expect(effectiveModel(document,task)).toEqual({source:"purpose",modelProfileId:"a",disabled:false});
      expect(effectiveModel(document,task,"private").modelProfileId).toBe("b");
    }
    expect(effectiveModel(document,"assertion-suggestion").modelProfileId).toBe("b");
    expect(effectiveModel(document,"report-analysis").source).toBe("none");
    expect(document).toEqual(snapshot);
    document.application.routing=readAiRouting(document);
    expect(effectiveModel(document,"extract").modelProfileId).toBe("a");
    delete document.application.routing.device.extraction;
    expect(effectiveModel(document,"extract").modelProfileId).toBe("b");
    expect(resolveAiInvocation({document,purpose:"case-suggestion",task:"extract",projectKey:"private"}).budgets.candidateCount).toBe(1);
    expect(resolveAiInvocation({document,purpose:"assertion-suggestion",task:"assertion-suggestion"}).budgets.candidateCount).toBe(2);
  });
  it("resolves five levels using the same task and keeps invocation choices transient", () => {
    const document = fixture();
    document.application.routing={version:1,device:{defaultModelProfileId:"a",assignments:{workflow:"b"}},
      projects:[{projectKey:"private",defaultModelProfileId:"b",assignments:{workflow:"a"}}]};
    const choose = (task:AiTask,projectKey?:string,modelProfileId?:string) => {
      const resolved = resolveAiInvocation({document,purpose:wirePurpose(task),task,projectKey,modelProfileId});
      return [resolved.modelSource,resolved.model.id];
    };
    expect(choose("workflow","private","b")).toEqual(["invocation","b"]);
    expect(choose("workflow","private")).toEqual(["project-purpose","a"]);
    expect(choose("stress","private")).toEqual(["project","b"]);
    expect(choose("workflow","elsewhere")).toEqual(["purpose","b"]);
    expect(choose("dataset","elsewhere")).toEqual(["application","a"]);
    expect(choose("bind")).toEqual(["application","a"]);
    expect(resolveAiInvocation({document,purpose:"case-suggestion"}).model.id).toBe("a");
  });
  it("keeps six feature overrides independent, without forgetting a dormant legacy budget", () => {
    const document = fixture();
    document.bindings = [];
    document.application.routing = {
      version: 1,
      retained: {"case-suggestion": {candidateCount: 3}},
      device: {defaultModelProfileId:"a", assignments:{}, budgets: {workflow:{candidateCount:4}, stress:{candidateCount:2}}},
      projects: [{projectKey:"b", assignments:{}, budgets: {stress: {candidateCount:1}}}],
    };
    const count = (task: AiTask, projectKey?:string, modelProfileId?:string) =>
      resolveAiInvocation({document, purpose:wirePurpose(task), task, projectKey, modelProfileId}).budgets.candidateCount;
    expect(count("workflow")).toBe(4);
    expect(count("workflow","b")).toBe(4);
    expect(count("stress")).toBe(2);
    expect(count("stress","b","b")).toBe(1);
    expect(count("case-suggestion")).toBe(3);
    expect(count("bind")).toBe(3);
    document.application.routing.device.extraction = {disabled:true};
    expect(effectiveModel(document,"extract",undefined,"b")).toEqual({disabled:true,source:"none"});
    expect(effectiveModel(document,"assertion-suggestion").modelProfileId).toBe("a");
  });
  it("does not let disabled tasks, invalid routes or a different wire purpose choose a destination", () => {
    const document = fixture();
    document.application.routing={version:1,device:{defaultModelProfileId:"b",assignments:{dataset:null}},projects:[]};
    const input = {document,purpose:"case-suggestion" as const,modelProfileId:"a"};
    expect(() => resolveAiInvocation({...input,task:"bind"})).toThrowError(expect.objectContaining({code:"ai-purpose-disabled"}));
    expect(() => resolveAiInvocation({...input,task:"report-analysis"})).toThrowError(expect.objectContaining({code:"ai-generation-purpose"}));
    expect(() => effectiveModel(document,"unexpected" as AiTask)).toThrow("ai-unknown-task");
    document.application.routing.projects=[{projectKey:"mine",assignments:{workflow:"missing"}}];
    expect(AiConfigDocumentSchema.safeParse(document).success).toBe(false);
    document.application.routing.projects=[{projectKey:"mine",assignments:{}},{projectKey:"mine",assignments:{}}];
    expect(AiConfigDocumentSchema.safeParse(document).success).toBe(false);
  });
});

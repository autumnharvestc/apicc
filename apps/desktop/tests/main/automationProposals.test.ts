import { realpathSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { aiPersonalProjectKey, createProjectSnapshot, fileStorage } from "@apitern/core";
import { projectProposals, projectChangeDelta } from "@apitern/execution/host";
import { createSession } from "../../src/main/session.js";
import { automationProposal } from "../../src/main/automationProposals.js";
import { IDS, makeTempRoot, makeWorkspace, persistWorkspace, projectOne } from "./helpers/contract-assets.js";

describe("desktop automation review",()=>{
  it("gets a scoped private proposal, applies once and rereads the saved definition without exposing scripts or paths",async()=>{
    const root=await makeTempRoot(),home=await makeTempRoot();
    try {
      const workspace=makeWorkspace(),session=createSession();
      await persistWorkspace(root.path,workspace);
      await session.open(root.path);
      const locator={workspaceId:IDS.workspace,groupId:IDS.groupOne,projectId:IDS.projectOne};
      const scope={kind:"local" as const,root:session.root!,locator};
      const key=aiPersonalProjectKey({kind:"local",root:realpathSync(root.path),...locator});
      const journal=projectProposals(home.path,key,locator.projectId);
      const before=session.locateProject(locator)!.project,after=structuredClone(before);
      const collection=after.collections[0]!,old=collection.name;
      collection.name="reviewed";
      const draft=journal.create({generation:"local",revision:createProjectSnapshot(before).definitionRevision,
        after:createProjectSnapshot(after).definitionRevision,delta:projectChangeDelta(before,after),
        changes:[{kind:"collection",action:"update",id:collection.id,dependencies:[],impacts:[],fields:[{field:"name",before:old,after:"reviewed"}]}],
        edits:[{script:"PRIVATE_DRAFT"}]});
      const call=(input:Parameters<typeof automationProposal>[1])=>automationProposal({session,privateRoot:home.path},input);
      const result=await call({scope,operation:"list"});
      expect(result.proposals).toMatchObject([{id:draft.proposalId,status:"draft"}]);
      expect(JSON.stringify(result)).not.toContain("PRIVATE_DRAFT");
      expect(JSON.stringify(result)).not.toContain(root.path);
      const command={scope,operation:"apply" as const,id:draft.proposalId,confirmation:draft.confirmation};
      await expect(call({...command,confirmation:"x"})).rejects.toThrow("change-confirmation-required");
      const {generation,revision,delta,changes}=draft;
      const stale=journal.create({generation,revision,delta,changes,after:draft.after,edits:[{kind:"material",action:"bind",apiId:IDS.projectOne,
        selectionRef:"a".repeat(64),location:{kind:"local"}}]});
      await expect(call({...command,id:stale.proposalId,confirmation:stale.confirmation})).rejects.toThrow("change-material-unavailable");
      expect(projectOne((await fileStorage.load(root.path)).workspace).collections[0]?.name).toBe(old);
      journal.discard(stale.proposalId);
      expect((await call(command)).proposals[0]?.status).toBe("applied");
      const stored=await fileStorage.load(root.path);
      expect(projectOne(stored.workspace).collections[0]?.name).toBe("reviewed");
      await call(command);
      expect((await fileStorage.load(root.path)).revision).toBe(stored.revision);
    } finally {await root.dispose();await home.dispose();}
  });
  it("applies a project description to an older project and reopens the saved project unchanged", async()=>{
    const root=await makeTempRoot(),home=await makeTempRoot();
    try {
      const session=createSession(),locator={workspaceId:IDS.workspace,groupId:IDS.groupOne,projectId:IDS.projectOne};
      await persistWorkspace(root.path,makeWorkspace());
      await session.open(root.path);
      const before=session.locateProject(locator)!.project;
      expect(before.description).toBeUndefined();
      const after={...before,description:"订单服务\n仅用于样例环境"};
      const key=aiPersonalProjectKey({kind:"local",root:realpathSync(root.path),...locator});
      const journal=projectProposals(home.path,key,locator.projectId);
      const target={kind:"project",action:"update",id:before.id};
      const draft=journal.create({generation:"local",revision:createProjectSnapshot(before).definitionRevision,
        after:createProjectSnapshot(after).definitionRevision,delta:projectChangeDelta(before,after),
        changes:[{...target,dependencies:[],impacts:[],fields:[{field:"description",after:after.description}]}],
        edits:[{...target,fields:{description:after.description}}]});
      const scope={kind:"local" as const,root:session.root!,locator};
      const result=await automationProposal({session,privateRoot:home.path},
        {scope,operation:"apply",id:draft.proposalId,confirmation:draft.confirmation});
      expect(result.proposals[0]?.status).toBe("applied");
      const reopened=createSession();
      await reopened.open(root.path);
      expect(reopened.locateProject(locator)!.project).toEqual(after);
    } finally {await root.dispose();await home.dispose();}
  });
});

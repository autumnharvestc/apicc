import { mkdtemp, rm, writeFile, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { workspaceFixture } from "../helpers/contractFixtures.js";
import { ContractWorkspaceSchema } from "../../src/contract/workspace.js";
import { encodeContractWorkspace } from "../../src/storage/contractFiles.js";
import { fileStorage } from "../../src/storage/fileStorage.js";
import { withWorkspaceSnapshotLock } from "../../src/storage/writeJournal.js";
import { projectRevisions } from "../../src/storage/projectRevisions.js";
import { projectMetadataFilePath } from "../../src/storage/paths.js";

it("keeps named versions across external edits, ignores aborted writes and validates the selected identity", {timeout:20000}, async () => {
  const root = await mkdtemp(join(tmpdir(), "apicc-project-revisions-"));
  try {
    const workspace = ContractWorkspaceSchema.parse(workspaceFixture());
    const group = workspace.groups[0]!;
    const project = group.projects[0]!;
    const oldName = project.name;
    const { revision } = await fileStorage.save(root, workspace, {expectedRevision:"empty",deletions:[]});
    const history = projectRevisions(root,{workspaceId:workspace.id,groupId:group.id,projectId:project.id});
    const first = (await history.list())[0]!;
    expect(first.source).toBe("import");
    await history.pin(first.version, "上线前", "说明");
    project.name = "second";
    await expect(fileStorage.save(root, workspace, {expectedRevision:revision, deletions:[],
      faultInjector(stage) { if(stage==="before-committed-marker") throw Error(); }})).rejects.toThrow();
    expect(await history.list()).toHaveLength(1);
    await fileStorage.save(root, workspace, {expectedRevision:revision,deletions:[]});
    const path = join(root, projectMetadataFilePath(group.id, project.id));
    await writeFile(path, (await readFile(path, "utf8")).replace("second","third"));
    const entries = await history.list();
    expect(entries.map(item=>item.source)).toEqual(["external","edit","import"]);
    expect(entries[0]!.actor).toBeNull();
    expect(entries[2]!.checkpoint).toEqual("上线前");
    expect((await history.read(first.version)).name).toBe(oldName);
    const other=projectRevisions(root,{workspaceId:workspace.id,groupId:crypto.randomUUID(),projectId:project.id});
    await expect(other.read(first.version)).rejects.toThrow();
    await expect(other.list()).rejects.toThrow();
    await expect(history.read("../1")).rejects.toThrow();
    await expect(history.unpin(first.version, "wrong")).rejects.toThrow();
    await history.unpin(first.version, "上线前");
    expect((await history.list())[2]!.checkpoint).toBeNull();
  } finally { await rm(root,{recursive:true,force:true}); }
});

it("retains the before-image of a disk edit even when history was not opened before saving", {timeout:20000}, async()=>{
  const root=await mkdtemp(join(tmpdir(),"apicc-project-revisions-"));
  try {
    const workspace=ContractWorkspaceSchema.parse(workspaceFixture());
    const group=workspace.groups[0]!, project=group.projects[0]!;
    project.name="initial-name";
    await fileStorage.save(root,workspace,{expectedRevision:"empty",deletions:[]});
    const path=join(root,projectMetadataFilePath(group.id,project.id));
    await writeFile(path,(await readFile(path,"utf8")).replace("initial-name","manual-edit"));
    const {calculateWorkspaceRevision}=await import("../../src/storage/writeJournal.js");
    project.name="application-edit";
    await fileStorage.save(root,workspace,{expectedRevision:await calculateWorkspaceRevision(root),deletions:[]});
    const history=projectRevisions(root,{workspaceId:workspace.id,groupId:group.id,projectId:project.id});
    expect((await history.list()).map(row=>row.source)).toEqual(["edit","external","import"]);
    expect((await history.read("2")).name).toBe("manual-edit");
  } finally {await rm(root,{recursive:true,force:true});}
});

it("expires unprotected predecessors on read and permits releasing space after overflow", {timeout:30000}, async()=>{
  const root=await mkdtemp(join(tmpdir(),"apicc-history-limit-"));
  try{
    const workspace=ContractWorkspaceSchema.parse(workspaceFixture());
    const group=workspace.groups[0]!,project=group.projects[0]!;
    const history=projectRevisions(root,{workspaceId:workspace.id,groupId:group.id,projectId:project.id});
    const save=async(expectedRevision:string)=> (await fileStorage.save(root,workspace,{expectedRevision,deletions:[]})).revision;
    let revision=await save("empty");
    await history.pin("1","Protected");
    project.name="middle";revision=await save(revision);
    project.name="latest";revision=await save(revision);
    const parent=join(root,".apicc","revisions");
    const folder=join(parent,(await readdir(parent))[0]!);
    const path=join(folder,"index.json");
    const rows=JSON.parse(await readFile(path,"utf8"));
    expect(rows.length).toBe(3);
    for(const row of rows)row.createdAt="2000-01-01T00:00:00.000Z";
    await writeFile(path,JSON.stringify(rows));
    expect((await history.list()).map(x=>x.version)).toEqual(["3","1"]);
    await expect(readFile(join(folder,rows[1].file+".gz"))).rejects.toMatchObject({code:"ENOENT"});
    // Simulate reserved bytes without building a 256 MiB fixture.
    rows[2].bytes=256*1024*1024;
    await writeFile(path,JSON.stringify([rows[0],rows[2]]));
    project.name="later";await save(revision);
    await expect(history.list()).rejects.toThrow("revision-capacity");
    expect((await history.retained()).find(row=>row.version==="1")?.checkpoint).toBe("Protected");
    await history.unpin("1","Protected");
    const fresh=await history.list();
    expect(fresh[0]!.version).toBe("4");
    expect((await history.read("4")).name).toBe("later");
  }finally{await rm(root,{recursive:true,force:true});}
});

it("groups imports, distinguishes deletion and preserves before-images after reopening", {timeout:20000}, async()=>{
  const root=await mkdtemp(join(tmpdir(),"apicc-project-batch-"));
  try {
    const workspace=ContractWorkspaceSchema.parse(workspaceFixture());
    const group=workspace.groups[0]!, project=group.projects[0]!, collection=project.collections[0]!;
    const open=()=>projectRevisions(root,{workspaceId:workspace.id,groupId:group.id,projectId:project.id});
    const original=structuredClone(collection.apis[0]!);
    const saved=await fileStorage.save(root,workspace,{expectedRevision:"empty",deletions:[]});
    collection.apis[0]!.contract.metadata.name="Imported";
    project.name="First batch";
    const options={expectedRevision:saved.revision,deletions:[],revisionSource:{source:"import" as const}};
    await expect(fileStorage.save(root,workspace,{...options,faultInjector(stage){
      if(stage==="before-committed-marker")throw Error("cancel batch");
    }})).rejects.toThrow();
    expect(await open().list()).toHaveLength(1);
    const applied=await fileStorage.save(root,workspace,options);
    const before=encodeContractWorkspace(workspace).files;
    collection.apis.shift();
    const after=encodeContractWorkspace(workspace).files;
    const deletions=[...before.keys()].filter(file=>!after.has(file));
    await fileStorage.save(root,workspace,{expectedRevision:applied.revision,deletions});
    expect((await open().list()).map(entry=>entry.source)).toEqual(["delete","import","import"]);
    expect((await open().read("1")).collections[0]!.apis[0]!.contract.metadata.name).toBe(original.contract.metadata.name);
    expect((await open().read("2")).collections[0]!.apis[0]!.contract.metadata.name).toBe("Imported");
    expect((await open().read("3")).collections[0]!.apis.some(api=>api.contract.id===original.contract.id)).toBe(false);
  }finally{await rm(root,{recursive:true,force:true});}
});

it("repairs only a missing recovery append under the lease without writing the committed files twice",async()=>{
  const root = await mkdtemp(join(tmpdir(), "apicc-restore-record-"));
  try {
    const workspace = ContractWorkspaceSchema.parse(workspaceFixture());
    const group = workspace.groups[0]!, project = group.projects[0]!;
    await fileStorage.save(root,workspace,{expectedRevision:"empty",deletions:[]});
    const history = projectRevisions(root,{ workspaceId:workspace.id, groupId:group.id, projectId:project.id });
    const [first] = await history.list();
    await history.pin(first!.version,"protected");
    const path = join(root,projectMetadataFilePath(group.id,project.id));
    const content = await readFile(path,"utf8");
    const updated = content.replace(project.name,"restored");
    await writeFile(path,updated);
    project.name = "restored";
    const recover = (source:string)=>withWorkspaceSnapshotLock(root,lease=>history.recordRestore(project,lease,first!.version,source));
    expect(await recover(first!.version)).toBe("2");
    expect(await recover(first!.version)).toBe("2");
    await expect(recover("other")).rejects.toThrow("revision-conflict");
    expect((await history.retained()).map(row=>[row.source,row.sourceRef])).toEqual([["restore",first!.version],["import",null]]);
    expect(await readFile(path,"utf8")).toBe(updated);
  } finally { await rm(root,{recursive:true,force:true}); }
});

import { randomUUID, createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { encodeContractProjectFiles, type ContractProject } from "@apitern/core";
import { StressPlanSchema } from "@apitern/core/schema";
import { projectAssetsManifestHash } from "@apitern/execution/host";
import { prepareOnlineDirectoryWrite, recoverOnlineDirectoryWrite } from "../../../src/main/online/directory.js";
import { onlineDirectoryDelta } from "../../../src/main/online/projectAssets.js";
import { projectDirectoryReceipt } from "../../../src/renderer/src/stores/onlineDirectoryReceipt.js";
import { createOnlineExecutionStore } from "../../../src/renderer/src/stores/onlineExecution.js";
import type { OnlineDirectoryChange, OnlineDirectoryWrite, OnlineExecutionContext, OnlineProjectView } from "../../../src/shared/online/execution.js";
import { IDS, makeWorkspace, projectOne } from "../helpers/contract-assets.js";

const context: OnlineExecutionContext = { serverId: "https://team.test/api/v1", ownerId: "7", scope: { workspaceId: "11", groupId: "22", projectId: "33" } };
function definition() { const project = projectOne(makeWorkspace()); project.workflows = []; return project; }
function view(project: ContractProject, version = "1"): OnlineProjectView {
  const files = [...encodeContractProjectFiles(project).files].map(([path, content]) => ({ path, content, version,
    size: Buffer.byteLength(content), hash: createHash("sha256").update(content).digest("hex") }));
  return { project, problems: [], assets: { ...context.scope, format: "contract-files-v1", contractProjectId: project.id, version, files, manifestHash: projectAssetsManifestHash(files) } };
}
const input = (project: ContractProject, change: OnlineDirectoryChange): OnlineDirectoryWrite => ({ context, operation: "directoryWrite", expectedVersion: "1", expectedContractProjectId: project.id,
  initialProjectId: randomUUID(), projectName: project.name, change });
function apply(project: ContractProject, change: OnlineDirectoryChange) {
  const before = view(project), command = input(project, change), result = prepareOnlineDirectoryWrite(before, command);
  if ("status" in result) throw new Error(`Unexpected refusal ${result.status}`);
  return { before, command, result };
}

describe("atomic online directory operations", () => {
  it("creates nested folders, renames each node kind, and removes only a confirmed API subtree", () => {
    const project = definition();
    const folderId = randomUUID(), nestedId = randomUUID();
    const first = apply(project, { kind: "create-folder", collectionId: IDS.collectionOne, folderIds: [], folderId, name: "新文件夹" });
    expect(first.result.project.collections[0]!.folders.find(folder => folder.id === folderId)?.name).toBe("新文件夹");
    const nested = apply(first.result.project, { kind: "create-folder", collectionId: IDS.collectionOne, folderIds: [folderId], folderId: nestedId, name: "子文件夹" });
    const changed = apply(nested.result.project, { kind: "rename-node", target: { kind: "folder", collectionId: IDS.collectionOne, folderIds: [folderId, nestedId] }, name: "已改名子文件夹" });
    expect(changed.result.project.collections[0]!.folders.find(folder => folder.id === folderId)?.folders[0]?.name).toBe("已改名子文件夹");
    const module = apply(changed.result.project, { kind: "rename-node", target: { kind: "collection", collectionId: IDS.collectionOne }, name: "订单模块" });
    expect(module.result.project.collections[0]!.name).toBe("订单模块");
    const renamed = apply(module.result.project, { kind: "rename-node", target: { kind: "api", collectionId: IDS.collectionOne, folderIds: [], apiId: IDS.sharedApi }, name: "订单接口" });
    expect(renamed.result.project.collections[0]!.apis[0]!.contract.metadata.name).toBe("订单接口");
    const deleted = apply(renamed.result.project, { kind: "delete-node", target: { kind: "api", collectionId: IDS.collectionOne, folderIds: [], apiId: IDS.sharedApi } });
    const delta = onlineDirectoryDelta(deleted.result.project, deleted.before);
    const prefix = `collections/${IDS.collectionOne}/apis/${IDS.sharedApi}/`;
    expect(delta.deletes.length).toBeGreaterThan(1);
    expect(delta.deletes.every(path => path.startsWith(prefix))).toBe(true);
    expect(delta.changes.map(file => file.path)).toEqual([`collections/${IDS.collectionOne}/collection.yaml`]);
    expect(deleted.before.project!.collections[0]!.apis[0]!.contract.id).toBe(IDS.sharedApi);
  });

  it.each(["workflow", "suite", "stress-plan"] as const)("refuses API, folder and module removal while a %s still refers to a descendant", kind => {
    const project = definition();
    const collection = project.collections[0]!, folderId = randomUUID();
    const asset = collection.apis.shift()!;
    collection.folders.push({ id: folderId, name: "目标目录", preOperations: [], postOperations: [], folders: [], apis: [asset] });
    if (kind === "workflow") {
      const workflow = projectOne(makeWorkspace()).workflows[0]!;
      project.workflows = [{ ...workflow, name: "调用订单接口" }];
    } else if (kind === "suite") project.suites = [{ formatVersion: 1, id: randomUUID(), name: "订单回归", tags: [], reporters: ["html"], failFast: false,
      selection: { kind: "explicit", entries: [{ id: randomUUID(), kind: "case", collectionId: collection.id, folderIds: [folderId], apiId: asset.contract.id, caseId: asset.cases[0]!.id }] } }];
    else project.stressPlans = [{ formatVersion: 1, id: randomUUID(), name: "订单压测", updatedAt: 1,
      plan: StressPlanSchema.parse({ formatVersion: 1, target: { kind: "case", collectionId: collection.id, apiId: asset.contract.id, caseId: asset.cases[0]!.id }, load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 1 } }) }];
    const before = view(project);
    for (const target of [
      { kind: "api" as const, collectionId: collection.id, folderIds: [folderId], apiId: asset.contract.id },
      { kind: "folder" as const, collectionId: collection.id, folderIds: [folderId] },
      { kind: "collection" as const, collectionId: collection.id },
    ]) {
      const result = prepareOnlineDirectoryWrite(before, input(project, { kind: "delete-node", target }));
      expect(result).toMatchObject({ status: "referenced", references: [{ kind }] });
      expect(before.project!.collections[0]!.folders.at(-1)!.apis).toHaveLength(1);
    }
  });

  it("rejects stale destructive writes and recovers only the confirmed deletion without applying unrelated read-back changes", () => {
    const project = definition();
    const change: OnlineDirectoryChange = { kind: "delete-node", target: { kind: "collection", collectionId: IDS.collectionOne } };
    const command = input(project, change);
    expect(prepareOnlineDirectoryWrite(view(project, "2"), command)).toMatchObject({ status: "version-conflict" });
    const removed = structuredClone(project); removed.collections = removed.collections.filter(collection => collection.id !== IDS.collectionOne); removed.name = "其他人的项目改名";
    const recovered = recoverOnlineDirectoryWrite(view(removed, "3"), command)!;
    expect(recovered).toMatchObject({ status: "saved", recovered: true, path: "" });
    if (recovered.status !== "saved") throw new Error("Missing recovery receipt");
    const projected = projectDirectoryReceipt(project, command, recovered)!;
    expect(projected.project.name).toBe(project.name);
    expect(projected.project.collections.some(collection => collection.id === IDS.collectionOne)).toBe(false);
    const execution = createOnlineExecutionStore({ onlineExecution: async () => { throw new Error("No automatic network writes"); } }, { storage: null });
    execution.activate(context); execution.setVisible(true); execution.acceptDirectoryView(context, view(project));
    try {
      expect(execution.receiveDirectoryWrite(command, recovered)).toBe(true);
      expect(execution.directoryFiles.some(file => file.path.startsWith(`collections/${IDS.collectionOne}/`))).toBe(false);
      expect(execution.confirmedProject()?.name).toBe(project.name);
      execution.activate({ ...context, scope: { ...context.scope, projectId: "34" } }); execution.activate(context);
      expect(execution.directoryFiles.some(file => file.path.startsWith(`collections/${IDS.collectionOne}/`))).toBe(false);
    } finally { execution.setVisible(false); }
  });
});

import { duplicateAsset, duplicateCase } from "../../../src/shared/directoryChange.js";
it("reports a duplicate copy name separately from an occupied identity", () => {
  const project = definition(), collection = project.collections[0]!, source = collection.apis[0]!;
  const copy = duplicateAsset(source, true);
  const request = input(project, { kind: "create-api", apiId: copy.contract.id, caseId: copy.cases[0]!.id,
    defaultNonce: randomUUID(), name: source.contract.metadata.name, copy, request: copy.contract.request,
    target: { kind: "container", collectionId: collection.id, folderIds: [] } });
  expect(prepareOnlineDirectoryWrite(view(project), request)).toMatchObject({ status: "name-conflict" });
  copy.cases[0]!.id = source.cases[0]!.id;
  expect(prepareOnlineDirectoryWrite(view(project), request)).toMatchObject({ status: "identity-conflict" });
});

it("recovers exactly the submitted case set after an ambiguous copy",()=>{
  const project=definition(),collection=project.collections[0]!,source=collection.apis[0]!;
  const copy=duplicateAsset(source,true);
  copy.contract.metadata.name="Duplicate";
  copy.cases.push({...duplicateCase(copy.cases[0]!),name:"extra"});
  const {command,result}=apply(project,{kind:"create-api",apiId:copy.contract.id,caseId:copy.cases[0]!.id,defaultNonce:randomUUID(),
    name:"Duplicate",copy,request:copy.contract.request,target:{kind:"container",collectionId:collection.id,folderIds:[]}});
  const receipt=recoverOnlineDirectoryWrite(view(result.project,"2"),command)!;
  expect(receipt.status).toBe("saved");
  if(receipt.status!=="saved")throw Error("not saved");
  const projected=projectDirectoryReceipt(project,command,receipt);
  expect(projected?.project.collections[0]!.apis.find(item=>item.contract.id===copy.contract.id)?.cases).toEqual(copy.cases);
  result.project.collections[0]!.apis.find(item=>item.contract.id===copy.contract.id)!.cases.pop();
  expect(recoverOnlineDirectoryWrite(view(result.project,"3"),command)).toBeUndefined();
});

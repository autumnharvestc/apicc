import { open, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ContractProjectSchema, ContractWorkspaceSchema, fileStorage, readStableContractWorkspace } from "@apitern/core";
import { createIpcDeps } from "../../src/main/ipc.js";
import { createSession } from "../../src/main/session.js";
import { IpcChannel } from "../../src/shared/channels.js";
import { IDS, makeTempRoot } from "./helpers/contract-assets.js";

const project = { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne };
const modelInput = { name: "新模型", description: "", schema: { kind: "object" as const, properties: {}, required: [], additionalProperties: false } };
const componentInput = { kind: "parameter" as const, name: "新组件", description: "",
  definition: { location: "query" as const, name: "", schema: { kind: "scalar" as const, type: "string" as const }, required: false, description: "" } };

describe("project asset writes through the real local IPC boundary", () => {
  it("preserves a competing writer and reports recoverable asset failures, then saves after explicit refresh", async () => {
    const temporary = await makeTempRoot("apicc-project-asset-recovery-");
    const session = createSession();
    const ipc = createIpcDeps({ session, pickDirectory: async () => "", saveFile: async () => "" });
    let writer: Awaited<ReturnType<typeof open>> | undefined;
    try {
      const workspace = ContractWorkspaceSchema.parse({ formatVersion: 1, id: IDS.workspace, name: "本地工作区", variables: {},
        groups: [{ id: IDS.groupOne, name: "默认分组", default: true, projects: [ContractProjectSchema.parse({ id: IDS.projectOne, name: "项目1", globals: {} })] }] });
      await fileStorage.save(temporary.path, workspace, { expectedRevision: "empty", deletions: [] });
      const opened = await ipc.handle(IpcChannel.WsOpen, {}, temporary.path);
      const model = await ipc.handle(IpcChannel.ModelCreate, {}, project, modelInput);
      const component = await ipc.handle(IpcChannel.ComponentCreate, {}, project, componentInput);
      const modelLocator = { ...project, modelId: model.id };
      const componentLocator = { ...project, componentKind: component.kind, componentId: component.id };
      const before = await readStableContractWorkspace(opened.root);
      const lockPath = join(opened.root, ".apicc/write-lock");
      writer = await open(lockPath, "wx");
      await writer.writeFile("another real writer owns this lease\n");
      for (const operation of [
        () => ipc.handleTransport(IpcChannel.ModelCreate, {}, project, modelInput),
        () => ipc.handleTransport(IpcChannel.ModelSave, {}, modelLocator, { ...model, name: "未保存模型" }),
        () => ipc.handleTransport(IpcChannel.ComponentCreate, {}, project, componentInput),
        () => ipc.handleTransport(IpcChannel.ComponentSave, {}, componentLocator, { ...component, name: "未保存组件" }),
        () => ipc.handleTransport(IpcChannel.NodeRename, {}, { kind: "model", locator: modelLocator }, "未保存名称"),
        () => ipc.handleTransport(IpcChannel.NodeDelete, {}, { kind: "component", locator: componentLocator }),
      ]) {
        await expect(operation()).resolves.toEqual({ localWorkspaceFailure: true, reason: "busy", root: opened.root, project });
      }
      expect(await readFile(lockPath, "utf8")).toBe("another real writer owns this lease\n");
      expect(session.revision).toBe(before.revision);
      expect(session.listModels(project)).toEqual([model]);
      expect(session.listComponents(project)).toEqual([component]);
      await writer.close(); writer = undefined;
      // Release only this test's own external lease; production never removes it.
      await unlink(lockPath);
      await ipc.handle(IpcChannel.WsRefresh, {}, { root: opened.root, workspaceId: IDS.workspace });
      await ipc.handle(IpcChannel.ModelSave, {}, modelLocator, { ...model, name: "已保存模型" });
      await ipc.handle(IpcChannel.ComponentSave, {}, componentLocator, { ...component, name: "已保存组件" });
      await ipc.handle(IpcChannel.ModelCreate, {}, project, modelInput);
      await ipc.handle(IpcChannel.ComponentCreate, {}, project, componentInput);
      const reopened = createSession(); await reopened.open(opened.root);
      expect(reopened.listModels(project).map(asset => asset.name).sort()).toEqual(["已保存模型", "新模型"].sort());
      expect(reopened.listComponents(project).map(asset => asset.name).sort()).toEqual(["已保存组件", "新组件"].sort());
      expect(reopened.revision).not.toBe(before.revision);
    } finally { await writer?.close(); await temporary.dispose(); }
  });
});

import { expect, it } from "vitest";
import { createSession } from "../../src/main/session.js";
import { createIpcDeps } from "../../src/main/ipc.js";
import { IpcChannel } from "../../src/shared/channels.js";
import { makeWorkspace, projectOne, makeTempRoot, persistWorkspace, IDS } from "./helpers/contract-assets.js";

it("saves only the addressed module, its environment cells and the nested folder, rejecting an obsolete snapshot", async () => {
  const temporary = await makeTempRoot();
  try {
    const root = temporary.path;
    const locator = { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne };
    const workspace = makeWorkspace();
    await persistWorkspace(root, workspace);
    const session = createSession();
    await session.open(root);
    const ipc = createIpcDeps({ session, pickDirectory: async () => "", saveFile: async () => "" });
    const module = {
      root, locator, revision: session.revision!, path: IDS.collectionOne,
      value: {
        name: "订单", description: "模块说明", variables: { zone: "cn" },
        baseUrls: { [IDS.environment]: "https://orders.example.test" },
        preOperations: [{ id: IDS.operation, type: "script" as const, content: "console.log(1)" }],
        postOperations: [], settings: { pathPrefix: "/v1", requestSettings: { maxRedirects: 0, followRedirects: false } },
      },
    };
    expect(IpcChannel.ContainerSettingsSave).toBeDefined();
    expect(ContainerSettingsSaveSchema.safeParse(module).success).toBe(true);
    for (const suffix of ["/", "/not-an-id", "//" + IDS.folderOne, "/" + IDS.folderOne + "/.."]) {
      expect(ContainerSettingsSaveSchema.safeParse({ ...module, path: module.path + suffix }).success).toBe(false);
    }
    await ipc.handle(IpcChannel.ContainerSettingsSave, null, module);
    await expect(ipc.handle(IpcChannel.ContainerSettingsSave, null, module)).rejects.toThrow("container-conflict");
    const folder = {
      root, locator, revision: session.revision!, path: [IDS.collectionOne, IDS.folderOne, IDS.folderTwo].join("/"),
      value: {
        name: "管理员", description: "子目录", preOperations: [], postOperations: [],
        settings: { headers: [{ key: "x-role", value: "admin", enabled: true }], auth: { kind: "none" as const } },
      },
    };
    await expect(ipc.handle(IpcChannel.ContainerSettingsSave, null, { ...folder, value: module.value })).rejects.toThrow();
    await ipc.handle(IpcChannel.ContainerSettingsSave, null, folder);
    const project = projectOne((await createSession().open(root)).workspace);
    const saved = project.collections.find(item => item.id === IDS.collectionOne)!;
    expect(saved).toMatchObject({ name: "订单", description: "模块说明", variables: { zone: "cn" }, settings: module.value.settings, preOperations: module.value.preOperations });
    expect(saved.folders[0]!.folders[0]).toMatchObject(folder.value);
    expect(saved.apis).toEqual(projectOne(workspace).collections[0]!.apis);
    expect(project.environments[0]!.baseUrls).toEqual({ [IDS.collectionOne]: "https://orders.example.test", [IDS.secondCollection]: "https://second.example.test" });
  } finally { await temporary.dispose(); }
});
import { ContainerSettingsSaveSchema } from "../../src/shared/containerSettings.js";

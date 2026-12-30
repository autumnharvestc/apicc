import { directoryFocus, directoryPreview, places, checkMoveSources } from "../../src/renderer/src/directoryPreview.js";
import { directoryEntries } from "../../src/renderer/src/directoryTools.js";
import { describe, expect, it } from "vitest";
import { createProjectSnapshot, createDefaultCollectionId } from "@apitern/core";
import { encodeContractProjectFiles, decodeContractProjectFiles } from "@apitern/core";
import { toTreeNode } from "../../src/main/tree.js";
import { previewCollectionLaunch } from "../../src/main/collectionLaunch.js";
import { onlineTreeToDto } from "../../src/shared/online/tree.js";
import { labelOnlineProjectTree, onlineSaveTargets } from "../../src/renderer/src/onlineDirectory.js";
import { suiteCaseChoices } from "../../src/shared/testing.js";
import { makeApi, makeWorkspace, projectOne, uuid } from "./helpers/contract-assets.js";

function setup() {
  const workspace = makeWorkspace(),
    project = projectOne(workspace);
  const folder = (n: number, name: string) => ({
    id: uuid(n),
    name,
    folders: [],
    apis: [],
    preOperations: [],
    postOperations: [],
  });
  const orders = {
    ...folder(90, "订单"),
    variables: {},
    apis: [makeApi(uuid(80), "创建"), makeApi(uuid(20), "查询")],
    folders: [
      { ...folder(60, "售后"), apis: [makeApi(uuid(70), "退款")], folders: [folder(30, "进度")] },
      folder(10, "支付"),
    ],
  };
  project.components = [];
  project.models = [];
  project.workflows = [];
  project.environments = [];
  project.collections = [
    {
      ...folder(100, "未分类"),
      id: createDefaultCollectionId(project.id, uuid(104)),
      variables: {},
      folders: [folder(110, "草稿")],
    },
    orders,
    { ...folder(50, "用户"), variables: {} },
  ];
  return { workspace, project, orders };
}
function localRoot(workspace: ReturnType<typeof makeWorkspace>) {
  const project = toTreeNode(workspace).children[0]!.children![0]!;
  if (project.kind !== "project") throw Error("no project");
  return project;
}
async function onlineRoot(project: ReturnType<typeof projectOne>) {
  const files = encodeContractProjectFiles(project).files;
  const loaded = await decodeContractProjectFiles(new Map([...files].reverse()));
  expect(loaded.problems).toEqual([]);
  const tree = onlineTreeToDto({
    workspaceId: "1",
    rootVersion: 0,
    projects: [],
    files: [...files.keys()].map((path) => ({ path: "8/" + path, version: 1, hash: "test", size: 0 })),
  });
  return labelOnlineProjectTree(tree.children![0]!, loaded.project!);
}
describe("directory presentation and execution", () => {
  it("shows folders before endpoints without mutating the run traversal", () => {
    const { workspace, project, orders } = setup();
    const root = localRoot(workspace);
    expect(root.children.map((c) => c.label)).toEqual(["订单", "用户", "未分类"]);
    expect(root.children[0]!.children!.map((c) => c.label)).toEqual(["售后", "支付", "创建", "查询"]);
    expect(root.children[0]!.children![0]!.children!.map((c) => c.label)).toEqual(["进度", "退款"]);
    expect(previewCollectionLaunch(project, orders.id).cases.map((c) => c.apiName)).toEqual(["创建", "查询", "退款"]);
  });
  it("restores named business order after roundtrip even when ids disagree", async () => {
    const root = await onlineRoot(setup().project);
    expect(root.children!.map((c) => c.label)).toEqual(["订单", "用户", "未分类"]);
    expect(root.children![0]!.children!.map((c) => c.label)).toEqual(["售后", "支付", "创建", "查询"]);
    expect(root.children![0]!.children![0]!.children!.map((c) => c.label)).toEqual(["进度", "退款"]);
  });
  it("shows one default location and preserves its descendants", () => {
    const { project } = setup();
    expect(onlineSaveTargets(project, "默认", (n) => n + "（默认）").map((x) => x.label)).toEqual([
      "未分类（默认）",
      "订单",
      "订单 / 售后",
      "订单 / 售后 / 进度",
      "订单 / 支付",
      "用户",
      "未分类 / 草稿",
    ]);
  });
  it("uses the same presentation order for case choices", () => {
    const { workspace, project } = setup();
    expect(suiteCaseChoices(project, localRoot(workspace).locator).map((c) => c.apiName)).toEqual(["退款", "创建", "查询"]);
  });
});

it("persists presentation ranks without changing the launch order", async () => {
  const { workspace, project, orders } = setup();
  Object.assign(project, { directoryOrder: { [orders.id]: [uuid(10), uuid(60), uuid(20), uuid(80)] } });
  const root = localRoot(workspace);
  expect(root.children[0]!.children!.map((c) => c.label)).toEqual(["支付", "售后", "查询", "创建"]);
  expect((await onlineRoot(project)).children![0]!.children!.map((c) => c.label)).toEqual(["支付", "售后", "查询", "创建"]);
  expect(previewCollectionLaunch(project, orders.id).cases.map((c) => c.apiName)).toEqual(["创建", "查询", "退款"]);
});

import * as directory from "../../src/shared/directoryChange.js";
const apply = (project: ReturnType<typeof projectOne>, change: object) => {
  return directory.applyDirectoryChange(project, directory.DirectoryChangeSchema.parse(change));
};
it("reorders a block without moving the execution array, rejects a stale selection", () => {
  const { project, orders, workspace } = setup();
  const cmd = { kind: "order", parent: orders.id, type: "api", ids: [uuid(20)], before: uuid(80) };
  apply(project, cmd);
  expect(localRoot(workspace).children[0]!.children!.map((x) => x.label)).toEqual(["售后", "支付", "查询", "创建"]);
  expect(orders.apis.map((a) => a.contract.metadata.name)).toEqual(["创建", "查询"]);
  expect(() => apply(project, { ...cmd, ids: [uuid(60)] })).toThrow();
  apply(project, { ...cmd, ids: [uuid(80), uuid(20)], before: null });
  expect(localRoot(workspace).children[0]!.children!.map((x) => x.label)).toEqual(["售后", "支付", "创建", "查询"]);
});
it("moves a subtree once, retargets explicit suite entries and rejects cycles", () => {
  const { project, orders } = setup();
  project.suites = [
    {
      selection: {
        kind: "explicit",
        entries: [{ kind: "case", collectionId: orders.id, folderIds: [uuid(60)], apiId: uuid(70) }],
      },
    },
  ] as typeof project.suites;
  const cmd = {
    kind: "move",
    parent: orders.id,
    type: "folder",
    ids: [uuid(60)],
    target: [orders.id, uuid(60), uuid(30)].join("/"),
  };
  expect(() => apply(project, cmd)).toThrow("directory-cycle");
  apply(project, { ...cmd, target: uuid(50) });
  expect(project.collections[2]!.folders[0]?.apis[0]?.contract.id).toBe(uuid(70));
  expect(orders.folders.map((x) => x.id)).toEqual([uuid(10)]);
  expect(project.suites![0]).toMatchObject({
    selection: { entries: [{ collectionId: uuid(50), folderIds: [uuid(60)], apiId: uuid(70) }] },
  });
});
it("copies into a new identity, keeps the source and controls case inclusion", () => {
  const { project, orders } = setup();
  const cmd = {
    kind: "copy",
    parent: orders.id,
    type: "api",
    ids: [uuid(20)],
    target: orders.id,
    name: "查看",
    includeCases: true,
  };
  apply(project, cmd);
  const copy = orders.apis[2]!;
  expect(copy.contract.metadata.name).toBe("查看");
  expect(copy.contract.id).not.toBe(orders.apis[1]!.contract.id);
  expect(copy.cases[0]?.name).toBe("smoke");
  expect(copy.cases[0]?.id).not.toBe(orders.apis[1]!.cases[0]!.id);
  copy.contract.metadata.name = "变更";
  expect(orders.apis[1]!.contract.metadata.name).toBe("查询");
  apply(project, { ...cmd, includeCases: false });
  expect(orders.apis[3]?.cases.map((c) => c.name)).not.toContain("smoke");
});

import { createSession } from "../../src/main/session.js";
import { makeTempRoot, persistWorkspace } from "./helpers/contract-assets.js";
it("publishes one directory mutation, guards stale writers and removes old files on move", async () => {
  const { workspace, orders } = setup();
  const temp = await makeTempRoot();
  try {
    await persistWorkspace(temp.path, workspace);
    const session = createSession();
    await session.open(temp.path);
    const input = {
      root: session.root!,
      locator: localRoot(workspace).locator,
      revision: session.revision!,
      change: { kind: "move", type: "api", parent: orders.id, target: uuid(50), ids: [uuid(20)] },
    } as const;
    await session.directoryApply({ ...input, change: { ...input.change, ids: [uuid(20)] } });
    await expect(session.directoryApply({ ...input, change: { ...input.change, ids: [uuid(20)] } })).rejects.toThrow();
    const other = createSession();
    await other.open(temp.path);
    expect(other.readOnly).toBe(false);
    const project = projectOne(other.workspace!);
    expect(project.collections[2]!.apis[0]?.contract.metadata.name).toBe("查询");
    expect(project.collections[1]!.apis.map((x) => x.contract.metadata.name)).toEqual(["创建"]);
  } finally {
    await temp.dispose();
  }
});

it("saves edited copies once through the request draft path and preserves the original", async () => {
  const { workspace, orders } = setup();
  const temp = await makeTempRoot();
  try {
    await persistWorkspace(temp.path, workspace);
    const session = createSession();
    await session.open(temp.path);
    const project = projectOne(session.workspace!);
    const locator = localRoot(workspace).locator;
    const copy = directory.duplicateAsset(orders.apis[1]!, true);
    const request = { ...copy.contract.request, path: "/copied" };
    const input = {
      project: locator,
      targetParent: { ...locator, collectionId: orders.id },
      name: "copy",
      request,
      copy,
      sourceProjectRevision: createProjectSnapshot(project).definitionRevision,
      fields: [],
    };
    const result = await session.createApiFromRequestDraft(input);
    expect(result.detail.api.cases[0]?.name).toBe("smoke");
    expect(result.detail.api.contract.request.path).toBe("/copied");
    expect(result.detail.api.contract.id).toBe(copy.contract.id);
    await expect(session.createApiFromRequestDraft(input)).rejects.toThrow();
    const reopened = createSession();
    await reopened.open(temp.path);
    const saved = projectOne(reopened.workspace!).collections[1]!.apis;
    expect(saved.filter((a) => a.contract.metadata.name === "copy")).toHaveLength(1);
    expect(saved.find((a) => a.contract.id === orders.apis[1]!.contract.id)?.contract.request.path).not.toBe("/copied");
  } finally {
    await temp.dispose();
  }
});

import { IDS, projectTwo } from "./helpers/contract-assets.js";
it("requires explicit dependency copy, regenerates component ids and refuses credential binding", () => {
  const { workspace, orders, project } = setup(),
    target = projectTwo(workspace);
  project.components = projectOne(makeWorkspace()).components;
  const dst = target.collections[0]!;
  const cmd: directory.DirectoryChange = {
    kind: "copy",
    parent: orders.id,
    target: dst.id,
    ids: [uuid(20)],
    type: "api",
    name: "transfer",
    includeCases: false,
  };
  const request = orders.apis[1]!.contract.request;
  request.auth = { kind: "componentRef", componentId: IDS.auth, expectedKind: "auth" };
  expect(() => directory.applyDirectoryChange(structuredClone(target), cmd, project)).toThrow("directory-dependency");
  expect(() =>
    directory.applyDirectoryChange(structuredClone(target), { ...cmd, includeDependencies: true }, project),
  ).toThrow("directory-dependency");
  request.auth = { kind: "none" };
  request.headers = [{ kind: "componentRef", id: uuid(302), componentId: IDS.parameter, expectedKind: "parameter" }];
  expect(() => directory.applyDirectoryChange(structuredClone(target), cmd, project)).toThrow("directory-dependency");
  const value = { kind: "componentRef", expectedKind: "parameter", componentId: IDS.parameter };
  const source = orders.apis[1]!;
  source.contract.responses.push({
    kind: "inline",
    id: uuid(311),
    status: "200",
    description: "ok",
    headers: {},
    content: { "application/json": { examples: [{ kind: "inline", id: uuid(312), name: "example", value }] } },
  });
  const original = structuredClone(source);
  const saved = directory.applyDirectoryChange(
    target,
    { ...cmd, kind: "copy", type: "api", includeDependencies: true },
    project,
  );
  expect(source).toEqual(original);
  const cloned = dst.apis.find((a) => a.contract.id === saved.ids[0])!;
  const response = cloned.contract.responses[0]!;
  if (response.kind !== "inline") throw Error("expected inline");
  const example = response.content["application/json"]!.examples[0]!;
  expect(example).toMatchObject({ kind: "inline", value: { ...value, componentId: IDS.parameter } });
  if (example.kind === "inline") expect(example.value).not.toBe(value);
  const param = dst.apis.find((a) => a.contract.id === saved.ids[0])!.contract.request.headers[0]!;
  expect(param.kind).toBe("componentRef");
  if (param.kind === "componentRef") {
    expect(param.componentId).not.toBe(IDS.parameter);
    expect(target.components.some((c) => c.id === param.componentId)).toBe(true);
  }
});
import { displayCollections } from "../../src/shared/directoryOrder.js";
it("maps folder ranks to the new identities without reordering physical execution", () => {
  const { project, orders } = setup();
  const source = orders.folders[0]!;
  source.apis.push(makeApi(uuid(75), "撤销"));
  const parent = orders.id + "/" + source.id;
  apply(project, { kind: "order", type: "api", ids: [uuid(75)], parent, before: uuid(70) });
  const target = project.collections[2]!;
  apply(project, {
    kind: "copy",
    type: "folder",
    ids: [source.id],
    parent: orders.id,
    target: target.id,
    includeCases: true,
  });
  const copy = target.folders[0]!;
  expect(copy.apis.map((a) => a.contract.metadata.name)).toEqual(["退款", "撤销"]);
  expect(
    displayCollections(project)
      .find((c) => c.id === target.id)
      ?.folders[0]?.apis.map((a) => a.contract.metadata.name),
  ).toEqual(["撤销", "退款"]);
  expect(copy.apis[0]?.contract.id).not.toBe(uuid(70));
});

it("copies homonyms from multiple parents without losing the displayed order or accepting arbitrary identities", () => {
  const { project, orders } = setup();
  const child = orders.folders[0]!,
    dest = project.collections[2]!;
  const one = orders.apis[0]!,
    two = child.apis[0]!;
  two.contract.metadata.name = one.contract.metadata.name;
  const batch = {
    type: "api",
    parent: orders.id,
    target: dest.id,
    ids: [one.contract.id, two.contract.id],
    parents: [orders.id, orders.id + "/" + child.id],
  } as const;
  const before = structuredClone(project);
  expect(() =>
    directory.applyDirectoryChange(project, { ...batch, kind: "copy", includeCases: false, createdId: uuid(501) } as never),
  ).toThrow();
  expect(project).toEqual(before);
  const result = directory.applyDirectoryChange(project, {
    ...batch,
    ids: [...batch.ids],
    parents: [...batch.parents],
    kind: "copy",
    includeCases: false,
  } as directory.DirectoryChange);
  expect(result.ids).toHaveLength(2);
  expect(dest.apis.map((a) => a.contract.metadata.name)).toEqual(["创建 - 副本", "创建 - 副本 2"]);
  expect(orders).toEqual(before.collections[1]);
  two.contract.metadata.name = "other";
  const moved = directory.applyDirectoryChange(project, {
    ...batch,
    ids: [...batch.ids],
    parents: [...batch.parents],
    kind: "move",
  } as directory.DirectoryChange);
  expect(moved.ids).toEqual(batch.ids);
  expect(directory.directoryIds(project, dest.id, "api")).toEqual([...result.ids, ...batch.ids]);
  expect(child.apis).toHaveLength(0);
  expect(orders.apis).toHaveLength(1);
});

it("counts nested folders, including empty leaves, in a folder copy preview", () => {
  const { workspace, project } = setup();
  const entry = directoryEntries(localRoot(workspace), project.id).find(row => row.id === uuid(60))!;
  const summary = directoryPreview(project, project, [entry], project.collections[2]!.id, undefined, true, true, "Copy", zh => zh);
  expect(summary).toMatchObject({ folders: 2, apis: 1, cases: 1 });
});

it("shows inheritance differences while changing copy destination without exposing any values", async () => {
  const preview = await import("../../src/renderer/src/directoryPreview.js");
  const { project, orders } = setup();
  const destination = project.collections[2]!;
  destination.variables = { region: "hidden-value" };
  const say = (zh: string) => zh;
  expect(preview.copyImpact(project, uuid(80), orders.id, say)).toEqual([]);
  expect(preview.copyImpact(project, uuid(80), destination.id, say)).toEqual(["变量"]);
  expect(preview.copyImpact(project, uuid(82), destination.id, say)).toBeUndefined();
});

it("warns about used module variables missing at a new destination without disclosing their values", async () => {
  const { copyImpact } = await import("../../src/renderer/src/directoryPreview.js");
  const { project, workspace, orders } = setup();
  const target = project.collections[2]!, api = orders.apis[0]!, say = (zh: string) => zh;
  orders.variables = { scopeMark: "source-only", unused: "private" };
  api.contract.request.path = "/echo/{{scopeMark}}";
  const entries = directoryEntries(localRoot(workspace), project.id);
  const entry = entries.find(row => row.id === api.contract.id)!;
  const original = structuredClone(api);
  const changes = directoryPreview(project, project, [entry], target.id, undefined, true, false, "Copy", say).changed;
  expect(changes).toEqual(["变量", "目标模块未定义变量 · scopeMark"]);
  expect(copyImpact(project, api.contract.id, target.id, say)).toEqual(changes);
  expect(copyImpact(project, api.contract.id, orders.id, say)).toEqual([]);
  expect(api).toEqual(original);
  target.variables = { scopeMark: "target-only" };
  expect(copyImpact(project, api.contract.id, target.id, say)).toEqual(["变量"]);
  target.variables = {};
  project.variables = { scopeMark: "project-value" };
  expect(copyImpact(project, api.contract.id, target.id, say)).toEqual(["变量"]);
});

it("warns before copying between different global and environment parameters", async () => {
  const { inheritanceDiff, requireCopySource } = await import("../../src/renderer/src/directoryPreview.js");
  const { project, orders } = setup(),
    other = structuredClone(project);
  other.environments = projectOne(makeWorkspace()).environments;
  other.globals = { ...other.globals, headers: [{ key: "X-Other", value: "target-only", enabled: true }] };
  const changes = inheritanceDiff(project, other, [orders.id], orders.id, (zh) => zh);
  expect(changes).toContain("全局参数");
  expect(changes).toContain("环境变量");
  expect(changes.join("")).not.toContain("target-only");
  expect(() => requireCopySource(project.id, "4", { project, revision: "5" })).toThrow();
  expect(() => requireCopySource(project.id, "4", { project: { ...project, id: uuid(999) }, revision: "4" })).toThrow();
  expect(requireCopySource(project.id, "4", { project, revision: "4" })).toBe(project);
});

describe("directory selection after a confirmed write", () => {
  const receipt = { parent: "target", ids: ["first", "second"] };
  const rows = [
    { type: "folder", id: "first", parent: "target" },
    { type: "folder", id: "second", parent: "target" },
    { type: "api", id: "active", parent: "target/second/nested" },
    { type: "api", id: "outside", parent: "target/second-similar" },
    { type: "api", id: "first", parent: "target" },
    { type: "api", id: "second", parent: "target" },
  ] as const;
  it("reveals a previously active descendant, including the second subtree in a batch", () => {
    expect(directoryFocus(rows, "folder", receipt, "active")).toBe(rows[2]);
    expect(directoryFocus(rows, "folder", receipt, "outside")).toBe(rows[0]);
    expect(directoryFocus(rows, "folder", receipt)).toBe(rows[0]);
  });
  it("keeps an active endpoint in a moved batch and never selects an unrelated kind or stale parent", () => {
    expect(directoryFocus(rows, "api", receipt, "second")).toBe(rows[5]);
    expect(directoryFocus(rows, "api", receipt, "outside")).toBe(rows[4]);
    expect(directoryFocus(rows, "api", { ...receipt, parent: "other" }, "second")).toBeUndefined();
  });
});

it("distinguishes a regular module with the default name, including child targets", async () => {
  const { project, workspace } = setup();
  project.collections[2]!.name = "未分类";
  const mark = (name: string) => name + "（默认）";
  const saved = onlineSaveTargets(project, "默认", mark).map(row => row.label);
  expect(saved).toContain("未分类（默认） / 草稿");
  expect(saved.filter(name => name === "未分类")).toHaveLength(1);
  for (const root of [localRoot(workspace), await onlineRoot(project)]) {
    const targets = directoryEntries(root, project.id, mark).filter(e => e.type !== "api");
    expect(targets.map(e => e.title).sort()).toEqual([...saved].sort());
  }
  expect(places(project, mark).map(item => item.label).sort()).toEqual([...saved].sort());
});

it("rechecks editor drafts after reading online sync sources, including an empty result", async () => {
  let dirty = false;
  const read = async () => { dirty = true; return []; };
  const verify = () => { if (dirty) throw Error("directory-draft"); };
  await expect(checkMoveSources(["api-module"], read, verify)).rejects.toThrow("directory-draft");
  await expect(checkMoveSources(["x/nested","y"], async () => [{moduleId: "x"}], () => {})).rejects.toThrow("directory-sync-bound");
});

it("disambiguates duplicate legacy labels and literal default suffixes without changing targets", () => {
  const { project } = setup();
  const mark = (name: string) => name + "（默认）";
  project.collections[1]!.name = "未分类";
  for (const name of ["未分类（默认）", "未分类"]) {
    project.collections[2]!.name = name;
    const choices = onlineSaveTargets(project, "默认", mark);
    const targets = places(project, mark);
    expect(new Set(choices.map(item => item.label)).size).toBe(choices.length);
    expect(new Set(targets.map(item => item.label)).size).toBe(targets.length);
    expect(targets.map(item => item.label).sort()).toEqual(choices.map(item => item.label).sort());
    const before = new Map(targets.map(item => [item.value, item.label]));
    project.collections.reverse();
    expect(new Map(places(project, mark).map(item => [item.value, item.label]))).toEqual(before);
  }
});

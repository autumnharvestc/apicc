import { describe, it, expect } from "vitest";
import { ref, computed, nextTick } from "vue";
import { trail, useNavigation, type Place } from "../../../src/renderer/src/stores/navigation.js";
import { newWorkbenchPosition } from "../../../src/renderer/src/stores/workbenchPosition.js";

describe("project navigation", () => {
  it("updates presentation in place, bounds history and forks only on arrival", () => {
    const h = trail(3);
    const a: Place = { view: "wf", title: "orders", id: "flow" };
    h.observe(a); h.observe({ ...a, node: "a" }); h.observe({ ...a, node: "b" });
    expect(h.entries).toHaveLength(1);
    h.observe({ ...a, node: "b", report: "old" });
    h.observe({ view: "test", title: "orders", item: { caseId: "one", scope: "base" } });
    h.observe({ view: "test", title: "orders", item: { caseId: "one", scope: "env" } });
    expect(h.entries.map(e => e.report)).toEqual(["old", undefined, undefined]);
    h.index.value = 0;
    h.observe({ ...a, node: "b" });
    expect(h.entries).toHaveLength(3);
    h.observe({ view: "run", title: "records" });
    expect(h.entries.map(e => e.view)).toEqual(["wf", "run"]);
  });
  it("attaches a cross-project source to one visit across updates, revisits and truncation",()=>{
    const list=trail(3);
    const plan:Place={view:"test",pane:"stress",id:"P",title:"Plan"};
    list.observe({view:"run",title:"older"});
    list.observe(plan);
    const origin=list.anchor();
    list.observe({...plan,title:"renamed"});
    expect(origin()).toBe(1);
    list.observe({view:"api",title:"Request"});
    list.observe(plan);
    expect(list.index.value).toBe(2);
    expect(origin()).toBe(0);
    list.observe({view:"wf",title:"Other"});
    expect(origin()).toBe(-1);
    const replacement=list.anchor();
    list.index.value=1;
    list.observe({view:"wf",title:"Other"});
    expect(replacement()).toBe(-1);
  });
  it("isolates project tabs and ignores a late or failed destination", async () => {
    const first = newWorkbenchPosition(), second = newWorkbenchPosition();
    const owner = ref(first), current = ref<Place>({ view: "api", title: "one" });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let failed = 0;
    const nav = useNavigation(computed(() => owner.value), computed(() => current.value), async (_, valid) => {
      await gate; expect(typeof valid()).toBe("boolean"); return false;
    }, () => failed++);
    current.value = { view: "run", title: "two" }; await nextTick();
    const back = nav.go(0);
    owner.value = second; await nextTick();
    release(); await back;
    expect(failed).toBe(0); expect(nav.active.value.entries).toHaveLength(1);
    owner.value = first; await nextTick();
    await nav.go(0);
    expect(failed).toBe(1); expect(nav.active.value.index.value).toBe(1);
  });
});

it("distinguishes two call sites and the lifecycle entry for one workflow", async()=>{
  const { workflowUsages, suiteUsageIndex } = await import("../../../src/shared/workflowUsages.js");
  const rows=workflowUsages({
    workflows:[{id:"a",name:"parent",nodes:["n1","n2"].map(id=>({id,kind:"subflow",workflowId:"b",label:id}))}],
    suites:[{id:"s",name:"tests",selection:{kind:"explicit",entries:[{id:"entry",kind:"workflow",workflowId:"b"}]}}],
    stressPlans:[{id:"plan",name:"load",plan:{target:{kind:"case"},lifecycle:{setup:{workflowId:"b"}}}}]
  } as never,"b");
  expect(rows.find(r=>r.id==="a")?.sites.map(r=>r.node)).toEqual(["n1","n2"]);
  const site=rows.find(r=>r.id==="s")?.sites[0];
  expect(site?.entryId).toBe("entry");
  const draft=[{id:"other",kind:"workflow",workflowId:"b"},{id:"entry",kind:"workflow",workflowId:"b"}];
  expect(suiteUsageIndex(draft,site!.entryId!,"b")).toBe(1);
  expect(suiteUsageIndex(draft.slice(0,1),site!.entryId!,"b")).toBe(-1);
  expect(suiteUsageIndex(draft,site!.entryId!,"c")).toBe(-1);
  expect(rows.find(r=>r.id==="plan")?.sites[0]?.phase).toBe("setup");
});

it("distinguishes two handler references and locates the displayed parallel branch in the same node", async()=>{
  const { workflowUsages } = await import("../../../src/shared/workflowUsages.js");
  const rows = workflowUsages({workflows:[{id:"p",name:"parent",nodes:[{
    id:"main", kind:"parallel", branches:[{id:"one",workflowId:"other"},{id:"two",workflowId:"child"}],
    policy:{onError:{workflowId:"child"},finally:{workflowId:"child"}},
  }]}]} as never,"child");
  expect(rows[0]?.sites).toMatchObject([
    {node:"main",branch:"two",branchIndex:1},
    {node:"main",handler:"onError"},
    {node:"main",handler:"finally"},
  ]);
});

it("restores the reading layer only for the originating history entry and exchange",()=>{
  const h=trail();
  h.observe({view:"api",title:"request",id:"r"});
  h.observe({view:"api",title:"request",id:"r",debugReading:{id:"record",exchange:2,scroll:153}});
  h.observe({view:"api",title:"draft",id:"new"});
  expect(h.entries).toHaveLength(3);
  expect(h.entries[1]?.debugReading).toMatchObject({id:"record",exchange:2});
  expect(h.entries[2]?.debugReading).toBeUndefined();
});

it("remaps saved endpoint visits in place after a move, preserving history anchors and forward navigation", () => {
  const h = trail();
  const oldPath = "1/collections/a/apis/x/api.yaml";
  const newPath = "1/collections/a/folders/b/apis/x/api.yaml";
  h.observe({ view: "api", id: "other", title: "Y" });
  h.observe({ view: "api", id: oldPath, title: "X" });
  const visit = h.anchor();
  h.observe({ view: "test", id: oldPath, title: "Test" });
  h.index.value = 1;
  h.relocateApis(path => path === oldPath ? newPath : undefined);
  h.observe({ view: "api", id: newPath, title: "X" });
  expect(h.entries.map(p => p.id)).toEqual(["other", newPath, oldPath]);
  expect(visit()).toBe(1);
  expect(h.index.value).toBe(1);
});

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

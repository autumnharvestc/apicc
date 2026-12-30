import { shallowReactive } from "vue";
import type { SavedStressPlan, StressPlan } from "@apitern/core";
import type { WorkbenchPosition } from "./workbenchPosition.js";

interface PlanEdit {
  id:string;
  name:string;
  baseline?:SavedStressPlan;
  plan:StressPlan;
  invalid:boolean;
  error:string;
  copy:boolean;
  autoFill:string;
  pane:"configuration"|"settings"|"report";
}
// Lifetime follows the tab and authenticated owner. Never retain authorizations or execution receipts here.
const edits = new WeakMap<WorkbenchPosition,Map<string,PlanEdit>>();
export function planEdits(owner:WorkbenchPosition) {
  let list = edits.get(owner);
  if (!list) {
    list=shallowReactive(new Map<string,PlanEdit>());
    edits.set(owner,list);
  }
  return list;
}
export function hasOnlinePlanEdits(owner?:WorkbenchPosition) {
  return !!owner && [...planEdits(owner).values()].some(item=>!item.autoFill);
}

import { reactive, toRaw } from "vue";
import type { DebugResult } from "@apitern/core";
import type { ExampleTarget } from "./responseExamples.js";

export interface ActualResponse {
  result: DebugResult;
  exchange: DebugResult["exchanges"][number];
  target: ExampleTarget;
  stale?: boolean;
}

export { responseDefinition, responseSummary } from "../../../shared/responseSummary.js";

export function availableStatus(used: readonly string[]): string | undefined {
  const taken = new Set(used);
  for (let i = 0; i < 500; i++) {
    const status = String(100 + (i + 100) % 500);
    if (!taken.has(status)) return status;
  }
  return ["default", "2XX", "4XX", "5XX", "1XX", "3XX"].find(status => !taken.has(status));
}

export function ownerSegment(value: string) {
  return encodeURIComponent(value).replace(/\./g, "%2E");
}

export function mediaIdentity(value: string) {
  return value.split(";")[0]!.trim().toLowerCase();
}

export function validMediaType(value: string) {
  return /^[A-Za-z0-9!#$%&'*+.^_`|~-]+\/[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(value);
}

type Pane = "body" | "headers" | "examples";
function newView(context: string) {
  return reactive({
    context, selected: "",
    panes: new Map<string, Pane>(), selectedMedia: new Map<string, string>(), selectedExamples: new Map<string, string>(),
    newMedia: new Map<string, string>(), mediaErrors: new Map<string, string>(),
  });
}
// A view can unmount when leaving the contract tab. Its state lives only as long
// as the actual response drafts, never a bare ID that a different owner can reuse.
const views = new WeakMap<object, ReturnType<typeof newView>>();
export function responseView(responses: object, contextKey?: string, scope?: string) {
  const owner = toRaw(responses);
  const context = JSON.stringify([contextKey, scope]);
  let state = views.get(owner);
  if (!state || state.context !== context) {
    state = newView(context);
    views.set(owner, state);
  }
  return state;
}

/** Find a JSON value by the validator's bracket path without reformatting the input.
 * If the required property is missing, focus its nearest existing container. */
export function exampleRange(text: string, path: string) {
  let hit = {start: 0, end: 0};
  const tokens = text.matchAll(/"(?:\\.|[^"\\])*"|[{}\[\]:,]|[^\s,{}\[\]:]+/g);
  function next() { return tokens.next().value as RegExpExecArray | undefined; }
  function visit(at: string, token?: RegExpExecArray): boolean {
    if (!token) return false;
    const value = token[0];
    if (at === path || path.startsWith(at + "[")) {
      hit = {start: token.index, end: token.index + value.length};
      if (at === path) return true;
    }
    if (value !== "[" && value !== "{") return false;
    let i = 0, child = next();
    while (child && child[0] !== "]" && child[0] !== "}") {
      let key = String(i++);
      if (value === "{") {
        key = JSON.stringify(JSON.parse(child[0]));
        next(); // colon
        child = next();
      }
      if (visit(at + "[" + key + "]", child)) return true;
      child = next();
      if (child?.[0] === ",") child = next();
    }
    return false;
  }
  visit("$", next());
  return hit;
}

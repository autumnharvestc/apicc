import {reactive} from "vue";
import {projectSessionKey} from "../stores/localIdentity.js";
import type {ProjectLocator} from "../../../shared/locations.js";

// Only local invalidation counters. Neither secrets nor their digests enter run versions.
const revisions=reactive(new Map<string,number>());
export function invalidatePrivateInputs(key:string){
  revisions.set(key,(revisions.get(key)??0)+1);
}
export function privateRevision(session?:{root:string;locator:ProjectLocator}|null){
  return session ? revisions.get(projectSessionKey(session.root,session.locator))??0 : 0;
}

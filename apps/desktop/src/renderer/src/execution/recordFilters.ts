import type { WorkbenchPosition } from "../stores/workbenchPosition.js";
export type RecordFacet = { kind:string; location:string; state:string; verdict:string; time?:string | number };
export function timestamp(time: RecordFacet["time"]) {
  const ms = typeof time === "number" ? time : Date.parse(time ?? "");
  return Number.isFinite(ms) && Math.abs(ms)<=8640000000000000 ? ms : -Infinity;
}
export function matchesRecord(p:WorkbenchPosition, row:RecordFacet, fields:(string|undefined)[]) {
  if (p.recordKind && p.recordKind !== row.kind || p.recordLocation && p.recordLocation !== row.location ||
      p.recordFilter && ![row.state,row.verdict].includes(p.recordFilter)) return false;
  if (p.recordFrom || p.recordTo) {
    const ms = timestamp(row.time);
    if (!Number.isFinite(ms)) return false;
    const date = new Date(ms).toISOString().slice(0,10);
    if (p.recordFrom && date < p.recordFrom || p.recordTo && date > p.recordTo) return false;
  }
  const text = [...fields,row.kind,row.location,row.state,row.verdict].join(" ").toLocaleLowerCase();
  return p.recordQuery.trim().toLocaleLowerCase().split(/\s+/).every(word=>text.includes(word));
}
export function clearRecordFilters(p:WorkbenchPosition) {
  Object.assign(p,{recordFilter:"",recordLocation:"",recordKind:"",recordQuery:"",recordFrom:"",recordTo:""});
}

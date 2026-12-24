import {z} from "zod";


const obj=z.record(z.string(),z.unknown());
export const outputSchema=z.object({
  schemaVersion:z.literal(1),
  source:z.object({kind:z.enum(["online","local"]),bindingId:z.string()}).passthrough().nullable(),
  data:obj,revision:z.string().optional(),
  completeness:z.object({complete:z.boolean(),pageComplete:z.boolean(),sourceComplete:z.boolean(),
    evidenceComplete:z.boolean().optional(),nextCursor:z.string().optional()}).optional(),
  limitations:z.array(z.string()).optional(),
});
const fields=["name","apiName","method","path","kind","projectId","workspaceId","groupId","projectRef","assetRef","targetRef","id",
  "status","runId","state","reportState","startedAt","finishedAt","passed","failed","reportId","entryId","nodeId","durationMs","retentionUntil",
  "ticketId","intentId","proposalId","confirmation","revision","scope","executionFact","reasonCode","section","code"] as const;
function brief(item:unknown) {
  if(!item || typeof item!=="object") return "";
  const row=item as Record<string,unknown>;
  return fields.filter(key=>["boolean","string","number"].includes(typeof row[key]))
    .map(key=>key+"="+String(row[key]).replace(/[\u0000-\u001f]/g," ")).join(" · ");
}
// Both representations derive exclusively from the caller's already sanitised business result.
export function textDetail(data:Record<string,unknown>){
  const lines=[brief(data)];
  if(Array.isArray(data.items)) for(const item of data.items) lines.push(brief(item));
  const clean=(v:unknown)=>typeof v==="string"?v.replace(/[\u0000-\u001f]/g," "):"";
  if(Array.isArray(data.changes)) for(const change of data.changes) {
    if(!change||typeof change!=="object") continue;
    lines.push([clean(change.kind),clean(change.action),clean(change.id)].filter(Boolean).join(" · "));
    if(Array.isArray(change.fields)) for(const field of change.fields) {
      if(!field||typeof field!=="object") continue;
      lines.push("  "+clean(field.field)+"   "+(clean(field.before)||"—")+" → "+(clean(field.after)||"—"));
    }
    for(const [key,label] of [["dependencies","依赖"],["impacts","影响"]] as const) {
      if(Array.isArray(change[key])&&change[key].length) lines.push("  "+label+"   "+change[key].map(clean).join(" · "));
    }
  }
  if(data.nextCursor) lines.push("下一页 cursor="+data.nextCursor);
  return lines.filter(Boolean).join("\n");
}

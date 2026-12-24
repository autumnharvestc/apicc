import {createHash} from "node:crypto";
import {createPager,pageLimit} from "../mcp/pagination.js";
import type {McpPage,McpPageResult} from "../mcp/source.js";

// Stateless continuation is for CLI processes only. Every read still checks current authority.
function cursor(key:string,offset:number) {
  return "page:"+offset+":"+createHash("sha256").update(JSON.stringify([key,offset])).digest("base64url");
}
function position(key:string,page:McpPage) {
  if(page.cursor===undefined) return 0;
  const offset=Number(page.cursor.split(":")[1]);
  if (!Number.isSafeInteger(offset)||offset<1||cursor(key,offset)!==page.cursor) throw new Error("invalid-cursor");
  return offset;
}
export const cliPager:Pick<ReturnType<typeof createPager>,"page"> = {
  page<T>(items:Iterable<T>,page:McpPage,key:string) {
    const limit=pageLimit(page);
    const start=position(key,page);
    const rows:T[]=[];
    let index=0;
    for(const item of items) {
      if (index++<start) continue;
      if (rows.length===limit) return {items:rows,nextCursor:cursor(key,index-1)};
      rows.push(item);
    }
    if(start && !rows.length) throw new Error("invalid-cursor");
    return {items:rows};
  }
};

// A source cursor is valid in one connection. Rebuild it from verified page identities,
// so a changed collection cannot silently skip a run between separate invocations.
export async function resumeRuns<T extends {runId:string}>(key:string, page:McpPage,
    list:(p:McpPage)=>Promise<McpPageResult<T>>):Promise<McpPageResult<T>> {
  const limit=pageLimit(page);
  const [kind,depthText]=page.cursor?.split(":")??["runs","0"];
  const depth=Number(depthText);
  if(kind!=="runs" || !Number.isInteger(depth) || depth<0 || depth>10000 || (page.cursor!==undefined && depth===0))
    throw new Error("invalid-cursor");
  const scope=createHash("sha256").update(key).digest("base64url");
  if(page.cursor && !page.cursor.startsWith("runs:"+depth+":"+scope+":")) throw new Error("invalid-cursor");
  const hash=createHash("sha256");
  let next:string|undefined;
  for(let i=0;i<=depth;i++) {
    if(i===depth && depth>0 && (!next || page.cursor!=="runs:"+i+":"+scope+":"+hash.copy().digest("base64url"))) throw new Error("invalid-cursor");
    const {nextCursor, ...result}=await list({limit,cursor:next});
    hash.update(JSON.stringify(result.items.map(r=>r.runId)));
    if(i===depth) return {...result,...(nextCursor?{nextCursor:"runs:"+(i+1)+":"+scope+":"+hash.digest("base64url")}:{})};
    if(!nextCursor) throw new Error("invalid-cursor");
    next=nextCursor;
  }
  throw new Error("invalid-cursor");
}

import {z} from "zod";
import type {AdminClient} from "./client.js";
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const action=z.enum(["publish","approve","withdraw","deploy","remove"]);
export const protocolReviewSchema=z.object({
  revision:z.number().int().nonnegative(),
  items:z.array(z.object({digest,payload:z.string().max(32768),source:z.string(),allowOffline:z.boolean(),
    status:z.enum(["pending","approved","withdrawn"]),agents:z.array(z.string())}).strict()).max(128),
  events:z.array(z.object({digest,actor:z.string(),agent:z.string(),at:z.string(),action}).strict()).max(40),
}).strict();
export const protocolDescription=z.object({
  id:z.string(),name:z.string(),version:z.string(),format:z.literal("apicc-rpc-v1"),operations:z.array(z.string()),
  fields:z.array(z.object({id:z.string(),name:z.string(),required:z.boolean(),kind:z.enum(["token","choice","integer"]),options:z.array(z.string()).optional()}).strict()),
}).strict();
export type ProtocolView=z.infer<typeof protocolReviewSchema>;
export type ProtocolReviewAction=z.infer<typeof action>;
export function protocolReview(client:AdminClient) {
  return async (workspace:string,project:string,body?:Record<string,unknown>):Promise<ProtocolView>=>{
    const path="/workspaces/"+encodeURIComponent(workspace)+"/projects/"+encodeURIComponent(project)+"/protocols/manage";
    return await client.request({method:body?"POST":"GET",path,body,schema:protocolReviewSchema}) as ProtocolView;
  };
}

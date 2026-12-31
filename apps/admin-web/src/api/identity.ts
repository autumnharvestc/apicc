import { z } from "zod";
import type { AdminClient } from "./client.js";

const redirect = z.object({ url: z.string().url() });
export async function identityRedirect(client: AdminClient, action: "start" | "link" | "logout", body?: unknown, provider?:string) {
  const result = await client.request({method:"POST",path:"/auth/oidc/"+action,query:provider?{provider}:undefined,anonymous:action==="start",body,schema:redirect}) as z.infer<typeof redirect>;
  const url = new URL(result.url);
  if (url.username || url.password || (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1"))) {
    throw new Error("Invalid identity endpoint");
  }
  if (action !== "logout") sessionStorage.setItem("apicc.oidc.pending","1");
  return url.href;
}

export const activationSchema = z.object({code:z.string(),expiresAt:z.string()});
export type Activation = z.infer<typeof activationSchema>;
export const devicesSchema = z.array(z.object({
  sessionId:z.string(), method:z.string(),device:z.string(),
  accessExpiresAt:z.string().optional(),remember:z.boolean().optional(),
  serverTime:z.string().optional(),idleMinutes:z.number().int().positive().optional(),
  providerLogout:z.boolean().nullish(),createdAt:z.string(),lastUsedAt:z.string(),expiresAt:z.string(),active:z.boolean(),current:z.boolean(),
}));
export type Devices = z.infer<typeof devicesSchema>;
export const mappingsSchema = z.array(z.object({
  group:z.string(),workspace:z.coerce.string(),role:z.string(),projects:z.array(z.coerce.string()),capabilities:z.array(z.string()),
}));
export type Mappings = z.infer<typeof mappingsSchema>;

export function identityTime(raw: string, locale: string) {
  return new Intl.DateTimeFormat(locale,{year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",
    second:"2-digit",fractionalSecondDigits:3,timeZoneName:"short",hourCycle:"h23"}).format(new Date(raw));
}

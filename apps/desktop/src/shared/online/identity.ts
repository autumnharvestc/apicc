import { z } from "zod";
import { OnlineBaseUrlSchema, OnlineNewPasswordSchema } from "./contract.js";

const owner = z.object({baseUrl:OnlineBaseUrlSchema,userId:z.string().min(1)});
export const OnlineIdentitySchema=z.discriminatedUnion("action",[
  z.object({action:z.literal("cancel")}).strict(),
  z.object({action:z.literal("forgot"),baseUrl:OnlineBaseUrlSchema,username:z.string().min(1).max(32)}).strict(),
  owner.extend({action:z.literal("enroll"),username:z.string().min(1),password:z.string().min(1),otp:z.string().regex(/^[0-9]{6}$/).optional()}).strict(),
  owner.extend({action:z.literal("confirm"),attemptId:z.string().regex(/^[a-f0-9]{64}$/),code:z.string().regex(/^[0-9]{6}$/)}).strict(),
  owner.extend({action:z.literal("abandon"),attemptId:z.string().regex(/^[a-f0-9]{64}$/)}).strict(),
  owner.extend({action:z.literal("pending")}).strict(),
  z.object({action:z.literal("change"),otp:z.string().regex(/^[0-9]{6}$/).optional(),baseUrl:OnlineBaseUrlSchema,username:z.string().min(1),
    password:z.string().min(1),newPassword:OnlineNewPasswordSchema}).strict(),
  z.object({action:z.literal("activate"),baseUrl:OnlineBaseUrlSchema,code:z.string().regex(/^[A-Za-z0-9_-]{32,128}$/),
    newPassword:OnlineNewPasswordSchema}).strict(),
  owner.extend({action:z.literal("activity")}).strict(),
  owner.extend({action:z.literal("devices")}).strict(),
  owner.extend({action:z.literal("revoke"),sessionId:z.string().uuid()}).strict(),
  owner.extend({action:z.literal("all")}).strict(),
  owner.extend({action:z.literal("provider")}).strict(),
]);
export type OnlineIdentityInput=z.infer<typeof OnlineIdentitySchema>;
export const OnlineDevicesSchema=z.array(z.object({
  sessionId:z.string().uuid(),device:z.enum(["web","desktop"]),method:z.enum(["password","oidc","emergency"]),
  serverTime:z.string().optional(),idleMinutes:z.number().int().positive().optional(),
  providerLogout:z.boolean().nullish(),createdAt:z.string(),lastUsedAt:z.string(),expiresAt:z.string(),current:z.boolean(),active:z.boolean(),
}));
export type OnlineDevices=z.infer<typeof OnlineDevicesSchema>;

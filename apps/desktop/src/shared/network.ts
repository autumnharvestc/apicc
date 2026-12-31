import type { NetworkConfiguration, SecretRef } from "@apitern/core/schema";
import { NetworkConfigurationSchema, SecretRefSchema } from "@apitern/core/schema";
import { z } from "zod";
import { ProjectLocatorSchema } from "./locations.js";

const SecretStatusSchema = z.enum(["available", "missing", "unavailable"]);

export const NetworkProfilesGetInputSchema = ProjectLocatorSchema;
export const NetworkProfilesSaveInputSchema = z.object({
  locator: ProjectLocatorSchema,
  revision: z.string().min(1),
  configuration: NetworkConfigurationSchema,
}).strict();
export const NetworkSecretImportInputSchema = z.object({
  locator: ProjectLocatorSchema,
  ref: SecretRefSchema,
  locale: z.enum(["zh-CN", "en"]).optional(),
}).strict();

export const NetworkProfilesResultSchema = z.object({
  revision: z.string().min(1),
  configuration: NetworkConfigurationSchema,
  environments: z.array(z.object({ id: z.string().min(1), name: z.string().min(1) }).strict()),
  syncReferences: z.array(z.object({ profileId:z.string(), name:z.string() }).strict()).optional(),
  secretStatuses: z.array(z.object({ ref: SecretRefSchema, status: SecretStatusSchema }).strict()),
}).strict();
export const NetworkProfilesSaveResultSchema = z.object({ revision: z.string().min(1) }).strict();
export const NetworkSecretImportResultSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("saved"), status: SecretStatusSchema }).strict(),
  z.object({ outcome: z.literal("cancelled") }).strict(),
  z.object({ outcome: z.literal("failed"), message: z.string().min(1) }).strict(),
]);

export type NetworkProfilesGetInput = z.infer<typeof NetworkProfilesGetInputSchema>;
export type NetworkProfilesSaveInput = z.infer<typeof NetworkProfilesSaveInputSchema>;
export type NetworkSecretImportInput = z.infer<typeof NetworkSecretImportInputSchema>;
/** Only a closed classification crosses IPC. Never serialize an Error, a path or a credential. */
export type NetworkCheckResult =
  | { ok: true }
  | { ok: false; issue: "environment" | "selection" | "targetCertificate" | "proxyCertificate"
      | "targetKey" | "proxyKey" | "proxyPassword" | "configuration" | "destination" };

/** Compare by credential and endpoint, even when advanced editing reorders or renames profiles. */
export function movesNetworkCredential(previous: NetworkConfiguration, next: NetworkConfiguration): boolean {
  const endpoints = (config: NetworkConfiguration) => {
    const byRef = new Map<string,Set<string>>();
    function add(ref: SecretRef | undefined, destination: string) {
      if (!ref) return;
      const locations = byRef.get(ref.id) ?? new Set<string>();
      locations.add(destination);
      byRef.set(ref.id, locations);
    }
    for (const profile of config.profiles) {
      if (profile.kind === "proxy") {
        const endpoint = "proxy:" + new URL(profile.proxyUrl).origin;
        add(profile.passwordRef,endpoint);
        add(profile.proxyTLS?.clientPrivateKeyRef,endpoint);
        add(profile.proxyTLS?.clientKeyPassphraseRef,endpoint);
      }
      for (const {origin,tls} of profile.targetTlsBindings) {
        add(tls.clientPrivateKeyRef,"target:" + origin);
        add(tls.clientKeyPassphraseRef,"target:" + origin);
      }
    }
    return byRef;
  };
  const bound = endpoints(previous);
  for (const [id, destinations] of endpoints(next)) {
    const allowed = bound.get(id);
    if (allowed && [...destinations].some(endpoint => !allowed.has(endpoint))) return true;
  }
  return false;
}

export type NetworkProfilesResult = z.infer<typeof NetworkProfilesResultSchema>;
export type NetworkProfilesSaveResult = z.infer<typeof NetworkProfilesSaveResultSchema>;
export type NetworkSecretImportResult = z.infer<typeof NetworkSecretImportResultSchema>;
export type { NetworkConfiguration, SecretRef };

import { z } from "zod";

const token = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._~-]{0,95}$/);
const fieldId = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
const name = z.string().min(1).max(80).regex(/^[^\u0000-\u001f\u007f<>]+$/);
const identity = {
  id: z.string().regex(/^[a-z][a-z0-9-]{0,30}\.[a-z][a-z0-9-]{0,30}$/),
  version: z.string().regex(/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/),
};
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const EnterpriseProtocolSchema = z.object({
  ...identity, digest, operation: token, parameters: z.record(fieldId, token),
}).strict();
export type EnterpriseProtocol = z.infer<typeof EnterpriseProtocolSchema>;

// A release describes an RPC dialect over the existing HTTP transport. No package
// can supply an endpoint, header name, executable, script or authentication material.
const field = z.object({
  id: fieldId, name, required: z.boolean(), kind: z.enum(["token", "integer", "choice"]),
  options: z.array(token).min(1).max(32).optional(),
}).strict().refine(f => (f.kind === "choice") === !!f.options && (!f.options || new Set(f.options).size === f.options.length));
export const ProtocolManifestSchema = z.object({
  ...identity, name, format: z.literal("apicc-rpc-v1"),
  operations: z.array(token).min(1).max(32), fields: z.array(field).max(16),
}).strict().refine(p => new Set(p.operations).size === p.operations.length &&
  new Set(p.fields.map(f => f.id)).size === p.fields.length);
export type ProtocolManifest = z.infer<typeof ProtocolManifestSchema>;
export const ProtocolReleaseSchema = z.object({ digest, payload: z.string().min(1).max(32768) }).strict();
export type ProtocolRelease = z.infer<typeof ProtocolReleaseSchema>;
export type InstalledProtocol = ProtocolManifest & { digest: string };

export function protocolHeaders(binding: EnterpriseProtocol, approved?: InstalledProtocol): Record<string, string> {
  const valid = EnterpriseProtocolSchema.safeParse(binding);
  if (!valid.success) throw new Error("企业协议定义或参数无效");
  if (!approved || approved.id !== binding.id || approved.version !== binding.version || approved.digest !== binding.digest)
    throw new Error("企业协议未安装、版本不符或未经授权，不能发送");
  const { operation, parameters } = valid.data;
  if (!approved.operations.includes(operation)) throw new Error("企业协议不支持所选操作");
  if (Object.keys(parameters).some(key => !approved.fields.some(f => f.id === key))) throw new Error("存在未知的企业协议参数");
  const headers: Record<string, string> = { "X-APICC-Protocol": approved.id + "@" + approved.version, "X-APICC-Operation": operation };
  for (const f of approved.fields) {
    const value = Object.hasOwn(parameters, f.id) ? parameters[f.id] : undefined;
    if (value === undefined && !f.required) continue;
    if (!value || (f.kind === "choice" && !f.options!.includes(value)) || (f.kind === "integer" && !/^(0|[1-9]\d{0,8})$/.test(value)))
      throw new Error("企业协议参数无效或缺失 " + f.id);
    headers["X-APICC-Field-" + f.id] = value;
  }
  return headers;
}

import { selectCredentialRequests, parseProtocolRelease, protocolHeaders, type ProtocolRelease, type EnterpriseProtocol } from "@apitern/core";
import type { PreparedExecution } from "./prepare.js";

export function requiredProtocols(prepared: PreparedExecution): EnterpriseProtocol[] {
  const selected = selectCredentialRequests(prepared.snapshot, prepared.selections).flatMap(({request}) =>
    request.protocol === "http" && request.enterprise ? [request.enterprise] : []);
  if(selected.length && prepared.target.kind==="stress")throw new Error("enterprise-protocol-stress-unsupported");
  return selected;
}

/** Recheck actual fixed selections, package bytes, version and parameters before any transport starts. */
export function selectedProtocolReleases(prepared: PreparedExecution, releases:readonly ProtocolRelease[]=[]): ProtocolRelease[] {
  const required = requiredProtocols(prepared);
  const selected = new Map<string,ProtocolRelease>();
  for (const binding of required) {
    const release = releases.find(item=>item.digest===binding.digest);
    if(!release) throw new Error("enterprise-protocol-not-authorized");
    protocolHeaders(binding,parseProtocolRelease(release));
    selected.set(binding.digest,release);
  }
  return [...selected.values()];
}

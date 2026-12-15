import { types } from "node:util";
import type { ScriptContext, ScriptEngine } from "../plugin/types.js";
import type { ConsoleEntry, ConsoleRecord } from "./consoleModel.js";

type Level = ConsoleEntry["level"];
type Source = NonNullable<ConsoleEntry["source"]>;
type Code = NonNullable<ConsoleEntry["code"]>;
type Boundary = { redactText(value: string): string; businessUnavailable?: boolean };
const maxMessage = 8192;
const maxBytes = 32 * 1024;
const maxEntries = 100;
const sensitiveName = /(?:password|passwd|token|secret|cookie|authorization|api[-_]?key|private[-_]?key|credential|session[-_]?id)/i;
const hidden = "[REDACTED]";

// Never call toJSON, custom inspect, accessors or Proxy traps from outside the script timeout.
// Reject rather than slicing a raw value: even a prefix could be part of a late credential marker.
function format(args: unknown[]): string {
  let remaining = maxMessage, nodes = 80;
  const seen = new WeakSet<object>();
  const charge = (text: string) => {
    if (text.length > remaining || (remaining -= Buffer.byteLength(text)) < 0) throw new RangeError();
    return text;
  };
  function show(value: unknown, depth: number): string {
    if (--nodes < 0) throw new RangeError();
    if (value == null || typeof value !== "object") {
      if (typeof value === "function") return "[Function]";
      if (typeof value === "bigint") return charge(String(value) + "n");
      return charge(String(value));
    }
    if (types.isProxy(value)) return "[Proxy]";
    if (seen.has(value)) return "[Circular]";
    if (depth > 4) return "[…]";
    seen.add(value);
    const parts: string[] = [];
    const array = Array.isArray(value);
    if (types.isNativeError(value)) {
      const message = Object.getOwnPropertyDescriptor(value, "message")?.value;
      return typeof message === "string" ? charge(message) : "[Error]";
    }
    for (const key in value) {
      if (!Object.hasOwn(value, key)) continue;
      if (parts.length >= 40) throw new RangeError();
      const field = Object.getOwnPropertyDescriptor(value, key);
      const text = sensitiveName.test(key) ? hidden : field && "value" in field ? show(field.value, depth + 1) : "[Getter]";
      parts.push(array ? text : charge(key) + ": " + text);
    }
    seen.delete(value);
    return array ? "[" + parts.join(", ") + "]" : "{" + parts.join(", ") + "}";
  }
  return args.map((value, i) => {
    const label = args[i - 1];
    return typeof label === "string" && sensitiveName.test(label) ? hidden : show(value, 0);
  }).join(" ");
}

export function sanitizeConsoleMessage(message: string, boundary: Boundary): string {
  if (boundary.businessUnavailable) return hidden;
  return scriptDiagnostic(boundary.redactText(message));
}

export function scriptDiagnostic(safe: string): string {
  // Free text can also contain inline secrets that have no credential binding.
  if (/(?:password|passwd|token|secret|cookie|authorization|api[-_]?key|private[-_]?key|credential|session[-_]?id)["']?\s*[:=]\s*(?!\s*\[REDACTED\])\S|(?:Bearer|Basic)\s+\S|-----BEGIN .*PRIVATE KEY/i.test(safe)) return hidden;
  return safe;
}

export function createExecutionConsole() {
  const entries: ConsoleEntry[] = [];
  let omitted = 0, bytes = 0, failed = false;
  let rowIndex: number | undefined;
  let scope: ConsoleEntry["scope"];
  const full = () => entries.length >= maxEntries - 1 || bytes >= maxBytes - maxMessage;
  function write(source: Source, level: Level, message: string, code?: Code) {
    // Reserve the last slot for an exception even after a noisy loop.
    if (entries.length >= maxEntries || (full() && code !== "script-failed")) { omitted++; return; }
    const oversize = message.length > maxMessage || Buffer.byteLength(message) > maxMessage;
    if (oversize) { if (code !== "script-failed") code = "too-large"; message = ""; }
    bytes += Buffer.byteLength(message);
    entries.push({ ...(scope && { scope }), at: new Date().toISOString(), source, level, message,
      ...(code && { code }), ...(rowIndex !== undefined && { rowIndex }), ...((oversize || code === "too-large") && { truncated: true }) });
  }
  function script(engine: ScriptEngine, code: string, ctx: ScriptContext, phase: "pre" | "post", owner?: ConsoleEntry["scope"]) {
    scope = owner;
    write(phase, "info", "", "script-start");
    let active = true;
    try {
      engine.run(code, { ...ctx, log(level, args) {
        if (!active) return;
        if (full()) { omitted++; return; }
        try { write(phase, level, format(args)); }
        catch (error) {
          if (error instanceof RangeError) write(phase, level, "", "too-large");
          else { failed = true; write(phase, "warn", "", "unavailable"); }
        }
      } });
    } catch (error) {
      const message = types.isNativeError(error) ? Object.getOwnPropertyDescriptor(error, "message")?.value : error;
      write(phase, "error", typeof message === "string" ? message : "", "script-failed");
      throw error;
    } finally { active = false; scope = undefined; }
  }
  return {
    script, write,
    setRow(index?: number) { rowIndex = index; },
    snapshot: () => ({ console: entries, consoleStatus: failed ? "failed" as const : "captured" as const, consoleOmitted: omitted }),
  };
}
export type ExecutionConsole = ReturnType<typeof createExecutionConsole>;

/** Apply the complete run's credential and Cookie boundary before truncating or crossing IPC. */
export function projectConsole(record: ConsoleRecord, boundary: Boundary, valueBytes = 4096, limit = maxBytes): ConsoleRecord {
  const entries: ConsoleEntry[] = [];
  let omitted = record.consoleOmitted ?? 0;
  let remaining = Math.min(limit, maxBytes);
  for (const raw of record.console) {
    const safe = sanitizeConsoleMessage(raw.message, boundary);
    let message = "", used = 0;
    for (const char of safe) {
      const size = Buffer.byteLength(char);
      if (used + size > Math.min(valueBytes, 4096)) break;
      message += char; used += size;
    }
    const entry = { ...raw, message, ...(safe !== message && { truncated: true }) };
    const size = Buffer.byteLength(JSON.stringify(entry)) + 1;
    if (entry.code === "script-failed") {
      // Evict earlier chatter before omitting the failure. Preserve chronological order.
      if (size > Math.min(limit, maxBytes)) { entry.message = ""; entry.truncated = true; }
      const failureSize = Buffer.byteLength(JSON.stringify(entry)) + 1;
      while (entries.length && failureSize > remaining) {
        remaining += Buffer.byteLength(JSON.stringify(entries.pop())) + 1;
        omitted++;
      }
    }
    const charge = Buffer.byteLength(JSON.stringify(entry)) + 1;
    if (charge > remaining) { omitted++; continue; }
    remaining -= charge;
    entries.push(entry);
  }
  return { console: entries, consoleStatus: record.consoleStatus, ...(omitted && { consoleOmitted: omitted }) };
}

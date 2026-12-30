import type { ParameterBinding } from "@apitern/core";

type Inline = Extract<ParameterBinding, { kind: "inline" }>;
type Row = { name: string; value: string; binding?: Inline };
export type ParameterBatch = { source: ParameterBinding[]; rows: Row[]; removed: Inline[]; retained: number; added: number };

// Only edit bindings that can be represented losslessly on one line.
function editable(list: ParameterBinding[], header: boolean) {
  return list.filter((item): item is Inline => item.kind === "inline" && item.enabled
    && !!item.name.trim() && !item.name.includes(header ? ":" : "=")
    && !/[\r\n]/.test(item.name) && !/[\r\n]/.test(item.value ?? ""));
}

export function parameterText(list: ParameterBinding[], header: boolean) {
  return editable(list, header).map(item => item.name + (header ? ": " : "=") + (item.value ?? "")).join("\n");
}

export function planParameterBatch(list: ParameterBinding[], header: boolean, text: string): ParameterBatch | { errorLine: number } {
  const rows: Row[] = [];
  const counts = new Map<string, number>();
  for (const [index, line] of text.split(/\r\n?|\n/).entries()) {
    if (!line.trim()) continue;
    const at = line.indexOf(header ? ":" : "=");
    const name = line.slice(0, at);
    if (at < 1 || !name.trim()) return { errorLine: index + 1 };
    const offset = header && line[at + 1] === " " ? 2 : 1;
    rows.push({ name, value: line.slice(at + offset) });
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const current = editable(list, header);
  const byName = new Map<string, Inline[]>();
  for (const item of current) {
    const entries = byName.get(item.name) ?? [];
    entries.push(item);
    byName.set(item.name, entries);
  }
  // Match repeated keys by occurrence. If the count changes, reserve unchanged
  // values first so surviving rows keep their own ID, schema and description.
  for (const row of rows) {
    const entries = byName.get(row.name);
    if (!entries || entries.length === counts.get(row.name)) continue;
    const match = entries.findIndex(item => (item.value ?? "") === row.value);
    if (match >= 0) {
      row.binding = entries.splice(match, 1)[0]!;
      counts.set(row.name, counts.get(row.name)! - 1);
    }
  }
  let added = 0;
  for (const row of rows) {
    const match = row.binding ?? byName.get(row.name)?.shift();
    if (match) row.binding = match;
    else added++;
  }
  return { source: list, rows, removed: [...byName.values()].flat(), retained: list.length - current.length, added };
}

export function applyParameterBatch(batch: ParameterBatch, setValue: (binding: Inline, value: string) => void) {
  const removed = new Set(batch.removed);
  const replaced = new Set(batch.rows.map(row => row.binding));
  const result: ParameterBinding[] = [];
  let cursor = 0;
  function appendNew() {
    while (cursor < batch.rows.length && !batch.rows[cursor]!.binding) {
      const { name, value } = batch.rows[cursor++]!;
      result.push({ kind: "inline", id: crypto.randomUUID(), name, value, enabled: true, required: false,
        schema: { kind: "scalar", type: "string" }, description: "" });
    }
  }
  for (const item of batch.source) {
    if (item.kind === "inline" && removed.has(item)) continue;
    if (item.kind !== "inline" || !replaced.has(item)) {
      result.push(item);
      continue;
    }
    appendNew();
    const row = batch.rows[cursor++]!;
    const binding = row.binding!;
    if ((binding.value ?? "") !== row.value) setValue(binding, row.value);
    result.push(binding);
  }
  appendNew();
  return result;
}

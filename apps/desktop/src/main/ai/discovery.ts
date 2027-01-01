import type { AiDirectoryModel, AiDiscoverResultDto } from "../../shared/ai/contract.js";

type Cursor = { key: "cursor" | "after"; value: string };
type Request = (cursor?: Cursor) => Promise<string>;
const object = (entry: unknown): entry is Record<string, unknown> => !!entry && typeof entry === "object" && !Array.isArray(entry);
const positive = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
function badResponse(): never {
  throw Object.assign(new Error("ai-discovery-response-invalid"), { code: "ai-discovery-response-invalid" });
}

/** Read only bounded public metadata. Never forward provider extensions, errors or URLs to the renderer. */
export async function discoverModels(request: Request, redact: (s: string) => string, probe: boolean): Promise<AiDiscoverResultDto> {
  const safe = (s: unknown, max = 256): s is string => typeof s === "string" && !!s.trim() && s.length <= max &&
    !/[\x00-\x1f\x7f]/.test(s) && !/(?:\b[a-z][a-z0-9+.-]*:\/\/|(?:^|\s)(?:\/|\\\\|[a-z]:[\\/]|~\/))/i.test(s) &&
    redact(s) === s;
  const result: AiDiscoverResultDto = { status: "available", models: [] };
  const seen = new Set<string>(), cursors = new Set<string>();
  let cursor: Cursor | undefined, ignored = 0;
  for (let page = 1; page <= 10; page++) {
    const body = await request(cursor);
    let raw: unknown;
    try { raw = JSON.parse(body); } catch { badResponse(); }
    if (!object(raw) || !Array.isArray(raw.data)) badResponse();
    if (probe) {
      // The connection probe validates one directory page without exposing entries or following cursors.
      if (raw.data.length && !raw.data.some(row => object(row) && safe(row.id))) badResponse();
      if (!raw.data.length && !raw.has_more && !raw.next_cursor && !raw.next_page && !raw.next) result.reason = "empty-directory";
      return result;
    }
    for (const row of raw.data) {
      if (result.models.length >= 1000) { result.incomplete = true; break; }
      if (!object(row) || !safe(row.id)) { ignored++; continue; }
      const id = row.id.trim();
      if (seen.has(id)) continue;
      seen.add(id);
      const model: AiDirectoryModel = { id };
      const name = row.display_name ?? row.name;
      if (safe(name) && name.trim() !== id) model.name = name.trim();
      const context = row.context_window ?? row.context_length ?? row.context_window_tokens;
      const output = row.max_output_tokens ?? row.max_completion_tokens;
      if (positive(context)) model.contextWindowTokens = context;
      if (positive(output)) model.maxOutputTokens = output;
      const capabilities = object(row.capabilities) ? row.capabilities : {};
      const reasoning = row.supports_reasoning ?? capabilities.reasoning;
      if (typeof reasoning === "boolean") model.reasoning = reasoning;
      for (const [key, list] of [
        ["inputs", row.input_modalities ?? capabilities.input_modalities],
        ["outputs", row.output_modalities ?? capabilities.output_modalities],
        ["protocols", row.protocols ?? capabilities.protocols],
      ] as const) {
        if (!Array.isArray(list)) continue;
        const values = list.filter(value => safe(value, 64)).slice(0, 8);
        if (values.length) model[key] = values;
      }
      result.models.push(model);
    }
    if (result.incomplete || raw.has_more === false) break;
    const token = raw.next_cursor ?? (raw.has_more === true ? raw.last_id : undefined);
    if (!token && !raw.has_more && !raw.next && !raw.next_page) break;
    if (page === 10 || result.models.length >= 1000 || !safe(token, 512) || cursors.has(token) || /^(?:\/|[a-z]+:)/i.test(token)) {
      result.incomplete = true; break;
    }
    cursors.add(token);
    cursor = { key: raw.next_cursor ? "cursor" : "after", value: token };
  }
  if (ignored && !result.models.length) badResponse();
  if (ignored) result.ignored = ignored;
  return result;
}

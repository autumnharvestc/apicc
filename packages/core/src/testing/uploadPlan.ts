import { stableJson } from "../assert/schemaValue.js";
import { isCredentialFieldName } from "../import/schemaMapping.js";
import type { MultipartEntry, RequestBody } from "../contract/request.js";
import { BinaryUploadConstraintsSchema, UploadConstraintsSchema, inspectUploadFiles, uploadSampleLimits, type UploadConstraints } from "../contract/upload.js";

type FileEntry = Extract<MultipartEntry, { kind: "file" }>;
type UploadBody = Extract<RequestBody, { kind: "binary" | "multipart" }>;
type Emit = (field: string, rule: string, input: number | string | undefined, reason: string | undefined, body: UploadBody) => boolean;

function outside(values: string[], prefix: string) {
  const allowed = new Set(values.map(value => value.toLowerCase()));
  for (let i = 0; ; i++) if (!allowed.has(prefix + i)) return prefix + i;
}

/** An adopted override has stable supplemental row identities, even after reopening the plan. */
function supplementId(used: Set<string>) {
  for (let i = 1; ; i++) {
    const id = "00000000-0000-4000-8000-" + String(i).padStart(12, "0");
    if (!used.has(id)) { used.add(id); return id; }
  }
}

export function uploadCandidates(body: UploadBody, path: (key: string) => string,
  note: (field: string, code: string) => void, emit: Emit) {
  const groups = new Map<string, FileEntry[]>();
  if (body.kind === "multipart") {
    for (const entry of body.entries) {
      if (entry.kind !== "file" || !entry.enabled) continue;
      if (!groups.has(entry.name)) groups.set(entry.name, []);
      groups.get(entry.name)!.push(entry);
    }
  }
  for (const [name, files] of body.kind === "binary" ? new Map<string, FileEntry[]>([["", []]]) : groups) {
    const binary = body.kind === "binary";
    const field = binary ? "body" : path(name);
    const required = !binary && body.schema?.kind === "object" && body.schema.required.includes(name);
    const selected = files.find(file => file.upload)?.upload;
    const source = binary ? body.upload : selected;
    if (!required && (!source || !Object.keys(source).length)) continue;
    if (isCredentialFieldName(name) || /[\r\n]/.test(name)) { note(field, "protected"); continue; }
    const parsed = (binary ? BinaryUploadConstraintsSchema : UploadConstraintsSchema).safeParse(source ?? {});
    if (!parsed.success || files.some(file => file.upload && stableJson(file.upload) !== stableJson(source))) {
      note(field, "uploadRules"); continue;
    }
    const rules: UploadConstraints = parsed.data;
    const { minBytes, maxBytes, minFiles, maxFiles, extensions, mediaTypes } = rules;
    const size = minBytes ?? Math.min(1, maxBytes ?? 1);
    const count = Math.max(1, minFiles ?? 1);
    const media = mediaTypes?.[0] ?? (binary ? body.contentType : files[0].contentType) ?? "application/octet-stream";
    const extension = extensions?.[0] ?? ".bin";
    let more = true;
    function sample(rule: string, input: number | string | undefined, reason?: string, bytes = size, total = count,
      contentType = media, suffix = extension) {
      if (!more) return;
      if (total > uploadSampleLimits.count || total && bytes + (total - 1) * size > uploadSampleLimits.bytes) {
        note(field, "limit"); return;
      }
      let candidate: UploadBody;
      if (body.kind === "binary") {
        candidate = { ...body, file: { path: "", sampleBytes: bytes }, contentType };
      } else {
        const entries: MultipartEntry[] = [];
        const ids = new Set(body.entries.map(entry => entry.id));
        let index = 0;
        for (const entry of body.entries) {
          if (!files.includes(entry as FileEntry)) { entries.push(entry); continue; }
          const end = entry === files.at(-1) ? total : Math.min(total, index + 1);
          if (!total) entries.push({ ...entry, enabled: false, file: { path: "" } } as FileEntry);
          while (index < end) {
            const base = files[index] ?? files[0];
            entries.push({ ...base, id: files[index]?.id ?? supplementId(ids), file: { path: "", sampleBytes: index ? size : bytes },
              filename: "sample-" + (index + 1) + (index ? extension : suffix), contentType: index ? media : contentType });
            index++;
          }
        }
        const refs = entries.flatMap(entry => entry.enabled && entry.kind === "file" ? [entry.file] : []);
        const inspection = inspectUploadFiles(refs);
        if (inspection.error || refs.some(file => !file.path && file.sampleBytes === undefined)) {
          note(field, inspection.error === "limit" ? "limit" : "mixedFiles");
          return;
        }
        candidate = { ...body, entries };
      }
      note(field, "sample");
      more = emit(field, rule, input, reason, candidate);
    }
    if (!binary) sample("missing", undefined, required ? "required" : minFiles ? "minFiles" : undefined, 0, 0);
    sample("emptyFile", 0, minBytes ? "minBytes" : undefined, 0);
    if (minBytes !== undefined) {
      sample("minBytes", minBytes, undefined, minBytes);
      if (minBytes > 0) sample("belowBytes", minBytes - 1, "minBytes", minBytes - 1);
    }
    if (maxBytes !== undefined) {
      sample("maxBytes", maxBytes, undefined, maxBytes);
      sample("aboveBytes", maxBytes + 1, "maxBytes", maxBytes + 1);
    }
    if (mediaTypes?.length) {
      const bad = outside(mediaTypes, "application/x-sample-");
      sample("mediaType", bad, "mediaType", size, count, bad);
    }
    if (!binary && extensions?.length) {
      const bad = outside(extensions, ".sample");
      sample("extension", bad, "extension", size, count, media, bad);
    }
    if (minFiles !== undefined) {
      if (minFiles > 0) sample("minFiles", minFiles, undefined, size, minFiles);
      if (minFiles > 1) sample("belowFiles", minFiles - 1, "minFiles", size, minFiles - 1);
    }
    if (maxFiles !== undefined) {
      sample("maxFiles", maxFiles, undefined, size, maxFiles);
      sample("aboveFiles", maxFiles + 1, "maxFiles", size, maxFiles + 1);
    }
    if (!more) break;
  }
}

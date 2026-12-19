import { z } from "zod";
import type { LocalFileReference } from "./request.js";

export const uploadSampleLimits = { bytes: 1024 * 1024, count: 8 } as const;
const size = z.number().int().nonnegative();
const common = {
  minBytes: size.optional(),
  maxBytes: size.optional(),
  mediaTypes: z.array(z.string().regex(/^[\w!#$%&'+.^|~-]+\/[\w!#$%&'+.^|~-]+$/u)).min(1).optional(),
  extensions: z.array(z.string().regex(/^\.[a-zA-Z0-9][a-zA-Z0-9_+-]*(?:\.[a-zA-Z0-9][a-zA-Z0-9_+-]*)*$/u)).min(1).optional(),
};
function ordered(min?: number, max?: number) { return min === undefined || max === undefined || min <= max; }
// Keep structural limits expressible in both strict wire schemas. Like text ranges,
// inconsistent business bounds block editing and generation, not transport of negative cases.
export const BinaryUploadWireSchema = z.object(common).strict();
export const UploadWireSchema = z.object({ ...common,
  minFiles: size.optional(), maxFiles: z.number().int().positive().optional(),
}).strict();
export const BinaryUploadConstraintsSchema = BinaryUploadWireSchema.refine(x => ordered(x.minBytes, x.maxBytes));
export const UploadConstraintsSchema = UploadWireSchema.refine(x => ordered(x.minBytes, x.maxBytes) && ordered(x.minFiles, x.maxFiles));
export type UploadConstraints = z.infer<typeof UploadConstraintsSchema>;

export function isUploadSample(reference: LocalFileReference): reference is { path: ""; sampleBytes: number } {
  const size = reference.sampleBytes;
  return reference.path === "" && size !== undefined && Number.isSafeInteger(size) && size >= 0 && size <= uploadSampleLimits.bytes;
}

/** Local capture and remote preparation apply identical limits before touching the filesystem. */
export function inspectUploadFiles(files: readonly LocalFileReference[], limit = Infinity) {
  let bytes = 0;
  let count = 0;
  for (const file of files) {
    if (!("sampleBytes" in file)) continue;
    if (!isUploadSample(file)) return { error: "invalid" } as const;
    bytes += file.sampleBytes;
    count++;
    if (count > uploadSampleLimits.count || bytes > uploadSampleLimits.bytes || bytes > limit) return { error: "limit" } as const;
  }
  if (count && count !== files.length) return { error: "mixed" } as const;
  return { count, bytes } as const;
}

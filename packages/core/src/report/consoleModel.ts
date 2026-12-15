import { z } from "zod";

// Legacy history contains only level and message. Preserve it without inventing a time or source.
export const ConsoleEntrySchema = z.object({
  level: z.enum(["log", "info", "warn", "error", "debug"]),
  message: z.string(),
  at: z.string().datetime().optional(),
  source: z.enum(["pre", "post", "extraction", "network", "request", "script"]).optional(),
  scope: z.enum(["module", "folder"]).optional(),
  rowIndex: z.number().int().nonnegative().optional(),
  truncated: z.boolean().optional(),
  code: z.enum(["script-start", "script-failed", "extracted", "not-extracted", "direct", "proxy", "redirect", "response",
    "network-failed", "tls-verified", "tls-unverified", "connected", "too-large", "unavailable"]).optional(),
}).strict();
export type ConsoleEntry = z.infer<typeof ConsoleEntrySchema>;
export const consoleFields = {
  console: z.array(ConsoleEntrySchema),
  consoleStatus: z.enum(["captured", "failed", "omitted"]).optional(),
  consoleOmitted: z.number().int().nonnegative().optional(),
};
export interface ConsoleRecord {
  console: ConsoleEntry[];
  consoleStatus?: "captured" | "failed" | "omitted";
  consoleOmitted?: number;
}

import { z } from "zod";
const integer = (min: number, max: number) => z.number().int().min(min).max(max);
const KiB = 1024, MiB = KiB * KiB;

/** Usage fields only; identity, protocol, capabilities and shared protection are separate. */
export const AiBudgetOverridesSchema = z.object({
  deadlineMs: integer(10000, 7200000).optional(), requestTimeoutMs: integer(10000, 3600000).optional(),
  maxRequests: integer(1, 10).optional(), transportRetries: integer(0, 9).optional(), repairAttempts: integer(0, 3).optional(),
  maxInputBytes: integer(4 * KiB, 4 * MiB).optional(), maxInstructionBytes: integer(KiB, 64 * KiB).optional(),
  maxOutputBytes: integer(64 * KiB, 32 * MiB).optional(), maxInputTokens: integer(1, Number.MAX_SAFE_INTEGER).optional(),
  maxOutputTokens: integer(16, Number.MAX_SAFE_INTEGER).optional(), totalOutputTokens: integer(16, Number.MAX_SAFE_INTEGER).optional(),
  candidateCount: integer(1, 50).optional(), evidenceCount: integer(1, 200).optional(),
  maxEventBytes: integer(16 * KiB, 4 * MiB).optional(), maxStreamBytes: integer(MiB, 512 * MiB).optional(),
}).strict();
export type AiBudgetOverrides = z.infer<typeof AiBudgetOverridesSchema>;
export type AiEffectiveBudgets = Required<Omit<AiBudgetOverrides, "maxInputTokens">> & { maxInputTokens?: number };

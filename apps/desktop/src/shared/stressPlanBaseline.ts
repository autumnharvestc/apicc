import { sameProjectSaveValue } from "@apitern/core/collaboration/project-save";
import type { StressPlanBaseline } from "./types.js";

export function assertStressPlanBaseline(current: StressPlanBaseline | null | undefined, baseline?: StressPlanBaseline) {
  if (!current || !baseline || current.name !== baseline.name || !sameProjectSaveValue(current.plan, baseline.plan)) {
    throw new Error("stress-plan-conflict");
  }
}

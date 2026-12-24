import type { Reporter, ReporterOutputOptions } from "./types.js";
import type { ReadableStressReport } from "../stress/reportV2.js";

/** Host rendering capabilities. A script context has no access to the report dispatcher. */
export interface HostReporter extends Reporter {
  supports?: readonly ("collection" | "workflow" | "suite")[];
  stress?: {
    versions: readonly (1 | 2)[];
    evidence: "none" | "summary";
    render(result: ReadableStressReport, outDir: string, output?: ReporterOutputOptions): Promise<string>;
  };
}

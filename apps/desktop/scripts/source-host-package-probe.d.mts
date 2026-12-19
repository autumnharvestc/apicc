export function packagedSourceHostProbe(resources: string, privateRoot: string): string;
export function startProbeDeadline(onTimeout: (phase: "startup" | "execution") => void, now?: () => number): {
  readonly signal: AbortSignal;
  started(): void;
  assertInTime(): void;
  dispose(): void;
};
export function verifyDescendantExit(raw: string, check?: (pid: number) => boolean): number;

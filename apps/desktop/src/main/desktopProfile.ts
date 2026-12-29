import { join } from "node:path";

// Electron previously derived userData from the scoped package name. The
// adjacent apicc/debug-history store is not a Chromium or Electron profile.
export function selectDesktopProfile(
  appData: string, current: string, explicit: boolean, exists: (path: string) => boolean,
): string {
  if (explicit || current !== join(appData, "ApiTern")) return current;
  const previous = join(appData, "@apicc", "desktop");
  return exists(previous) ? previous : current;
}

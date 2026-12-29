import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { selectDesktopProfile } from "../../src/main/desktopProfile.js";

describe("ApiTern profile upgrade", () => {
  const root = "profile-fixture";
  const legacy = join(root, "@apicc", "desktop");
  const fresh = join(root, "ApiTern");
  it("reuses Electron's old scoped user and session paths without moving credentials", () => {
    const existing = new Set([legacy, join(root, "apicc", "debug-history")]);
    expect(selectDesktopProfile(root, fresh, false, p => existing.has(p))).toBe(legacy);
    expect(selectDesktopProfile(root, fresh, false, () => false)).toBe(fresh);
  });
  it("does not adopt debug-history or override an isolated launch", () => {
    expect(selectDesktopProfile(root, fresh, false, p => p === join(root, "apicc"))).toBe(fresh);
    expect(selectDesktopProfile(root, fresh, true, () => true)).toBe(fresh);
    expect(selectDesktopProfile(root, "custom", false, () => true)).toBe("custom");
  });
});

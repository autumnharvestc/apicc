import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { startRemoteMcp } from "../src/mcp/remoteMain.js";

const server = "https://isolated-control.example";
const gateway = "synthetic-gateway-not-for-another-server";
const current = { APITERN_MCP_SERVER: server, APITERN_AUTOMATION_GATEWAY: gateway };
const legacy = { APICC_MCP_SERVER: server, APICC_AUTOMATION_GATEWAY: gateway };

it("requires a complete server and gateway pair before creating the MCP private directory", async () => {
  const home = mkdtempSync(join(tmpdir(), "apitern-mcp-settings-"));
  const root = join(home, "private");
  const settings = { APITERN_MCP_PUBLIC_ORIGIN: "https://mcp.example", APITERN_MCP_PRIVATE_ROOT: root, APITERN_MCP_PORT: "0" };
  try {
    for (const pair of [
      { APITERN_MCP_SERVER: server, APICC_AUTOMATION_GATEWAY: gateway },
      { APICC_MCP_SERVER: server, APITERN_AUTOMATION_GATEWAY: gateway },
      { ...current, ...legacy, APICC_MCP_SERVER: "https://another-control.example" },
      { ...current, ...legacy, APITERN_AUTOMATION_GATEWAY: "another-gateway-not-to-disclose" },
    ]) {
      const attempt = startRemoteMcp({ ...settings, ...pair }).then(service => service.close());
      await expect(attempt).rejects.toMatchObject({ code: "environment_conflict", message: expect.stringMatching(/冲突/) });
      await expect(attempt).rejects.not.toThrow(/isolated-control|synthetic-gateway|another-control|another-gateway/);
      expect(existsSync(root)).toBe(false);
    }
    for (const pair of [current, legacy, { ...current, ...legacy }, { ...legacy, APITERN_MCP_SERVER: server },
      { ...current, APICC_AUTOMATION_GATEWAY: gateway }]) {
      const service = await startRemoteMcp({ ...settings, ...pair });
      try { expect(service.address.address).toBe("127.0.0.1"); }
      finally { await service.close(); }
    }
  } finally { rmSync(home, { recursive: true, force: true }); }
});

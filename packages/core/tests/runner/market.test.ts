import { test, expect } from "vitest";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { protocolMarket, workspaceProtocolScope, memberProtocolScope } from "../../src/plugins/market.js";
import { createUserPluginHost } from "../../src/plugins/runtime.js";
import { resolveEnterpriseProtocol } from "../../src/plugins/enterprise.js";

const release = (version:string) => {
  const payload = JSON.stringify({ format: "apicc-rpc-v1", id: "orders.rpc", version, name: "Orders", operations: ["get"], fields: [] });
  return { digest: createHash("sha256").update(payload).digest("hex"), payload, source: "enterprise", status: "approved" as const, allowOffline: true, agents:["22"] };
};
const v1 = release("1.0.0"), v2 = release("2.0.0");
test("F05-2/8 offline approval is scoped, installs are explicit, stable, reversible and fail closed on withdrawal", async () => {
  const home = mkdtempSync(join(tmpdir(), "market-"));
  try {
    const root = join(home, "workspace"); mkdirSync(root);
    const target = workspaceProtocolScope(root, "1");
    const another = workspaceProtocolScope(root, "2");
    const member = memberProtocolScope("https://api.example.test/api/v1", "7", "8", "9");
    const market = protocolMarket(home);
    const registry = await createUserPluginHost({ homeDir: home, hostVersion: "1.0.0" }).registry();
    const binding = {id:"orders.rpc",version:"1.0.0",operation:"get",digest:v1.digest,parameters:{}};
    const resolve = () => resolveEnterpriseProtocol(registry, "1", root, binding);
    expect(() => market.change(target, "install", v1.digest, v1.payload)).toThrow();
    market.refresh(member, { revision: 1, items: [v1, { ...v2, allowOffline: false }] });
    expect(resolve()).toBeUndefined();
    expect(() => market.change(target, "install", v2.digest)).toThrow();
    expect(() => market.change(target, "install", v1.digest, v2.payload)).toThrow();
    expect(market.change(target, "install", v1.digest, v1.payload)).toBe(true);
    expect(market.change(target, "install", v1.digest)).toBe(false);
    expect(resolve()?.version).toBe("1.0.0");
    expect(resolveEnterpriseProtocol(registry, "2",root,binding)).toBeUndefined();
    const disabled = await createUserPluginHost({ homeDir: home, hostVersion: "1.0.0", enabled: false }).registry();
    expect(resolveEnterpriseProtocol(disabled, "1",root,binding)).toBeUndefined();
    market.refresh(member, { revision: 2, items: [v1, v2] });
    market.change(another, "install", v1.digest);
    expect(() => market.change(target,"rollback",v2.digest)).toThrow();
    market.change(target, "upgrade", v2.digest);
    expect(resolve()).toBeUndefined();
    expect(market.active(another)).toHaveLength(1);
    market.change(target, "rollback", v1.digest);
    expect(resolve()?.version).toBe("1.0.0");
    expect(market.change(another, "uninstall", v1.digest)).toBe(true);
    expect(market.change(another, "uninstall", v1.digest)).toBe(false);
    expect(market.active(target)).toHaveLength(1);
    market.refresh(member, { revision: 3, items: [{...v1,status:"withdrawn"}, v2] });
    expect(resolve()).toBeUndefined();
    expect(() => market.refresh(member, {revision:1,items:[v1]})).toThrow();
    expect(() => market.change(target, "install", v1.digest)).toThrow();
    expect(market.list(target).find(i=>i.digest===v1.digest)).toMatchObject({ installed:true,status:"withdrawn" });
    expect(market.change(target, "uninstall", v1.digest)).toBe(true);
  } finally { rmSync(home, { recursive:true, force:true }); }
});

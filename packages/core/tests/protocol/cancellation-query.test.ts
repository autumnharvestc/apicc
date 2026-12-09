import { createServer } from "node:http";
import { createServer as createTcpServer, type Socket } from "node:net";
import { once } from "node:events";
import { createHash } from "node:crypto";
import type { Duplex } from "node:stream";
import { expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { wsClient } from "../../src/protocol/websocket.js";
import { createHttpClient } from "../../src/http/client.js";
import type { ExecutableRequest } from "../../src/plugin/types.js";

const opts = { connectTimeoutMs: 1000, totalTimeoutMs: 2000 };
const wsRequest = (url: string, query: ExecutableRequest["query"] = []): ExecutableRequest => ({ protocol: "websocket", url, headers: {}, query, auth: { kind: "none" }, message: "synthetic" });
const port = (server: { address(): unknown }) => (server.address() as { port: number }).port;
const closeWebSocketServer = (server: WebSocketServer) => new Promise<void>((resolve, reject) => {
  server.close(error => error ? reject(error) : resolve());
});

it("pre-cancelled WS never establishes a connection or sends", async () => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 }); await once(server, "listening");
  let connections = 0; server.on("connection", socket => { connections++; socket.on("message", () => socket.send("reply")); });
  const cancel = new AbortController(); cancel.abort();
  try { await expect(wsClient.execute(wsRequest(`ws://127.0.0.1:${port(server)}`), { ...opts, signal: cancel.signal })).rejects.toMatchObject({ code: "REQUEST_ABORTED", caseFailureKind: "aborted" }); expect(connections).toBe(0); }
  finally { for (const s of server.clients) s.terminate(); await closeWebSocketServer(server); }
});

it("WS cancellation during handshake closes the actual connection before rejecting", async () => {
  const sockets = new Set<Socket>(); const server = createTcpServer(s => { sockets.add(s); s.on("close", () => sockets.delete(s)); });
  server.listen(0, "127.0.0.1"); await once(server, "listening"); const connected = once(server, "connection"); const cancel = new AbortController();
  const observed = wsClient.execute(wsRequest(`ws://127.0.0.1:${port(server)}`), { ...opts, signal: cancel.signal }).catch(e => e);
  try { await connected; cancel.abort(); expect(await observed).toMatchObject({ code: "REQUEST_ABORTED", caseFailureKind: "aborted" }); }
  finally { for (const s of sockets) s.destroy(); await new Promise<void>(r => server.close(() => r())); }
});

it("WS cancellation after send rejects rather than accepting a late success frame", async () => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 }); await once(server, "listening"); const cancel = new AbortController();
  server.on("connection", socket => socket.on("message", () => { cancel.abort(); if (socket.readyState === 1) socket.send("too late"); }));
  try { await expect(wsClient.execute(wsRequest(`ws://127.0.0.1:${port(server)}`), { ...opts, signal: cancel.signal })).rejects.toMatchObject({ code: "REQUEST_ABORTED", caseFailureKind: "aborted" }); }
  finally { for (const s of server.clients) s.terminate(); await closeWebSocketServer(server); }
});

it("WS forwards enabled ordered query values and preserves existing encoded search", async () => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 }); await once(server, "listening"); let target = "";
  server.on("connection", (socket, req) => { target = req.url!; socket.on("message", () => socket.send("ok")); });
  try { await wsClient.execute(wsRequest(`ws://127.0.0.1:${port(server)}/echo?raw=a%20b`, [{ key: "q", value: "界 &", enabled: true }, { key: "q", value: "two", enabled: true }, { key: "disabled", value: "no", enabled: false }]), opts); expect(target).toBe("/echo?raw=a%20b&q=%E7%95%8C%20%26&q=two"); }
  finally { for (const s of server.clients) s.terminate(); await closeWebSocketServer(server); }
});

it.each(["#fragment", "?raw=a%20b#fragment?not=query"])("HTTP appends query before URL fragment %s", async suffix => {
  const server = createServer((req, res) => { res.setHeader("content-type", "text/plain"); res.end(req.url); }); server.listen(0, "127.0.0.1"); await once(server, "listening"); const client = createHttpClient();
  try { const response = await client.execute({ protocol: "http", method: "GET", url: `http://127.0.0.1:${port(server)}/echo${suffix}`, headers: {}, auth: { kind: "none" }, query: [{ key: "q", value: "one", enabled: true }, { key: "q", value: "two", enabled: true }] }, opts); expect(response.bodyText).toBe(`/echo?${suffix.startsWith("?") ? "raw=a%20b&" : ""}q=one&q=two`); }
  finally { await client.close(); await new Promise<void>(r => server.close(() => r())); }
});

it("WS duration stops at the response while ownership waits for a silent close peer", async () => {
  const server = createServer(); const sockets = new Set<Duplex>();
  server.on("upgrade", (req, socket) => {
    sockets.add(socket); socket.on("close", () => sockets.delete(socket));
    const accept = createHash("sha1").update(String(req.headers["sec-websocket-key"]) + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    let replied = false; socket.on("data", () => { if (!replied) { replied = true; socket.write(Buffer.from([0x81, 0x02, 0x6f, 0x6b])); } });
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening"); const start = performance.now();
  try { const response = await wsClient.execute(wsRequest(`ws://127.0.0.1:${port(server)}`), opts); const elapsed = performance.now() - start;
    expect(response.bodyText).toBe("ok"); expect(elapsed - response.timeMs).toBeGreaterThan(400);
  } finally { for (const socket of sockets) socket.destroy(); await new Promise<void>(r => server.close(() => r())); }
});

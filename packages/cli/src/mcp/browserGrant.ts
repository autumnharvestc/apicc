import { randomBytes, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createOAuthPkceChallenge } from "@apitern/core";

export interface BrowserGrantOptions {
  mcpOpenBrowser?: (url: string) => Promise<void>;
  mcpAuthSignal?: AbortSignal;
}

function openBrowser(url: string): Promise<void> {
  const [command, ...args] = process.platform === "win32"
    ? ["rundll32.exe", "url.dll,FileProtocolHandler", url]
    : [process.platform === "darwin" ? "open" : "xdg-open", url];
  return new Promise((resolve, reject) => {
    const child = spawn(command!, args, { stdio: "ignore", windowsHide: true, shell: false });
    child.once("error", reject);
    child.once("exit", code => code === 0 ? resolve() : reject(new Error("browser-unavailable")));
  });
}

export async function browserGrant<T>(
  options: BrowserGrantOptions,
  path: "/callback" | "/oauth/callback",
  port: number,
  build: (parameters: { port: number; redirectUri: string; challenge: string; state: string }) => URL,
  exchange: (grant: { code: string; verifier: string; redirectUri: string }, signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (!Number.isInteger(port) || (port !== 0 && (port < 1024 || port > 65535))) throw new Error("授权回调端口须为 1024 至 65535");
  const controller = new AbortController();
  const signals = [controller.signal, AbortSignal.timeout(300000)];
  if (options.mcpAuthSignal) signals.push(options.mcpAuthSignal);
  const signal = AbortSignal.any(signals);
  const cancel = () => controller.abort();
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(32).toString("base64url");
  const server = createServer({ requestTimeout: 5000, headersTimeout: 5000 });
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  let onAbort: (() => void) | undefined;
  try {
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      server.once("error", () => reject(new Error("授权回调端口不可用")));
      server.listen(port, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("授权回调未启动");
    const host = "127.0.0.1:" + address.port;
    const redirectUri = "http://" + host + path;
    const url = build({ port: address.port, redirectUri, challenge: createOAuthPkceChallenge(verifier), state });
    if ((url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) ||
      url.username || url.password || url.hash) throw new Error("授权地址不受支持");
    signal.throwIfAborted();
    const code = await new Promise<string>((resolve, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
      let claimed = false;
      server.on("request", (req, res) => {
        const reply = (status: number, text: string) => {
          res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", connection: "close" });
          res.end(text);
        };
        const incoming = req.url && req.url.length <= 16384 ? URL.parse(req.url, redirectUri) : null;
        const query = incoming?.searchParams;
        const actual = Buffer.from(query?.get("state") ?? "");
        const codes = query?.getAll("code") ?? [];
        const errors = query?.getAll("error") ?? [];
        const denied = errors.length === 1 && codes.length === 0;
        if (claimed || signal.aborted || req.method !== "GET" || req.socket.remoteAddress !== "127.0.0.1" ||
          req.headers.host !== host || incoming?.origin !== "http://" + host || incoming.pathname !== path ||
          query?.getAll("state").length !== 1 || actual.length !== state.length || !timingSafeEqual(actual, Buffer.from(state)) ||
          (!denied && (errors.length || codes.length !== 1 || !codes[0]))) {
          reply(400, "授权回调无效，请返回命令行。");
          return;
        }
        claimed = true;
        reply(denied ? 400 : 200, denied ? "授权已拒绝。" : "已收到授权，请返回命令行查看结果。");
        if (denied) reject(new Error("授权已拒绝，请重新登录"));
        else resolve(codes[0]!);
      });
      void (options.mcpOpenBrowser ?? openBrowser)(url.href).catch(() => reject(new Error("无法打开受信浏览器，请检查系统浏览器设置")));
    });
    signal.throwIfAborted();
    return await exchange({ code, verifier, redirectUri }, signal);
  } catch (error) {
    if (signal.aborted) throw new Error(signal.reason?.name === "TimeoutError" ? "授权超时，请重新登录" : "已取消授权");
    throw error;
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
    process.off("SIGINT", cancel);
    process.off("SIGTERM", cancel);
    server.close();
    server.closeAllConnections();
  }
}

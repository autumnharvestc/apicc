import { channel } from "node:diagnostics_channel";
import { Socket } from "node:net";
import { TLSSocket } from "node:tls";

const created = channel("undici:request:create");
const sent = channel("undici:client:sendHeaders");

// Capture the identity constructed synchronously by this dispatch. An existing pooled socket
// may flush a different request in the same async context, so never match on URL or context.
export function observeConnection(report: (details: string) => void) {
  let owned: object | undefined;
  const remember = (data: unknown) => { owned ??= (data as { request?: object })?.request; };
  const onSend = (data: unknown) => {
    const message = data as { request?: object; socket?: Socket };
    if (!owned || message?.request !== owned) return;
    const socket = message.socket;
    if (!(socket instanceof Socket)) return;
    try {
      const parts = [socket.remoteAddress, socket.remotePort];
      if (socket instanceof TLSSocket) parts.push(socket.getProtocol() ?? undefined, socket.getCipher()?.name);
      report(parts.filter(Boolean).join(" · "));
    } catch { /* Socket closed during inspection. Diagnostics cannot fail the request. */ }
  };
  return {
    dispatch<T>(send: () => T): T {
      sent.subscribe(onSend);
      created.subscribe(remember);
      try { return send(); } finally { created.unsubscribe(remember); }
    },
    close() { sent.unsubscribe(onSend); owned = undefined; },
  };
}

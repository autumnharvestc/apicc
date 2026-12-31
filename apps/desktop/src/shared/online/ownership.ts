/** The path prefix is part of a deployment's identity. Never reduce it to origin. */
export function normalizeOnlineBaseUrl(raw: string): string {
  const value = raw.trim();
  if (!/^https?:\/\/[^/]/i.test(value) || /[?#\\\u0000-\u0020]/.test(value)) throw Error("identity-endpoint-invalid");
  let url: URL;
  try { url = new URL(value); } catch { throw Error("identity-endpoint-invalid"); }
  if (url.username || url.password || value.split("/")[2].includes("@")) throw Error("identity-endpoint-invalid");
  if (url.protocol !== "https:" && !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw Error("identity-requires-https");
  return url.href.replace(/\/+$/, "");
}

export interface OnlineOwner { baseUrl: string; userId: string }

export function onlineWorkspaceKey(baseUrl: string, userId: string, workspaceId: string): string {
  return JSON.stringify([normalizeOnlineBaseUrl(baseUrl), userId, workspaceId]);
}

import type { ExecutableRequest } from "../plugin/types.js";

/** Query belongs to search, never to a fragment. Preserve existing escapes and pair order. */
export function executableUrl(request: Pick<ExecutableRequest, "url" | "query">): string {
  const url = new URL(request.url);
  const query = request.query.filter(pair => pair.enabled && pair.key !== "")
    .map(pair => `${encodeURIComponent(pair.key)}=${encodeURIComponent(pair.value)}`).join("&");
  if (query) url.search = `${url.search}${url.search ? "&" : "?"}${query}`;
  url.hash = "";
  return url.href;
}

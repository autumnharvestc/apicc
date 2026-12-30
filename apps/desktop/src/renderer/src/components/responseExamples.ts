import type { ApiAsset, ComponentAsset, DebugResult, JsonValue, ResponseBinding } from "@apitern/core";
import { JsonValueSchema } from "@apitern/core/schema";
import { collectDocumentSecretRefIds, sanitizeDocumentText } from "@apitern/core/design/projection";
import { isCredentialFieldName, MASKED_SECRET_PLACEHOLDER } from "@apitern/core/import/schema-mapping";

export interface ExampleTarget {
  subject: string;
  api: ApiAsset;
  components?: ComponentAsset[];
  disabled?: boolean;
}
type Exchange = DebugResult["exchanges"][number];
type Inline = Extract<ResponseBinding, { kind: "inline" }>;

export function exampleSource(target: ExampleTarget, result: DebugResult, exchange: Exchange) {
  const response = exchange.response;
  if (result.source.sourceKind !== "asset" || result.source.locator.apiId !== target.api.contract.id
    || exchange.transportState !== "responded" || !response || response.bodyComplete === false
    || response.body.kind !== "text" || response.body.truncated || !response.body.text.trim()
    || !/^[1-5]\d{2}$/.test(String(response.status))) return null;
  const type = response.contentType || response.headers.find(([name]) => name.toLowerCase() === "content-type")?.[1];
  const media = type?.split(";")[0]?.trim().toLowerCase();
  return {
    status: String(response.status),
    media: media && /^[a-z0-9.+_-]+\/[a-z0-9.+_-]+$/.test(media) ? media : undefined,
    text: response.body.text,
  };
}
type Source = NonNullable<ReturnType<typeof exampleSource>>;

function sensitiveName(name: string) {
  const normalized = name.replace(/([a-z])([A-Z])/g, "$1-$2");
  return isCredentialFieldName(normalized)
    || /(?:^|[-_.])(?:pwd|passphrase|session|signature|private[-_]?key|access[-_]?key|secret[-_]?key)(?:$|[-_.])/i.test(normalized);
}

// Only copy the response body. Headers, cookies and request data stay in the execution evidence.
function mask(value: JsonValue, ids: Set<string>): JsonValue {
  if (typeof value === "string") {
    return sanitizeDocumentText(value, ids)
      .replace(/\b(Bearer|Basic)\s+[^\s,;'"<>]+/gi, "$1 ****")
      .replace(/[^\r\n]+/g, line => {
        // Free-form log lines, quoted JSON fragments and markup lack a reliable value boundary.
        for (const match of line.matchAll(/\b([a-z][\w.-]*)["']?\s*[:=>]/gi)) {
          if (sensitiveName(match[1]!)) return MASKED_SECRET_PLACEHOLDER;
        }
        return line;
      });
  }
  if (Array.isArray(value)) return value.map(item => mask(item, ids));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      key, sensitiveName(key) ? MASKED_SECRET_PLACEHOLDER : mask(item, ids),
    ]));
  }
  return value;
}

export function previewExample(target: ExampleTarget, source: Source) {
  let value: JsonValue = source.text;
  let media = source.media ?? "text/plain";
  const json = /(?:\/|\+)json$/.test(media);
  if (json || /^\s*[\[{]/.test(source.text)) {
    try {
      value = JsonValueSchema.parse(JSON.parse(source.text));
      media = source.media ?? "application/json";
    } catch {
      return null;
    }
  }
  const ids = collectDocumentSecretRefIds(target.api.contract.request.auth, target.components ?? []);
  return { status: source.status, media, value: mask(value, ids) };
}
type Preview = NonNullable<ReturnType<typeof previewExample>>;

export function exampleDestination(target: ExampleTarget, preview: Preview) {
  let inline: Inline | undefined;
  for (const binding of target.api.contract.responses) {
    if (binding.kind === "componentRef") {
      const component = target.components?.find(entry => entry.id === binding.componentId);
      if (component?.kind !== "response" || component.definition.status === preview.status) return null;
    } else if (binding.status === preview.status) {
      if (inline) return null;
      inline = binding;
    }
  }
  const existingKey = Object.keys(inline?.content ?? {}).find(key => key.split(";")[0]?.trim().toLowerCase() === preview.media);
  return { inline, media: existingKey ?? preview.media };
}

export function appendExample(target: ExampleTarget, preview: Preview, name: string) {
  const destination = exampleDestination(target, preview);
  if (!destination || target.disabled || !name.trim()) return false;
  const { inline, media } = destination;
  const example = { kind: "inline" as const, id: crypto.randomUUID(), name: name.trim(), value: preview.value };
  if (inline) {
    if (inline.content[media]) inline.content[media].examples.push(example);
    else inline.content[media] = { examples: [example] };
  } else {
    target.api.contract.responses.push({
      kind: "inline", id: crypto.randomUUID(), status: preview.status, description: "", headers: {},
      content: { [media]: { examples: [example] } },
    });
  }
  return true;
}

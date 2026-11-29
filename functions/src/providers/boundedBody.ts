/**
 * Bounded readers for provider HTTP responses. Prevents a hostile endpoint from
 * exhausting memory via huge JSON, error bodies, or endless SSE streams.
 */
import { ProviderError } from "./errors.js";

/** Max bytes accepted for a non-streaming JSON body. */
export const MAX_JSON_BYTES = 2 * 1024 * 1024;
/** Max bytes read from an error response before mapping the status. */
export const MAX_ERROR_BYTES = 8 * 1024;
/** Max characters accumulated from a streamed reply (room posts are cut to 2000). */
export const MAX_STREAM_CHARS = 64 * 1024;

export class BodyTooLargeError extends ProviderError {
  constructor(kind: "json" | "error" | "stream" = "json") {
    super(
      kind === "stream" ? "Réponse du fournisseur trop longue." : "Réponse du fournisseur trop volumineuse.",
      "bad_response",
    );
    this.name = "BodyTooLargeError";
  }
}

/** Read a response body as text, stopping after `maxBytes`. */
export async function readBoundedText(res: Response, maxBytes: number, kind: "json" | "error" | "stream" = "json"): Promise<string> {
  if (!res.body) {
    // Some mocks expose only .text() / .json().
    const full = await res.text();
    if (Buffer.byteLength(full, "utf8") > maxBytes) throw new BodyTooLargeError(kind);
    return full;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value?.length) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        /* ignore */
      }
      throw new BodyTooLargeError(kind);
    }
    chunks.push(value);
  }
  const buf = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  return buf.toString("utf8");
}

/** Read and parse JSON with a byte cap. */
export async function readBoundedJson(res: Response, maxBytes = MAX_JSON_BYTES): Promise<unknown> {
  const text = await readBoundedText(res, maxBytes, "json");
  try {
    return JSON.parse(text);
  } catch {
    throw new ProviderError("Réponse JSON illisible.", "bad_response");
  }
}

/** Read an error body snippet (capped). */
export async function readBoundedErrorSnippet(res: Response, maxBytes = MAX_ERROR_BYTES): Promise<string> {
  try {
    return (await readBoundedText(res, maxBytes, "error")).slice(0, 300);
  } catch (e) {
    if (e instanceof BodyTooLargeError) return "";
    return "";
  }
}

/**
 * Consume an SSE body, calling `parseDelta` on each `data:` line.
 * Stops once the accumulated text exceeds `maxChars`.
 */
export async function readBoundedSse(
  body: ReadableStream<Uint8Array>,
  parseDelta: (data: string) => string | null,
  onDelta?: (text: string) => void,
  maxChars = MAX_STREAM_CHARS,
): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let full = "";
  const push = (delta: string) => {
    if (full.length >= maxChars) return;
    const room = maxChars - full.length;
    const piece = delta.length > room ? delta.slice(0, room) : delta;
    full += piece;
    onDelta?.(piece);
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    if (buffer.length > maxChars * 2) {
      // Pathological SSE without newlines: refuse.
      try {
        await reader.cancel();
      } catch {
        /* ignore */
      }
      throw new BodyTooLargeError("stream");
    }
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const delta = parseDelta(line.slice(5).trimStart());
      if (delta) push(delta);
      if (full.length >= maxChars) {
        try {
          await reader.cancel();
        } catch {
          /* ignore */
        }
        return full;
      }
    }
  }
  if (buffer.startsWith("data:")) {
    const delta = parseDelta(buffer.slice(5).trimStart());
    if (delta) push(delta);
  }
  return full;
}

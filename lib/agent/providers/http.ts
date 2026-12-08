import "server-only";

import { ProviderError, isRetryableStatus, upstreamErrorMessage } from "./errors";

/**
 * One streaming POST with the timeouts the agent needs: a first-byte deadline
 * (the provider never answered), an idle deadline between chunks (the stream
 * stalled), and the caller's AbortSignal (the user pressed stop, or the
 * request was torn down). Every failure becomes a classified ProviderError.
 * Request bodies and headers are never logged or echoed.
 */

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface StreamRequest {
  url: string;
  headers: Record<string, string>;
  body: unknown;
  signal?: AbortSignal;
  firstByteTimeoutMs: number;
  idleTimeoutMs: number;
  fetchImpl?: FetchLike;
}

export const DEFAULT_FIRST_BYTE_TIMEOUT_MS = 20_000;
export const DEFAULT_IDLE_TIMEOUT_MS = 30_000;

/** Reads Retry-After (seconds or HTTP date) or retry-after-ms, capped at a minute. */
export function retryAfterMs(headers: Headers): number | null {
  const ms = headers.get("retry-after-ms");
  if (ms && Number.isFinite(Number(ms))) return Math.min(60_000, Math.max(0, Number(ms)));
  const value = headers.get("retry-after");
  if (!value) return null;
  if (Number.isFinite(Number(value))) return Math.min(60_000, Math.max(0, Number(value) * 1000));
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.min(60_000, Math.max(0, at - Date.now()));
}

export async function openEventStream(req: StreamRequest): Promise<AsyncGenerator<Uint8Array>> {
  if (req.signal?.aborted) throw new ProviderError("aborted", "Request cancelled", { retryable: false });

  const controller = new AbortController();
  let timedOut: "first_byte" | "idle" | null = null;
  const onCallerAbort = () => controller.abort();
  req.signal?.addEventListener("abort", onCallerAbort, { once: true });
  const detach = () => req.signal?.removeEventListener("abort", onCallerAbort);

  const classify = (e: unknown): ProviderError => {
    if (e instanceof ProviderError) return e;
    if (timedOut === "first_byte") return new ProviderError("timeout", "The provider did not respond in time", { retryable: true });
    if (timedOut === "idle") return new ProviderError("timeout", "The provider stream stalled", { retryable: true });
    if (req.signal?.aborted) return new ProviderError("aborted", "Request cancelled", { retryable: false });
    return new ProviderError("network", e instanceof Error ? e.message : "Network error", { retryable: true });
  };

  let timer: ReturnType<typeof setTimeout> = setTimeout(() => {
    timedOut = "first_byte";
    controller.abort();
  }, req.firstByteTimeoutMs);

  let res: Response;
  try {
    res = await (req.fetchImpl ?? fetch)(req.url, {
      method: "POST",
      headers: req.headers,
      body: JSON.stringify(req.body),
      signal: controller.signal,
      cache: "no-store",
    });
  } catch (e) {
    clearTimeout(timer);
    detach();
    throw classify(e);
  }

  if (!res.ok) {
    let text = "";
    try {
      text = (await res.text()).slice(0, 4_000);
    } catch {
      // The error body is best-effort.
    }
    clearTimeout(timer);
    detach();
    throw new ProviderError("http", `HTTP ${res.status}: ${upstreamErrorMessage(text) || res.statusText}`, {
      status: res.status,
      retryable: isRetryableStatus(res.status),
      retryAfterMs: retryAfterMs(res.headers),
    });
  }
  clearTimeout(timer);

  if (!res.body) {
    detach();
    throw new ProviderError("protocol", "The provider returned an empty stream", { retryable: true });
  }

  const reader = res.body.getReader();
  async function* iterate(): AsyncGenerator<Uint8Array> {
    let finished = false;
    try {
      for (;;) {
        timer = setTimeout(() => {
          timedOut = "idle";
          controller.abort();
        }, req.idleTimeoutMs);
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try {
          chunk = await reader.read();
        } catch (e) {
          throw classify(e);
        } finally {
          clearTimeout(timer);
        }
        if (chunk.done) {
          finished = true;
          return;
        }
        if (chunk.value && chunk.value.byteLength > 0) yield chunk.value;
      }
    } finally {
      clearTimeout(timer);
      detach();
      // Stopped early (user abort, protocol error, consumer returned): free the socket.
      if (!finished) {
        controller.abort();
        reader.cancel().catch(() => undefined);
      }
    }
  }
  return iterate();
}

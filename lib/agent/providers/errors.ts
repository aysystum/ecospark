import "server-only";

/**
 * Provider failures, classified so the registry knows whether to retry, fail
 * over, or stop. Messages are scrubbed of anything key-shaped before they are
 * stored, logged or shown: an upstream error can echo request headers back.
 */

export type ProviderErrorKind = "http" | "timeout" | "network" | "protocol" | "aborted" | "config";

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly status: number | null;
  readonly retryable: boolean;
  readonly retryAfterMs: number | null;

  constructor(
    kind: ProviderErrorKind,
    message: string,
    opts: { status?: number | null; retryable?: boolean; retryAfterMs?: number | null } = {},
  ) {
    super(redactSecrets(message));
    this.name = "ProviderError";
    this.kind = kind;
    this.status = opts.status ?? null;
    this.retryable = opts.retryable ?? (kind === "timeout" || kind === "network");
    this.retryAfterMs = opts.retryAfterMs ?? null;
  }
}

/** Statuses worth retrying on the same provider, then failing over (§21.3). */
export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 409 || status === 425 || status === 429 || status >= 500;
}

const SECRET_PATTERNS: RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]{8,}/g, // Anthropic keys
  /sk-[A-Za-z0-9_-]{16,}/g, // OpenAI-style keys
  /gsk_[A-Za-z0-9]{16,}/g, // Groq
  /xai-[A-Za-z0-9]{16,}/g, // xAI
  /AIza[0-9A-Za-z_-]{20,}/g, // Google
  /(bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi,
  /((?:x-api-key|api[_-]?key|authorization)["']?\s*[:=]\s*["']?)[^\s"',}]{8,}/gi,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, // JWTs (service-role keys)
];

/** Replaces anything that looks like a credential with a fixed marker. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, (match: string, prefix?: unknown) => (typeof prefix === "string" && prefix.length < match.length ? `${prefix}[redacted]` : "[redacted]"));
  }
  return out;
}

/** Pulls a human-readable message out of an Anthropic or OpenAI-style error body. */
export function upstreamErrorMessage(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown; type?: unknown } | string; message?: unknown };
    if (typeof parsed.error === "string") return parsed.error;
    if (parsed.error && typeof parsed.error.message === "string") return parsed.error.message;
    if (typeof parsed.message === "string") return parsed.message;
  } catch {
    // Not JSON; fall through to the raw text.
  }
  return body.replace(/\s+/g, " ").trim().slice(0, 300);
}

export interface FailureLog {
  provider: string;
  model: string;
  task: string;
  attempt: number;
  error: unknown;
  latencyMs: number;
}

/**
 * The only place provider failures are logged. Structured, one line, no
 * headers, no bodies, no prompt content, and the message is scrubbed again.
 */
export function logProviderFailure({ provider, model, task, attempt, error, latencyMs }: FailureLog): void {
  const e = error instanceof ProviderError ? error : null;
  const message = error instanceof Error ? error.message : String(error);
  console.warn(
    "[agent] provider call failed",
    JSON.stringify({
      provider,
      model,
      task,
      attempt,
      kind: e?.kind ?? "unknown",
      status: e?.status ?? null,
      retryable: e?.retryable ?? false,
      latencyMs: Math.round(latencyMs),
      message: redactSecrets(message).slice(0, 240),
    }),
  );
}

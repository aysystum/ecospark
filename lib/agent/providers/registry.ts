import "server-only";

import type { z } from "zod";
import { ROUTE_DEFAULTS, getRegistryConfig, persistHealth, type ProviderEntry, type RegistryConfig } from "./config";
import { ProviderError, logProviderFailure } from "./errors";
import { extractJsonObject, jsonOutputSchema } from "./schema";
import { messageText, type ChatDelta, type ChatMessage, type ChatOptions, type ChatProvider, type Effort, type SystemPrompt, type TaskKind, type ToolSpec, type Usage } from "./types";

/**
 * Routing per task kind with ordered fallbacks (§21.3):
 *
 *   route's provider → route's fallback provider → every other provider by
 *   priority → (the caller's) deterministic local answer.
 *
 * Each attempt retries once with backoff on 429/5xx/timeouts, but only until
 * the first byte has been passed on — streamed text can't be taken back. A
 * provider that fails three times in a row is skipped for a minute, then
 * probed again (and its database row is marked unhealthy, then healthy).
 */

export interface Attempt {
  provider: ChatProvider;
  model: string;
  maxTokens: number;
  temperature: number;
  effort: Effort;
  systemOverride: string | null;
  deadlineMs: number;
}

function modelFor(entry: ProviderEntry, kind: TaskKind): string | null {
  const override = entry.modelsByKind?.[kind];
  if (override) return override;
  const preferred = ROUTE_DEFAULTS[kind].anthropicModel;
  if (entry.kind === "anthropic") {
    if (entry.models.length === 0 || entry.models.includes(preferred)) return preferred;
    return entry.defaultModel ?? entry.models[0] ?? preferred;
  }
  return entry.defaultModel ?? entry.models[0] ?? null;
}

/** The ordered attempts for one task kind. Pure: tests drive it with fake providers. */
export function resolveAttempts(kind: TaskKind, cfg: RegistryConfig, isAvailable: (providerId: string) => boolean = () => true): Attempt[] {
  const defaults = ROUTE_DEFAULTS[kind];
  const route = cfg.routes[kind];
  const used = new Set<string>();
  const attempts: Attempt[] = [];

  const add = (entry: ProviderEntry | undefined, model: string | null, fromRoute: boolean) => {
    if (!entry || used.has(entry.provider.id) || !model) return;
    used.add(entry.provider.id);
    attempts.push({
      provider: entry.provider,
      model,
      maxTokens: fromRoute && route ? route.maxTokens : defaults.maxTokens,
      temperature: fromRoute && route ? route.temperature : defaults.temperature,
      effort: defaults.effort,
      systemOverride: fromRoute && route ? route.systemPromptOverride : null,
      deadlineMs: defaults.deadlineMs,
    });
  };
  const byDbId = (id: string | null) => (id ? cfg.providers.find((p) => p.provider.dbId === id) : undefined);

  if (route) {
    const primary = byDbId(route.providerId);
    add(primary, primary ? route.model || modelFor(primary, kind) : null, true);
    const fallback = byDbId(route.fallbackProviderId);
    add(fallback, fallback ? modelFor(fallback, kind) : null, true);
  }
  // Only providers that serve this kind (a text-only model never gets a photo),
  // healthy first; a provider marked as the best for this kind leads, then
  // priority decides.
  const rank = (list: ProviderEntry[]) =>
    [...list].sort((a, b) => {
      const pref = (p: ProviderEntry) => (p.preferFor?.includes(kind) ? 1 : 0);
      return pref(b) - pref(a) || (a.priority ?? 0) - (b.priority ?? 0);
    });
  const supports = (p: ProviderEntry) => !p.kinds || p.kinds.includes(kind);
  for (const entry of rank(cfg.providers.filter((p) => p.healthy && supports(p)))) add(entry, modelFor(entry, kind), false);
  for (const entry of rank(cfg.providers.filter((p) => !p.healthy && supports(p)))) add(entry, modelFor(entry, kind), false);

  const open = attempts.filter((a) => isAvailable(a.provider.id));
  // If every provider is cooling down, probe them anyway rather than go dark.
  return open.length > 0 ? open : attempts;
}

/* ── Circuit breaker ──────────────────────────────────────────────────── */

const FAILURE_THRESHOLD = 3;
const COOLDOWN_MS = 60_000;

interface Health {
  fails: number;
  openUntil: number;
}

const g = globalThis as typeof globalThis & { __esAgentHealth?: Map<string, Health> };
const health = (g.__esAgentHealth ??= new Map<string, Health>());

export function isProviderAvailable(providerId: string, now = Date.now()): boolean {
  const h = health.get(providerId);
  return !h || h.openUntil <= now;
}

export function recordProviderFailure(provider: ChatProvider, now = Date.now()): void {
  const h = health.get(provider.id) ?? { fails: 0, openUntil: 0 };
  h.fails += 1;
  if (h.fails >= FAILURE_THRESHOLD) {
    const wasOpen = h.openUntil > 0;
    h.openUntil = now + COOLDOWN_MS;
    if (!wasOpen && provider.dbId) void persistHealth(provider.dbId, "unhealthy", h.fails);
  }
  health.set(provider.id, h);
}

export function recordProviderSuccess(provider: ChatProvider): void {
  const h = health.get(provider.id);
  if (!h) return;
  health.delete(provider.id);
  if (h.openUntil > 0 && provider.dbId) void persistHealth(provider.dbId, "healthy", 0);
}

export function resetProviderHealth(): void {
  health.clear();
}

/* ── Attempt execution ────────────────────────────────────────────────── */

export function toProviderError(e: unknown): ProviderError {
  if (e instanceof ProviderError) return e;
  return new ProviderError("network", e instanceof Error ? e.message : String(e), { retryable: true });
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ProviderError("aborted", "Request cancelled", { retryable: false }));
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new ProviderError("aborted", "Request cancelled", { retryable: false }));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function backoffMs(retry: number, retryAfter: number | null): number {
  if (retryAfter !== null) return retryAfter;
  return Math.min(2_000, 400 * 2 ** retry) + Math.floor(Math.random() * 200);
}

/** Longest Retry-After worth waiting on the same provider before failing over. */
const MAX_RETRY_WAIT_MS = 3_000;

export interface StreamAttemptOptions {
  messages: ChatMessage[];
  tools: ToolSpec[];
  system: SystemPrompt;
  json?: ChatOptions["json"];
  signal?: AbortSignal;
  maxRetries?: number;
  task: TaskKind;
}

/**
 * Streams one attempt, retrying transient failures before any delta has been
 * passed on. Errors after the first delta propagate untouched.
 */
export async function* streamAttempt(attempt: Attempt, o: StreamAttemptOptions): AsyncGenerator<ChatDelta> {
  const maxRetries = o.maxRetries ?? 1;
  const system: SystemPrompt = attempt.systemOverride ? { stable: attempt.systemOverride, context: o.system.context } : o.system;
  for (let retry = 0; ; retry++) {
    let yielded = false;
    const started = Date.now();
    try {
      for await (const delta of attempt.provider.chat(o.messages, o.tools, {
        model: attempt.model,
        system,
        maxTokens: attempt.maxTokens,
        temperature: attempt.temperature,
        effort: attempt.effort,
        json: o.json,
        signal: o.signal,
      })) {
        yielded = true;
        yield delta;
      }
      recordProviderSuccess(attempt.provider);
      return;
    } catch (e) {
      const err = toProviderError(e);
      if (err.kind === "aborted") throw err;
      logProviderFailure({ provider: attempt.provider.id, model: attempt.model, task: o.task, attempt: retry + 1, error: err, latencyMs: Date.now() - started });
      const wait = backoffMs(retry, err.retryAfterMs);
      const retryHere = !yielded && err.retryable && retry < maxRetries && wait <= MAX_RETRY_WAIT_MS;
      if (!retryHere) {
        recordProviderFailure(attempt.provider);
        throw err;
      }
      await sleep(wait, o.signal);
    }
  }
}

/** A signal that fires on the caller's abort or after `ms`, whichever comes first. */
export function deadlineSignal(ms: number, parent?: AbortSignal): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  const onAbort = () => controller.abort();
  if (parent?.aborted) controller.abort();
  else parent?.addEventListener("abort", onAbort, { once: true });
  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timer);
      parent?.removeEventListener("abort", onAbort);
    },
  };
}

export async function attemptsFor(kind: TaskKind): Promise<Attempt[]> {
  return resolveAttempts(kind, await getRegistryConfig(), isProviderAvailable);
}

/* ── One-shot helpers for brief, moderation, verification, generation ── */

export interface Completion<T> {
  value: T;
  provider: ChatProvider;
  model: string;
  usage: Usage;
}

/** First attempt that returns non-empty text, or null when every provider failed. */
export async function completeText(
  kind: TaskKind,
  input: { messages: ChatMessage[]; system: SystemPrompt; signal?: AbortSignal },
  attempts?: Attempt[],
): Promise<Completion<string> | null> {
  for (const attempt of attempts ?? (await attemptsFor(kind))) {
    const { signal, dispose } = deadlineSignal(attempt.deadlineMs, input.signal);
    try {
      let text = "";
      let done: Extract<ChatDelta, { type: "done" }> | null = null;
      for await (const d of streamAttempt(attempt, { ...input, tools: [], signal, task: kind })) {
        if (d.type === "text") text += d.text;
        else done = d;
      }
      if (done && done.stopReason !== "refusal" && text.trim()) {
        return { value: text.trim(), provider: attempt.provider, model: done.model, usage: done.usage };
      }
    } catch (e) {
      if (input.signal?.aborted) return null;
      if (toProviderError(e).kind === "aborted") continue; // our own deadline: next provider
    } finally {
      dispose();
    }
  }
  return null;
}

/**
 * First attempt whose output parses and validates against `schema`. Uses
 * structured outputs where the model supports them; otherwise the JSON is
 * requested in the prompt and extracted. Invalid output fails over.
 */
export async function completeJson<T>(
  kind: TaskKind,
  schema: z.ZodType<T>,
  input: { messages: ChatMessage[]; system: SystemPrompt; signal?: AbortSignal },
  attempts?: Attempt[],
): Promise<Completion<T> | null> {
  const json = { schema: jsonOutputSchema(schema) };
  for (const attempt of attempts ?? (await attemptsFor(kind))) {
    const { signal, dispose } = deadlineSignal(attempt.deadlineMs, input.signal);
    try {
      let done: Extract<ChatDelta, { type: "done" }> | null = null;
      let text = "";
      for await (const d of streamAttempt(attempt, { ...input, tools: [], json, signal, task: kind })) {
        if (d.type === "text") text += d.text;
        else done = d;
      }
      if (!done || done.stopReason === "refusal" || done.stopReason === "max_tokens") continue;
      const parsed = schema.safeParse(extractJsonObject(text || messageText(done.message)));
      if (parsed.success) return { value: parsed.data, provider: attempt.provider, model: done.model, usage: done.usage };
      logProviderFailure({
        provider: attempt.provider.id,
        model: attempt.model,
        task: kind,
        attempt: 1,
        error: new ProviderError("protocol", "Output did not match the expected shape", { retryable: false }),
        latencyMs: 0,
      });
    } catch (e) {
      if (input.signal?.aborted) return null;
      if (toProviderError(e).kind === "aborted") continue;
    } finally {
      dispose();
    }
  }
  return null;
}

/** Cost of one call from the provider's per-1k rates (§21.3 metering). */
export function callCost(provider: ChatProvider, usage: Usage): number {
  return Number(((usage.inputTokens / 1000) * provider.costPer1kIn + (usage.outputTokens / 1000) * provider.costPer1kOut).toFixed(6));
}

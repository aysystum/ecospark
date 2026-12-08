import "server-only";

import { isDemoMode } from "@/lib/env";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { createAnthropicProvider, isOfficialAnthropicHost } from "./anthropic";
import { redactSecrets } from "./errors";
import type { FetchLike } from "./http";
import { createOpenAICompatProvider } from "./openai";
import type { ChatProvider, Effort, ProviderKind, TaskKind } from "./types";

/**
 * Where providers come from (§21.3):
 *
 * 1. Environment, always: ANTHROPIC_API_KEY for the native Anthropic adapter;
 *    AI_OPENAI_COMPAT_BASE_URL + AI_OPENAI_COMPAT_MODEL (+ optional
 *    AI_OPENAI_COMPAT_API_KEY) for any OpenAI-compatible server.
 * 2. In live mode with a service-role key, the `ai_providers` / `ai_routes`
 *    tables, which the admin panel edits. Keys live in Supabase Vault and are
 *    read through the service-role-only `get_ai_provider_key` RPC; a row
 *    whose secret can't be read borrows the matching env key (same host),
 *    and is skipped otherwise.
 *
 * Nothing here ever reaches a client component: the module is server-only
 * and providers expose no key-bearing fields.
 */

export interface ProviderEntry {
  provider: ChatProvider;
  kind: ProviderKind;
  defaultModel: string | null;
  models: string[];
  source: "env" | "db";
  /** False when the database marked it unhealthy: tried last, as a recovery probe. */
  healthy: boolean;
  /** Only these task kinds may route here, so a text-only model never receives an image. */
  kinds?: TaskKind[];
  /** Per-kind model override: a provider's vision model is usually not its text model. */
  modelsByKind?: Partial<Record<TaskKind, string>>;
  /** Lower runs first among providers of equal health. */
  priority?: number;
  /** This provider is tried first for these kinds, regardless of priority. */
  preferFor?: TaskKind[];
}

export const ALL_TASK_KINDS: TaskKind[] = ["chat", "brief", "moderate", "verify_photo", "generate_tasks"];

export interface RouteRow {
  providerId: string | null;
  model: string | null;
  temperature: number;
  maxTokens: number;
  systemPromptOverride: string | null;
  fallbackProviderId: string | null;
}

export interface RegistryConfig {
  providers: ProviderEntry[];
  routes: Partial<Record<TaskKind, RouteRow>>;
}

/** Per-kind defaults: model choice, output budget, thinking depth, overall deadline. */
export interface RouteDefaults {
  anthropicModel: string;
  maxTokens: number;
  temperature: number;
  effort: Effort;
  deadlineMs: number;
}

export const ROUTE_DEFAULTS: Record<TaskKind, RouteDefaults> = {
  chat: { anthropicModel: "claude-sonnet-5-5", maxTokens: 4_096, temperature: 0.7, effort: "low", deadlineMs: 60_000 },
  brief: { anthropicModel: "claude-haiku-5-5", maxTokens: 1_024, temperature: 0.5, effort: "low", deadlineMs: 15_000 },
  moderate: { anthropicModel: "claude-haiku-5-5", maxTokens: 1_024, temperature: 0, effort: "low", deadlineMs: 10_000 },
  verify_photo: { anthropicModel: "claude-sonnet-5-5", maxTokens: 2_048, temperature: 0.1, effort: "medium", deadlineMs: 45_000 },
  generate_tasks: { anthropicModel: "claude-sonnet-5-5", maxTokens: 8_000, temperature: 0.9, effort: "medium", deadlineMs: 90_000 },
};

/** ai_routes.purpose for each task kind. */
export const ROUTE_PURPOSE: Record<TaskKind, string> = {
  chat: "chat",
  brief: "summary",
  verify_photo: "task_verify",
  generate_tasks: "task_gen",
  moderate: "moderation",
};

/* ── Environment ──────────────────────────────────────────────────────── */

/**
 * A named OpenAI-compatible provider from the environment, discovered by its
 * `AI_PROVIDER_<NAME>_BASE_URL` variable:
 *
 *   AI_PROVIDER_GROQ_BASE_URL, _API_KEY, _MODEL, _VISION_MODEL,
 *   _PRIORITY (lower first), _LABEL
 *
 * Several can be defined; they become one ordered fallback chain, and the ones
 * with a vision model are the only candidates for photo verification.
 */
export interface CompatEnvProvider {
  key: string;
  label: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  visionModel: string;
  priority: number;
  prefer: TaskKind[];
}

export function readCompatProviders(env: Record<string, string | undefined> = process.env): CompatEnvProvider[] {
  const out: CompatEnvProvider[] = [];
  for (const name of Object.keys(env)) {
    const match = /^AI_PROVIDER_([A-Z0-9]+)_BASE_URL$/.exec(name);
    if (!match) continue;
    const key = match[1];
    const baseUrl = (env[name] ?? "").trim();
    const model = (env[`AI_PROVIDER_${key}_MODEL`] ?? "").trim();
    if (!baseUrl || !model || !hostOf(baseUrl)) continue;
    const priority = Number(env[`AI_PROVIDER_${key}_PRIORITY`]);
    const prefer = (env[`AI_PROVIDER_${key}_PREFER`] ?? "")
      .split(",")
      .map((k) => k.trim())
      .filter((k): k is TaskKind => (ALL_TASK_KINDS as string[]).includes(k));
    out.push({
      key,
      label: (env[`AI_PROVIDER_${key}_LABEL`] ?? key).trim() || key,
      baseUrl,
      apiKey: (env[`AI_PROVIDER_${key}_API_KEY`] ?? "").trim(),
      model,
      visionModel: (env[`AI_PROVIDER_${key}_VISION_MODEL`] ?? "").trim(),
      priority: Number.isFinite(priority) && priority > 0 ? priority : 100,
      prefer,
    });
  }
  return out.sort((a, b) => a.priority - b.priority);
}

export interface EnvConfig {
  anthropicKey: string;
  compatBaseUrl: string;
  compatKey: string;
  compatModel: string;
  compat: CompatEnvProvider[];
}

export function readEnvConfig(env: Record<string, string | undefined> = process.env): EnvConfig {
  return {
    anthropicKey: (env.ANTHROPIC_API_KEY ?? "").trim(),
    compatBaseUrl: (env.AI_OPENAI_COMPAT_BASE_URL ?? "").trim(),
    compatKey: (env.AI_OPENAI_COMPAT_API_KEY ?? "").trim(),
    compatModel: (env.AI_OPENAI_COMPAT_MODEL ?? "").trim(),
    compat: readCompatProviders(env),
  };
}

function hostOf(url: string): string {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return "";
  }
}

function isLocalHost(url: string): boolean {
  const host = hostOf(url).split(":")[0];
  return host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0" || host === "::1" || host.endsWith(".local");
}

export function envProviderEntries(cfg: EnvConfig, fetchImpl?: FetchLike): ProviderEntry[] {
  const out: ProviderEntry[] = [];
  if (cfg.anthropicKey) {
    out.push({
      provider: createAnthropicProvider({ id: "env:anthropic", label: "Anthropic", dbId: null, apiKey: cfg.anthropicKey, fetchImpl }),
      kind: "anthropic",
      defaultModel: null,
      models: [],
      source: "env",
      healthy: true,
    });
  }
  if (cfg.compatBaseUrl && cfg.compatModel && hostOf(cfg.compatBaseUrl)) {
    out.push({
      provider: createOpenAICompatProvider({
        id: "env:openai-compat",
        label: hostOf(cfg.compatBaseUrl) || "OpenAI-compatible",
        dbId: null,
        baseUrl: cfg.compatBaseUrl,
        apiKey: cfg.compatKey || undefined,
        fetchImpl,
      }),
      kind: "openai",
      defaultModel: cfg.compatModel,
      models: [cfg.compatModel],
      source: "env",
      healthy: true,
    });
  }

  // Named providers: one entry each, in priority order. A provider without a
  // vision model is simply never routed a photo.
  for (const p of cfg.compat) {
    const vision = Boolean(p.visionModel);
    out.push({
      provider: createOpenAICompatProvider({
        id: `env:${p.key.toLowerCase()}`,
        label: p.label,
        dbId: null,
        baseUrl: p.baseUrl,
        apiKey: p.apiKey || undefined,
        fetchImpl,
      }),
      kind: "openai",
      defaultModel: p.model,
      models: vision ? [p.model, p.visionModel] : [p.model],
      modelsByKind: vision ? { verify_photo: p.visionModel } : undefined,
      kinds: vision ? ALL_TASK_KINDS : ALL_TASK_KINDS.filter((k) => k !== "verify_photo"),
      priority: p.priority,
      preferFor: p.prefer,
      source: "env",
      healthy: true,
    });
  }
  return out;
}

/* ── Database (live mode) ─────────────────────────────────────────────── */

interface ProviderRow {
  id: string;
  name: string;
  base_url: string;
  api_key_secret_id: string | null;
  priority: number;
  default_model: string | null;
  models: unknown;
  headers: unknown;
  cost_per_1k_in: number | string | null;
  cost_per_1k_out: number | string | null;
  health_status: string;
}

interface RouteDbRow {
  purpose: string;
  provider_id: string | null;
  model: string | null;
  temperature: number | string | null;
  max_tokens: number | null;
  system_prompt_override: string | null;
  fallback_provider_id: string | null;
}

const FORBIDDEN_HEADERS = new Set(["authorization", "x-api-key", "api-key", "cookie", "host", "content-length"]);

/** Extra headers from the admin panel: strings only, never credentials. */
export function sanitizeHeaders(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const name = k.trim().toLowerCase();
    if (!name || FORBIDDEN_HEADERS.has(name) || typeof v !== "string" || !/^[a-z0-9-]+$/.test(name)) continue;
    out[name] = v;
  }
  return out;
}

function modelList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((m) => (typeof m === "string" ? m : m && typeof m === "object" && typeof (m as { id?: unknown }).id === "string" ? (m as { id: string }).id : null))
    .filter((m): m is string => Boolean(m));
}

/** Decides which adapter speaks to a stored provider: Anthropic's own host gets the native one. */
export function providerKindFor(baseUrl: string): ProviderKind {
  const host = hostOf(baseUrl).split(":")[0];
  return host === "anthropic.com" || host.endsWith(".anthropic.com") ? "anthropic" : "openai";
}

function sameEndpoint(a: string, b: string): boolean {
  const norm = (u: string) => u.trim().replace(/\/+$/, "").toLowerCase();
  return Boolean(a && b) && norm(a) === norm(b);
}

async function resolveKey(row: ProviderRow, kind: ProviderKind, env: EnvConfig): Promise<string | null> {
  const admin = getAdminSupabase();
  if (admin && row.api_key_secret_id) {
    const { data, error } = await admin.rpc("get_ai_provider_key", { p_provider: row.id });
    if (!error && typeof data === "string" && data.length > 0) return data;
  }
  if (kind === "anthropic" && env.anthropicKey && isOfficialAnthropicHost(row.base_url)) return env.anthropicKey;
  if (kind === "openai" && env.compatKey && sameEndpoint(row.base_url, env.compatBaseUrl)) return env.compatKey;
  if (kind === "openai" && isLocalHost(row.base_url)) return "";
  return null;
}

export async function loadDbConfig(env: EnvConfig): Promise<RegistryConfig | null> {
  if (isDemoMode) return null;
  const admin = getAdminSupabase();
  if (!admin) return null;

  const [providersRes, routesRes] = await Promise.all([
    admin
      .from("ai_providers")
      .select("id, name, base_url, api_key_secret_id, priority, default_model, models, headers, cost_per_1k_in, cost_per_1k_out, health_status")
      .eq("enabled", true)
      .order("priority", { ascending: true }),
    admin.from("ai_routes").select("purpose, provider_id, model, temperature, max_tokens, system_prompt_override, fallback_provider_id"),
  ]);
  if (providersRes.error || routesRes.error) {
    console.warn("[agent] could not read AI provider config", redactSecrets((providersRes.error ?? routesRes.error)?.message ?? "unknown"));
    return null;
  }

  const rows = (providersRes.data ?? []) as ProviderRow[];
  const providers: ProviderEntry[] = [];
  for (const row of rows) {
    const kind = providerKindFor(row.base_url);
    const key = await resolveKey(row, kind, env);
    if (key === null) continue; // no usable credential: never call it
    const common = {
      id: `db:${row.id}`,
      label: row.name,
      dbId: row.id,
      extraHeaders: sanitizeHeaders(row.headers),
      costPer1kIn: Number(row.cost_per_1k_in ?? 0),
      costPer1kOut: Number(row.cost_per_1k_out ?? 0),
    };
    providers.push({
      provider:
        kind === "anthropic"
          ? createAnthropicProvider({ ...common, apiKey: key, baseUrl: row.base_url })
          : createOpenAICompatProvider({ ...common, apiKey: key || undefined, baseUrl: row.base_url }),
      kind,
      defaultModel: row.default_model,
      models: modelList(row.models),
      source: "db",
      healthy: row.health_status !== "unhealthy",
    });
  }

  const routes: Partial<Record<TaskKind, RouteRow>> = {};
  for (const r of (routesRes.data ?? []) as RouteDbRow[]) {
    const kind = (Object.keys(ROUTE_PURPOSE) as TaskKind[]).find((k) => ROUTE_PURPOSE[k] === r.purpose);
    if (!kind) continue;
    routes[kind] = {
      providerId: r.provider_id,
      model: r.model,
      temperature: Number(r.temperature ?? ROUTE_DEFAULTS[kind].temperature),
      maxTokens: r.max_tokens ?? ROUTE_DEFAULTS[kind].maxTokens,
      systemPromptOverride: r.system_prompt_override,
      fallbackProviderId: r.fallback_provider_id,
    };
  }
  return { providers, routes };
}

/** Best-effort health write-back on state changes only (never on every call). */
export async function persistHealth(dbId: string, status: "healthy" | "unhealthy", consecutiveFails: number): Promise<void> {
  const admin = getAdminSupabase();
  if (!admin || isDemoMode) return;
  const { error } = await admin
    .from("ai_providers")
    .update({ health_status: status, consecutive_fails: consecutiveFails, last_checked_at: new Date().toISOString() })
    .eq("id", dbId);
  if (error) console.warn("[agent] could not record provider health", redactSecrets(error.message));
}

/* ── Cached assembly ──────────────────────────────────────────────────── */

const CONFIG_TTL_MS = 60_000;
let cached: { at: number; value: RegistryConfig } | null = null;

/** Database providers first (by priority), then env providers. Cached for a minute. */
export async function getRegistryConfig(): Promise<RegistryConfig> {
  const now = Date.now();
  if (cached && now - cached.at < CONFIG_TTL_MS) return cached.value;
  const env = readEnvConfig();
  let db: RegistryConfig | null = null;
  try {
    db = await loadDbConfig(env);
  } catch (e) {
    console.warn("[agent] provider table lookup failed", redactSecrets(e instanceof Error ? e.message : String(e)));
  }
  const value: RegistryConfig = {
    providers: [...(db?.providers ?? []), ...envProviderEntries(env)],
    routes: db?.routes ?? {},
  };
  cached = { at: now, value };
  return value;
}

/** Drops the cached config (admin edits, tests). */
export function resetRegistryConfig(): void {
  cached = null;
}

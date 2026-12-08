import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.mock("server-only", () => ({}));

import { envProviderEntries, providerKindFor, readEnvConfig, sanitizeHeaders, type ProviderEntry, type RegistryConfig } from "@/lib/agent/providers/config";
import { ProviderError } from "@/lib/agent/providers/errors";
import {
  completeJson,
  completeText,
  isProviderAvailable,
  recordProviderFailure,
  resetProviderHealth,
  resolveAttempts,
  streamAttempt,
  type Attempt,
} from "@/lib/agent/providers/registry";
import { EMPTY_USAGE, type ChatDelta, type ChatProvider, type ProviderKind, type StopReason } from "@/lib/agent/providers/types";
import { collect } from "./fixtures";

type Step = { text?: string; stop?: StopReason; error?: ProviderError; errorAfterText?: ProviderError };

function fake(id: string, kind: ProviderKind, steps: Step[], dbId: string | null = null) {
  const log: string[] = [];
  const provider: ChatProvider = {
    id,
    kind,
    label: id,
    dbId,
    costPer1kIn: 0,
    costPer1kOut: 0,
    async *chat(_messages, _tools, opts): AsyncGenerator<ChatDelta> {
      const step = steps[Math.min(log.length, steps.length - 1)];
      log.push(opts.model);
      if (step.error) throw step.error;
      const text = step.text ?? `${id} answered`;
      yield { type: "text", text };
      if (step.errorAfterText) throw step.errorAfterText;
      yield { type: "done", stopReason: step.stop ?? "end_turn", message: { role: "assistant", content: text }, toolCalls: [], usage: EMPTY_USAGE, model: opts.model };
    },
  };
  return { provider, log };
}

function entry(p: ChatProvider, extra: Partial<ProviderEntry> = {}): ProviderEntry {
  return { provider: p, kind: p.kind, defaultModel: null, models: [], source: p.dbId ? "db" : "env", healthy: true, ...extra };
}

const attempt = (provider: ChatProvider, model = "m"): Attempt => ({
  provider,
  model,
  maxTokens: 100,
  temperature: 0.5,
  effort: "low",
  systemOverride: null,
  deadlineMs: 5_000,
});

const http = (status: number) => new ProviderError("http", `HTTP ${status}`, { status, retryable: status === 429 || status >= 500 });
const input = { messages: [{ role: "user" as const, content: "hi" }], system: { stable: "s" } };

beforeEach(() => resetProviderHealth());

describe("route resolution", () => {
  it("returns nothing when no provider is configured, so the local tier answers", () => {
    expect(resolveAttempts("chat", { providers: [], routes: {} })).toEqual([]);
  });

  it("orders env providers and picks the cheap model for cheap routes", () => {
    const a = fake("env:anthropic", "anthropic", [{}]).provider;
    const o = fake("env:openai-compat", "openai", [{}]).provider;
    const cfg: RegistryConfig = { providers: [entry(a), entry(o, { defaultModel: "llama-3.3-70b", models: ["llama-3.3-70b"] })], routes: {} };
    expect(resolveAttempts("chat", cfg).map((x) => [x.provider.id, x.model])).toEqual([
      ["env:anthropic", "claude-sonnet-5-5"],
      ["env:openai-compat", "llama-3.3-70b"],
    ]);
    expect(resolveAttempts("brief", cfg)[0].model).toBe("claude-haiku-5-5");
    expect(resolveAttempts("moderate", cfg)[0].model).toBe("claude-haiku-5-5");
    expect(resolveAttempts("verify_photo", cfg)[0].effort).toBe("medium");
  });

  it("tries the route's provider, then its fallback, then the rest, without repeats", () => {
    const p1 = fake("db:1", "openai", [{}], "1").provider;
    const p2 = fake("db:2", "anthropic", [{}], "2").provider;
    const p3 = fake("db:3", "openai", [{}], "3").provider;
    const env = fake("env:anthropic", "anthropic", [{}]).provider;
    const cfg: RegistryConfig = {
      providers: [entry(p1, { defaultModel: "gpt-x" }), entry(p2), entry(p3, { defaultModel: "mixtral" }), entry(env)],
      routes: { chat: { providerId: "3", model: "mixtral-large", temperature: 0.2, maxTokens: 777, systemPromptOverride: "Override", fallbackProviderId: "2" } },
    };
    const order = resolveAttempts("chat", cfg);
    expect(order.map((x) => [x.provider.id, x.model])).toEqual([
      ["db:3", "mixtral-large"],
      ["db:2", "claude-sonnet-5-5"],
      ["db:1", "gpt-x"],
      ["env:anthropic", "claude-sonnet-5-5"],
    ]);
    expect(order[0]).toMatchObject({ temperature: 0.2, maxTokens: 777, systemOverride: "Override" });
    expect(order[2]).toMatchObject({ maxTokens: 4096, systemOverride: null });
  });

  it("skips providers with no model and puts database-unhealthy ones last", () => {
    const noModel = fake("db:x", "openai", [{}], "x").provider;
    const sick = fake("db:sick", "anthropic", [{}], "sick").provider;
    const ok = fake("env:openai-compat", "openai", [{}]).provider;
    const cfg: RegistryConfig = { providers: [entry(noModel), entry(sick, { healthy: false }), entry(ok, { defaultModel: "qwen" })], routes: {} };
    expect(resolveAttempts("chat", cfg).map((x) => x.provider.id)).toEqual(["env:openai-compat", "db:sick"]);
  });

  it("skips providers whose circuit is open, but probes when every circuit is open", () => {
    const a = fake("a", "anthropic", [{}]).provider;
    const b = fake("b", "anthropic", [{}]).provider;
    const cfg: RegistryConfig = { providers: [entry(a), entry(b)], routes: {} };
    for (let i = 0; i < 3; i++) recordProviderFailure(a);
    expect(isProviderAvailable("a")).toBe(false);
    expect(resolveAttempts("chat", cfg, isProviderAvailable).map((x) => x.provider.id)).toEqual(["b"]);
    for (let i = 0; i < 3; i++) recordProviderFailure(b);
    expect(resolveAttempts("chat", cfg, isProviderAvailable).map((x) => x.provider.id)).toEqual(["a", "b"]);
    expect(isProviderAvailable("a", Date.now() + 61_000)).toBe(true);
  });
});

describe("attempt execution", () => {
  it("retries a transient failure before the first byte", async () => {
    const f = fake("a", "anthropic", [{ error: http(503) }, { text: "second try" }]);
    const deltas = await collect(streamAttempt(attempt(f.provider), { ...input, tools: [], task: "chat" }));
    expect(deltas[0]).toEqual({ type: "text", text: "second try" });
    expect(f.log).toHaveLength(2);
  });

  it("does not retry a request the provider rejected", async () => {
    const f = fake("a", "anthropic", [{ error: http(400) }, { text: "never" }]);
    await expect(collect(streamAttempt(attempt(f.provider), { ...input, tools: [], task: "chat" }))).rejects.toMatchObject({ status: 400 });
    expect(f.log).toHaveLength(1);
  });

  it("never retries once text has been streamed", async () => {
    const f = fake("a", "anthropic", [{ text: "partial", errorAfterText: http(500) }, { text: "duplicate" }]);
    const seen: ChatDelta[] = [];
    await expect(
      (async () => {
        for await (const d of streamAttempt(attempt(f.provider), { ...input, tools: [], task: "chat" })) seen.push(d);
      })(),
    ).rejects.toMatchObject({ status: 500 });
    expect(seen).toEqual([{ type: "text", text: "partial" }]);
    expect(f.log).toHaveLength(1);
  });
});

describe("fallback order for one-shot tasks", () => {
  it("fails over to the next provider when the first keeps failing", async () => {
    const first = fake("first", "anthropic", [{ error: http(500) }]);
    const second = fake("second", "openai", [{ text: "from second" }]);
    const result = await completeText("brief", input, [attempt(first.provider, "claude-haiku-5-5"), attempt(second.provider, "llama")]);
    expect(result?.value).toBe("from second");
    expect(result?.provider.id).toBe("second");
    expect(first.log).toEqual(["claude-haiku-5-5", "claude-haiku-5-5"]);
    expect(second.log).toEqual(["llama"]);
  });

  it("treats a refusal as a miss and moves on", async () => {
    const first = fake("first", "anthropic", [{ text: "", stop: "refusal" }]);
    const second = fake("second", "openai", [{ text: "fine" }]);
    expect((await completeText("brief", input, [attempt(first.provider), attempt(second.provider)]))?.value).toBe("fine");
  });

  it("returns null when every provider fails, so the deterministic tier takes over", async () => {
    const only = fake("only", "anthropic", [{ error: http(401) }]);
    expect(await completeText("brief", input, [attempt(only.provider)])).toBeNull();
    expect(await completeText("brief", input, [])).toBeNull();
  });

  it("fails over when JSON output does not validate", async () => {
    const schema = z.object({ verdict: z.enum(["allow", "review", "block"]), reasons: z.array(z.string()) });
    const sloppy = fake("sloppy", "openai", [{ text: "Sure! The verdict is allow." }]);
    const good = fake("good", "anthropic", [{ text: '```json\n{"verdict":"review","reasons":["link"]}\n```' }]);
    const result = await completeJson("moderate", schema, input, [attempt(sloppy.provider), attempt(good.provider)]);
    expect(result?.value).toEqual({ verdict: "review", reasons: ["link"] });
    expect(result?.provider.id).toBe("good");
  });
});

describe("environment config", () => {
  it("lights up providers only when their variables are set", () => {
    expect(envProviderEntries(readEnvConfig({}))).toEqual([]);
    const both = envProviderEntries(
      readEnvConfig({ ANTHROPIC_API_KEY: "sk-ant-x", AI_OPENAI_COMPAT_BASE_URL: "https://api.groq.com/openai/v1", AI_OPENAI_COMPAT_MODEL: "llama-3.3-70b" }),
    );
    expect(both.map((e) => [e.provider.id, e.kind, e.defaultModel])).toEqual([
      ["env:anthropic", "anthropic", null],
      ["env:openai-compat", "openai", "llama-3.3-70b"],
    ]);
    // A base URL without a model is not enough to call anything.
    expect(envProviderEntries(readEnvConfig({ AI_OPENAI_COMPAT_BASE_URL: "https://x.example/v1" }))).toEqual([]);
  });

  it("strips credentials from admin-supplied headers", () => {
    expect(sanitizeHeaders({ Authorization: "Bearer x", "x-api-key": "k", "HTTP-Referer": "https://ecospark.app", "X-Title": "EcoSpark", n: 3 })).toEqual({
      "http-referer": "https://ecospark.app",
      "x-title": "EcoSpark",
    });
  });

  it("uses the native adapter only for Anthropic's own host", () => {
    expect(providerKindFor("https://api.anthropic.com")).toBe("anthropic");
    expect(providerKindFor("https://openrouter.ai/api/v1")).toBe("openai");
    expect(providerKindFor("https://notanthropic.com/v1")).toBe("openai");
  });
});

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  ANTHROPIC_API_VERSION,
  ANTHROPIC_FALLBACK_BETA,
  anthropicMessagesUrl,
  buildAnthropicHeaders,
  buildAnthropicRequest,
  createAnthropicProvider,
  streamAnthropicTurn,
  supportsServerFallback,
  toAnthropicMessages,
} from "@/lib/agent/providers/anthropic";
import { ProviderError } from "@/lib/agent/providers/errors";
import type { ChatDelta, ChatOptions } from "@/lib/agent/providers/types";
import {
  ANTHROPIC_FALLBACK_TURN,
  ANTHROPIC_OVERLOADED,
  ANTHROPIC_REFUSAL_TURN,
  ANTHROPIC_TEXT_TURN,
  ANTHROPIC_TOOL_TURN,
  ANTHROPIC_TRUNCATED,
  byteChunks,
  collect,
  source,
} from "./fixtures";

type Done = Extract<ChatDelta, { type: "done" }>;

async function run(text: string, chunkSize = 7) {
  const deltas = await collect(streamAnthropicTurn(source(byteChunks(text, chunkSize)), "fallback-model"));
  const done = deltas.find((d): d is Done => d.type === "done");
  const streamed = deltas.filter((d): d is Extract<ChatDelta, { type: "text" }> => d.type === "text").map((d) => d.text).join("");
  return { deltas, done: done!, streamed };
}

const baseOpts: ChatOptions = {
  model: "claude-sonnet-5-5",
  system: { stable: "You are Rill.", context: "<user_context>balance 4120</user_context>" },
  maxTokens: 4096,
  temperature: 0.7,
  effort: "low",
};

describe("Anthropic SSE parsing", () => {
  it("streams text and assembles a tool call from input_json_delta fragments", async () => {
    for (const size of [1, 7, 64, 4096]) {
      const { done, streamed } = await run(ANTHROPIC_TOOL_TURN, size);
      expect(streamed).toBe("Let me check today’s list — one sec.");
      expect(done.stopReason).toBe("tool_use");
      expect(done.model).toBe("claude-sonnet-5-5");
      expect(done.toolCalls).toEqual([{ id: "toolu_01", name: "explain_task", input: { task_id: "t1" } }]);
      expect(done.usage).toEqual({ inputTokens: 812, outputTokens: 87, cacheReadTokens: 640, cacheWriteTokens: 0 });
    }
  });

  it("keeps thinking blocks with their signature, in order, for replay", async () => {
    const { done } = await run(ANTHROPIC_TOOL_TURN);
    expect(done.message.role).toBe("assistant");
    expect(done.message.content).toEqual([
      { type: "opaque", provider: "anthropic", block: { type: "thinking", thinking: "", signature: "EqQBCkYIBxgCKkBsig==" } },
      { type: "text", text: "Let me check today’s list — one sec." },
      { type: "tool_call", id: "toolu_01", name: "explain_task", input: { task_id: "t1" } },
    ]);
  });

  it("parses CRLF-framed streams identically", async () => {
    const crlf = ANTHROPIC_TEXT_TURN.replace(/\n/g, "\r\n");
    const { done, streamed } = await run(crlf, 3);
    expect(streamed).toBe("Two tasks left.");
    expect(done.stopReason).toBe("end_turn");
    expect(done.toolCalls).toEqual([]);
  });

  it("reports a refusal and runs no tools", async () => {
    const { done, streamed } = await run(ANTHROPIC_REFUSAL_TURN);
    expect(streamed).toBe("");
    expect(done.stopReason).toBe("refusal");
    expect(done.toolCalls).toEqual([]);
  });

  it("applies the fallback echo rules: only text survives before the boundary", async () => {
    const { done, streamed } = await run(ANTHROPIC_FALLBACK_TURN);
    expect(streamed).toBe("Here is your balance.");
    expect(done.toolCalls.map((c) => c.id)).toEqual(["toolu_ok"]);
    expect(done.message.content).toEqual([
      { type: "text", text: "Here is " },
      { type: "opaque", provider: "anthropic", block: { type: "fallback", from: { model: "claude-sonnet-5-5" }, to: { model: "claude-sonnet-5" } } },
      { type: "text", text: "your balance." },
      { type: "tool_call", id: "toolu_ok", name: "get_streak", input: {} },
    ]);
  });

  it("turns an in-stream overloaded error into a retryable provider error", async () => {
    await expect(run(ANTHROPIC_OVERLOADED)).rejects.toMatchObject({ kind: "http", status: 529, retryable: true });
  });

  it("rejects a stream that ends before message_stop", async () => {
    const err = await run(ANTHROPIC_TRUNCATED).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err).toMatchObject({ kind: "protocol", retryable: true });
  });

  it("flags tool input that is not valid JSON instead of guessing", async () => {
    const broken = ANTHROPIC_TOOL_TURN.replace('"partial_json":"id\\": \\"t1\\"}"', '"partial_json":"id\\": t1}"');
    expect(broken).not.toBe(ANTHROPIC_TOOL_TURN);
    const { done } = await run(broken);
    expect(done.toolCalls[0].input).toEqual({});
    expect(done.toolCalls[0].inputError).toMatch(/not valid JSON/);
  });
});

describe("Anthropic request building", () => {
  it("never sends sampling parameters and sets effort on supporting models", () => {
    const body = buildAnthropicRequest([{ role: "user", content: "hi" }], [], baseOpts, { official: true });
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("top_p");
    expect(body).not.toHaveProperty("top_k");
    expect(body.output_config).toEqual({ effort: "low" });
    expect(body.stream).toBe(true);
    expect(body.max_tokens).toBe(4096);
  });

  it("caches the stable system block and keeps the live context after it", () => {
    const body = buildAnthropicRequest([{ role: "user", content: "hi" }], [], baseOpts, { official: true });
    expect(body.system).toEqual([
      { type: "text", text: "You are Rill.", cache_control: { type: "ephemeral" } },
      { type: "text", text: "<user_context>balance 4120</user_context>" },
    ]);
  });

  it("enables server-side refusal fallback only on the official host for supporting models", () => {
    expect(buildAnthropicRequest([], [], baseOpts, { official: true }).fallbacks).toBe("default");
    expect(buildAnthropicRequest([], [], baseOpts, { official: false })).not.toHaveProperty("fallbacks");
    expect(buildAnthropicRequest([], [], { ...baseOpts, model: "claude-haiku-5-5" }, { official: true })).not.toHaveProperty("fallbacks");
    expect(supportsServerFallback("claude-sonnet-5-5")).toBe(true);
    expect(supportsServerFallback("claude-haiku-5-5")).toBe(false);

    const body = buildAnthropicRequest([], [], baseOpts, { official: true });
    const headers = buildAnthropicHeaders("sk-ant-test", body);
    expect(headers["anthropic-version"]).toBe(ANTHROPIC_API_VERSION);
    expect(headers["anthropic-beta"]).toBe(ANTHROPIC_FALLBACK_BETA);
    expect(buildAnthropicHeaders("k", buildAnthropicRequest([], [], baseOpts, { official: false }))).not.toHaveProperty("anthropic-beta");
  });

  it("omits effort and structured output for models that do not take them", () => {
    const body = buildAnthropicRequest([], [], { ...baseOpts, model: "claude-3-5-haiku-latest", json: { schema: { type: "object" } } }, { official: true });
    expect(body).not.toHaveProperty("output_config");
  });

  it("requests JSON output with unsupported schema keywords stripped", () => {
    const schema = {
      type: "object",
      properties: { verdict: { type: "string", enum: ["allow", "block"] }, reason: { type: "string", maxLength: 200 }, pattern: { type: "number", minimum: 0 } },
      required: ["verdict"],
      additionalProperties: false,
    };
    const body = buildAnthropicRequest([], [], { ...baseOpts, model: "claude-haiku-5-5", json: { schema } }, { official: true });
    expect(body.output_config).toEqual({
      effort: "low",
      format: {
        type: "json_schema",
        schema: {
          type: "object",
          properties: { verdict: { type: "string", enum: ["allow", "block"] }, reason: { type: "string" }, pattern: { type: "number" } },
          required: ["verdict"],
          additionalProperties: false,
        },
      },
    });
  });

  it("marks tools for eager input streaming on the official host only", () => {
    const tool = { name: "get_balance", description: "Balance", inputSchema: { type: "object", properties: {}, additionalProperties: false } };
    const official = buildAnthropicRequest([], [tool], baseOpts, { official: true }) as { tools: Record<string, unknown>[] };
    expect(official.tools[0]).toEqual({ name: "get_balance", description: "Balance", input_schema: tool.inputSchema, eager_input_streaming: true });
    const proxy = buildAnthropicRequest([], [tool], baseOpts, { official: false }) as { tools: Record<string, unknown>[] };
    expect(proxy.tools[0]).not.toHaveProperty("eager_input_streaming");
  });

  it("maps images, tool calls and grouped tool results to Messages API blocks", () => {
    const wire = toAnthropicMessages([
      { role: "user", content: [{ type: "text", text: "Is this my bike?" }, { type: "image", mediaType: "image/jpeg", data: "AAAA" }] },
      {
        role: "assistant",
        content: [
          { type: "opaque", provider: "anthropic", block: { type: "thinking", thinking: "", signature: "s" } },
          { type: "tool_call", id: "a", name: "get_balance", input: {} },
          { type: "tool_call", id: "b", name: "get_streak", input: {} },
        ],
      },
      { role: "user", content: [{ type: "tool_result", toolCallId: "a", name: "get_balance", content: "{}" }] },
      { role: "user", content: [{ type: "tool_result", toolCallId: "b", name: "get_streak", content: "nope", isError: true }] },
      { role: "user", content: "" },
    ]);
    expect(wire).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "Is this my bike?" },
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AAAA" } },
        ],
      },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "", signature: "s" },
          { type: "tool_use", id: "a", name: "get_balance", input: {} },
          { type: "tool_use", id: "b", name: "get_streak", input: {} },
        ],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "a", content: "{}" },
          { type: "tool_result", tool_use_id: "b", content: "nope", is_error: true },
        ],
      },
    ]);
  });

  it("normalises base URLs to the messages endpoint", () => {
    expect(anthropicMessagesUrl("https://api.anthropic.com")).toBe("https://api.anthropic.com/v1/messages");
    expect(anthropicMessagesUrl("https://api.anthropic.com/v1/")).toBe("https://api.anthropic.com/v1/messages");
    expect(anthropicMessagesUrl("https://gw.example.com/v1/messages")).toBe("https://gw.example.com/v1/messages");
  });
});

describe("Anthropic provider over a fake fetch", () => {
  it("posts to the messages endpoint with the key header and streams the reply", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(new Blob([ANTHROPIC_TEXT_TURN]).stream(), { status: 200, headers: { "content-type": "text/event-stream" } });
    };
    const provider = createAnthropicProvider({ id: "env:anthropic", label: "Anthropic", dbId: null, apiKey: "sk-ant-secret", fetchImpl });
    const deltas = await collect(provider.chat([{ role: "user", content: "hi" }], [], { ...baseOpts, model: "claude-haiku-5-5" }));
    expect(deltas.at(-1)).toMatchObject({ type: "done", stopReason: "end_turn" });
    expect(calls[0].url).toBe("https://api.anthropic.com/v1/messages");
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("sk-ant-secret");
    expect(JSON.parse(String(calls[0].init.body)).model).toBe("claude-haiku-5-5");
  });

  it("classifies HTTP errors and scrubs keys from messages", async () => {
    const fetchImpl = async () =>
      new Response(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "slow down, key sk-ant-abcdefghijklmnop" } }), {
        status: 429,
        headers: { "retry-after": "2" },
      });
    const provider = createAnthropicProvider({ id: "env:anthropic", label: "Anthropic", dbId: null, apiKey: "k", fetchImpl });
    const err = (await collect(provider.chat([{ role: "user", content: "hi" }], [], baseOpts)).catch((e: unknown) => e)) as ProviderError;
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.status).toBe(429);
    expect(err.retryable).toBe(true);
    expect(err.retryAfterMs).toBe(2000);
    expect(err.message).not.toContain("sk-ant-abcdefghijklmnop");
    expect(err.message).toContain("[redacted]");
  });
});

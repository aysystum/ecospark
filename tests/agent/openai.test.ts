import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { ProviderError } from "@/lib/agent/providers/errors";
import { buildOpenAIRequest, chatCompletionsUrl, createOpenAICompatProvider, streamOpenAITurn, toOpenAIMessages } from "@/lib/agent/providers/openai";
import type { ChatDelta, ChatOptions } from "@/lib/agent/providers/types";
import { OPENAI_ERROR_CHUNK, OPENAI_INDEXLESS_TOOL, OPENAI_TEXT_TURN, OPENAI_TOOL_TURN, OPENAI_TRUNCATED, byteChunks, collect, source } from "./fixtures";

type Done = Extract<ChatDelta, { type: "done" }>;

async function run(text: string, chunkSize = 5) {
  const deltas = await collect(streamOpenAITurn(source(byteChunks(text, chunkSize)), "fallback-model"));
  const done = deltas.find((d): d is Done => d.type === "done")!;
  const streamed = deltas.filter((d): d is Extract<ChatDelta, { type: "text" }> => d.type === "text").map((d) => d.text).join("");
  return { done, streamed };
}

const opts: ChatOptions = {
  model: "llama-3.3-70b",
  system: { stable: "You are Fern.", context: "<user_context>streak 23</user_context>" },
  maxTokens: 1024,
  temperature: 0.7,
};

describe("OpenAI-compatible SSE parsing", () => {
  it("streams text and assembles interleaved tool-call fragments by index", async () => {
    for (const size of [1, 5, 50, 10_000]) {
      const { done, streamed } = await run(OPENAI_TOOL_TURN, size);
      expect(streamed).toBe("Checking your streak…");
      expect(done.stopReason).toBe("tool_use");
      expect(done.toolCalls).toEqual([
        { id: "call_a", name: "get_streak", input: {} },
        { id: "call_b", name: "suggest_task", input: { category: "water" } },
      ]);
      expect(done.usage).toEqual({ inputTokens: 501, outputTokens: 33, cacheReadTokens: 256, cacheWriteTokens: 0 });
      expect(done.model).toBe("llama-3.3-70b");
    }
  });

  it("returns the assistant turn with text first, then tool calls, for replay", async () => {
    const { done } = await run(OPENAI_TOOL_TURN);
    expect(done.message).toEqual({
      role: "assistant",
      content: [
        { type: "text", text: "Checking your streak…" },
        { type: "tool_call", id: "call_a", name: "get_streak", input: {} },
        { type: "tool_call", id: "call_b", name: "suggest_task", input: { category: "water" } },
      ],
    });
  });

  it("maps finish_reason stop to end_turn", async () => {
    const { done, streamed } = await run(OPENAI_TEXT_TURN);
    expect(streamed).toBe("You have 4,120 Spark.");
    expect(done.stopReason).toBe("end_turn");
    expect(done.toolCalls).toEqual([]);
  });

  it("accepts index-less tool calls reported with finish_reason stop", async () => {
    const { done } = await run(OPENAI_INDEXLESS_TOOL);
    expect(done.stopReason).toBe("tool_use");
    expect(done.toolCalls).toEqual([{ id: "call_x", name: "get_balance", input: {} }]);
  });

  it("raises in-stream errors as classified provider errors", async () => {
    await expect(run(OPENAI_ERROR_CHUNK)).rejects.toMatchObject({ kind: "http", status: 429, retryable: true });
  });

  it("rejects a stream that stops before a finish_reason or [DONE]", async () => {
    const err = await run(OPENAI_TRUNCATED).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err).toMatchObject({ kind: "protocol" });
  });

  it("flags tool arguments that are not valid JSON", async () => {
    const broken = OPENAI_TOOL_TURN.replace('gory\\":\\"water\\"}', "gory: water");
    expect(broken).not.toBe(OPENAI_TOOL_TURN);
    const { done } = await run(broken);
    const call = done.toolCalls.find((c) => c.id === "call_b")!;
    expect(call.input).toEqual({});
    expect(call.inputError).toMatch(/not valid JSON/);
  });
});

describe("OpenAI-compatible request building", () => {
  it("sends system context, tools, temperature and usage reporting", () => {
    const body = buildOpenAIRequest(
      [{ role: "user", content: "How's my streak?" }],
      [{ name: "get_streak", description: "Streak", inputSchema: { type: "object", properties: {}, additionalProperties: false } }],
      opts,
    );
    expect(body).toMatchObject({
      model: "llama-3.3-70b",
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: 1024,
      temperature: 0.7,
      tool_choice: "auto",
      tools: [{ type: "function", function: { name: "get_streak", description: "Streak", parameters: { type: "object", properties: {}, additionalProperties: false } } }],
    });
    expect(body).not.toHaveProperty("response_format");
    const messages = body.messages as { role: string; content: string }[];
    expect(messages[0]).toEqual({ role: "system", content: "You are Fern.\n\n<user_context>streak 23</user_context>" });
  });

  it("asks for JSON in the system prompt when a schema is given", () => {
    const body = buildOpenAIRequest([{ role: "user", content: "x" }], [], { ...opts, json: { schema: { type: "object" } } });
    const system = (body.messages as { content: string }[])[0].content;
    expect(system).toContain("Respond with one JSON object only");
    expect(system).toContain('{"type":"object"}');
  });

  it("puts tool results directly after the assistant tool calls and drops Anthropic-only blocks", () => {
    const messages = toOpenAIMessages({ stable: "S" }, [
      { role: "user", content: [{ type: "text", text: "Check this" }, { type: "image", mediaType: "image/png", data: "QUJD" }] },
      {
        role: "assistant",
        content: [
          { type: "opaque", provider: "anthropic", block: { type: "thinking", thinking: "", signature: "s" } },
          { type: "text", text: "On it." },
          { type: "tool_call", id: "c1", name: "get_balance", input: {} },
        ],
      },
      { role: "user", content: [{ type: "tool_result", toolCallId: "c1", name: "get_balance", content: '{"balance":10}' }, { type: "text", text: "and?" }] },
    ]);
    expect(messages).toEqual([
      { role: "system", content: "S" },
      {
        role: "user",
        content: [
          { type: "text", text: "Check this" },
          { type: "image_url", image_url: { url: "data:image/png;base64,QUJD" } },
        ],
      },
      { role: "assistant", content: "On it.", tool_calls: [{ id: "c1", type: "function", function: { name: "get_balance", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "c1", content: '{"balance":10}' },
      { role: "user", content: "and?" },
    ]);
  });

  it("normalises base URLs", () => {
    expect(chatCompletionsUrl("https://api.groq.com/openai/v1/")).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(chatCompletionsUrl("http://localhost:11434/v1/chat/completions")).toBe("http://localhost:11434/v1/chat/completions");
  });

  it("sends a bearer key only when one is configured", async () => {
    const seen: Record<string, string>[] = [];
    const fetchImpl = async (_url: string, init: RequestInit) => {
      seen.push(init.headers as Record<string, string>);
      return new Response(new Blob([OPENAI_TEXT_TURN]).stream(), { status: 200 });
    };
    const keyed = createOpenAICompatProvider({ id: "a", label: "a", dbId: null, baseUrl: "https://api.example.com/v1", apiKey: "sk-live-1234567890abcdef", fetchImpl });
    const local = createOpenAICompatProvider({ id: "b", label: "b", dbId: null, baseUrl: "http://localhost:11434/v1", fetchImpl });
    await collect(keyed.chat([{ role: "user", content: "hi" }], [], opts));
    await collect(local.chat([{ role: "user", content: "hi" }], [], opts));
    expect(seen[0].authorization).toBe("Bearer sk-live-1234567890abcdef");
    expect(seen[1]).not.toHaveProperty("authorization");
  });
});

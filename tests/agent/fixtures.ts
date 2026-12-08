/**
 * Recorded provider streams for the adapter tests. No network: each test
 * feeds these strings through the real parsers, split into awkward chunks.
 */

/** Joins SSE events; `eol` lets a test switch to CRLF framing. */
export function sse(events: { event?: string; data: unknown }[], eol = "\n"): string {
  return events
    .map(({ event, data }) => `${event ? `event: ${event}${eol}` : ""}data: ${typeof data === "string" ? data : JSON.stringify(data)}${eol}${eol}`)
    .join("");
}

/** Splits a string into UTF-8 byte chunks of `size` — deliberately cutting through characters and CRLFs. */
export function byteChunks(text: string, size: number): Uint8Array[] {
  const bytes = new TextEncoder().encode(text);
  const out: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += size) out.push(bytes.slice(i, i + size));
  return out;
}

export async function* source(chunks: (Uint8Array | string)[]): AsyncGenerator<Uint8Array | string> {
  for (const c of chunks) yield c;
}

export async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

/* ── Anthropic Messages API ───────────────────────────────────────────── */

export const ANTHROPIC_TOOL_TURN = sse([
  {
    event: "message_start",
    data: {
      type: "message_start",
      message: {
        id: "msg_01",
        type: "message",
        role: "assistant",
        model: "claude-sonnet-5-5",
        content: [],
        stop_reason: null,
        usage: { input_tokens: 812, cache_read_input_tokens: 640, cache_creation_input_tokens: 0, output_tokens: 3 },
      },
    },
  },
  { event: "content_block_start", data: { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } } },
  { event: "content_block_delta", data: { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "EqQBCkYIBxgCKkBsig==" } } },
  { event: "content_block_stop", data: { type: "content_block_stop", index: 0 } },
  { event: "content_block_start", data: { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } } },
  { event: "ping", data: { type: "ping" } },
  { event: "content_block_delta", data: { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Let me check " } } },
  { event: "content_block_delta", data: { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "today’s list — one sec." } } },
  { event: "content_block_stop", data: { type: "content_block_stop", index: 1 } },
  { event: "content_block_start", data: { type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "toolu_01", name: "explain_task", input: {} } } },
  { event: "content_block_delta", data: { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: "" } } },
  { event: "content_block_delta", data: { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '{"task_' } } },
  { event: "content_block_delta", data: { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: 'id": "t1"}' } } },
  { event: "content_block_stop", data: { type: "content_block_stop", index: 2 } },
  { event: "message_delta", data: { type: "message_delta", delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 87 } } },
  { event: "message_stop", data: { type: "message_stop" } },
]);

export const ANTHROPIC_TEXT_TURN = sse([
  { event: "message_start", data: { type: "message_start", message: { id: "msg_02", model: "claude-haiku-5-5", content: [], usage: { input_tokens: 120, output_tokens: 1 } } } },
  { event: "content_block_start", data: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } },
  { event: "content_block_delta", data: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Two tasks left." } } },
  { event: "content_block_stop", data: { type: "content_block_stop", index: 0 } },
  { event: "message_delta", data: { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 9 } } },
  { event: "message_stop", data: { type: "message_stop" } },
]);

export const ANTHROPIC_REFUSAL_TURN = sse([
  { event: "message_start", data: { type: "message_start", message: { id: "msg_03", model: "claude-sonnet-5-5", content: [], usage: { input_tokens: 40, output_tokens: 0 } } } },
  { event: "message_delta", data: { type: "message_delta", delta: { stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber" } }, usage: { output_tokens: 0 } } },
  { event: "message_stop", data: { type: "message_stop" } },
]);

/** A mid-stream decline: partial text and a tool call, then a fallback marker, then the fallback model's answer. */
export const ANTHROPIC_FALLBACK_TURN = sse([
  { event: "message_start", data: { type: "message_start", message: { id: "msg_04", model: "claude-sonnet-5-5", content: [], usage: { input_tokens: 300, output_tokens: 1 } } } },
  { event: "content_block_start", data: { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } } },
  { event: "content_block_delta", data: { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "sig-before" } } },
  { event: "content_block_stop", data: { type: "content_block_stop", index: 0 } },
  { event: "content_block_start", data: { type: "content_block_start", index: 1, content_block: { type: "text", text: "Here is " } } },
  { event: "content_block_stop", data: { type: "content_block_stop", index: 1 } },
  { event: "content_block_start", data: { type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "toolu_void", name: "get_balance", input: {} } } },
  { event: "content_block_delta", data: { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: "{}" } } },
  { event: "content_block_stop", data: { type: "content_block_stop", index: 2 } },
  { event: "content_block_start", data: { type: "content_block_start", index: 3, content_block: { type: "fallback", from: { model: "claude-sonnet-5-5" }, to: { model: "claude-sonnet-5" } } } },
  { event: "content_block_stop", data: { type: "content_block_stop", index: 3 } },
  { event: "content_block_start", data: { type: "content_block_start", index: 4, content_block: { type: "text", text: "" } } },
  { event: "content_block_delta", data: { type: "content_block_delta", index: 4, delta: { type: "text_delta", text: "your balance." } } },
  { event: "content_block_stop", data: { type: "content_block_stop", index: 4 } },
  { event: "content_block_start", data: { type: "content_block_start", index: 5, content_block: { type: "tool_use", id: "toolu_ok", name: "get_streak", input: {} } } },
  { event: "content_block_delta", data: { type: "content_block_delta", index: 5, delta: { type: "input_json_delta", partial_json: "{}" } } },
  { event: "content_block_stop", data: { type: "content_block_stop", index: 5 } },
  { event: "message_delta", data: { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 40 } } },
  { event: "message_stop", data: { type: "message_stop" } },
]);

export const ANTHROPIC_OVERLOADED = sse([
  { event: "message_start", data: { type: "message_start", message: { id: "msg_05", model: "claude-sonnet-5-5", content: [], usage: { input_tokens: 10, output_tokens: 0 } } } },
  { event: "error", data: { type: "error", error: { type: "overloaded_error", message: "Overloaded" } } },
]);

/** Cut off mid-message: no message_stop. */
export const ANTHROPIC_TRUNCATED = ANTHROPIC_TEXT_TURN.split("event: message_delta")[0];

/* ── OpenAI-compatible Chat Completions ───────────────────────────────── */

const chunk = (delta: Record<string, unknown>, finish: string | null = null, extra: Record<string, unknown> = {}) => ({
  id: "chatcmpl-1",
  object: "chat.completion.chunk",
  model: "llama-3.3-70b",
  choices: [{ index: 0, delta, finish_reason: finish }],
  ...extra,
});

export const OPENAI_TOOL_TURN = sse([
  { data: chunk({ role: "assistant", content: "" }) },
  { data: chunk({ content: "Checking your " }) },
  { data: chunk({ content: "streak…" }) },
  { data: chunk({ tool_calls: [{ index: 0, id: "call_a", type: "function", function: { name: "get_streak", arguments: "" } }] }) },
  { data: chunk({ tool_calls: [{ index: 1, id: "call_b", type: "function", function: { name: "suggest_task", arguments: '{"cate' } }] }) },
  { data: chunk({ tool_calls: [{ index: 0, function: { arguments: "{}" } }] }) },
  { data: chunk({ tool_calls: [{ index: 1, function: { arguments: 'gory":"water"}' } }] }) },
  { data: chunk({}, "tool_calls") },
  { data: { id: "chatcmpl-1", object: "chat.completion.chunk", model: "llama-3.3-70b", choices: [], usage: { prompt_tokens: 501, completion_tokens: 33, prompt_tokens_details: { cached_tokens: 256 } } } },
  { data: "[DONE]" },
]);

export const OPENAI_TEXT_TURN = sse([
  { data: chunk({ role: "assistant", content: "You have " }) },
  { data: chunk({ content: "4,120 Spark." }) },
  { data: chunk({}, "stop") },
  { data: "[DONE]" },
]);

/** Ollama-style: whole tool call in one chunk, no index, finish_reason "stop". */
export const OPENAI_INDEXLESS_TOOL = sse([
  { data: chunk({ role: "assistant", tool_calls: [{ id: "call_x", type: "function", function: { name: "get_balance", arguments: "{}" } }] }) },
  { data: chunk({}, "stop") },
  { data: "[DONE]" },
]);

export const OPENAI_ERROR_CHUNK = sse([{ data: { error: { message: "Rate limit reached", type: "rate_limit", code: 429 } } }]);

export const OPENAI_TRUNCATED = sse([{ data: chunk({ content: "Half an ans" }) }]);

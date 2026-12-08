import "server-only";

import { ProviderError } from "./errors";
import { DEFAULT_FIRST_BYTE_TIMEOUT_MS, DEFAULT_IDLE_TIMEOUT_MS, openEventStream, type FetchLike } from "./http";
import { parseSSE } from "./sse";
import {
  EMPTY_USAGE,
  type ChatDelta,
  type ChatMessage,
  type ChatOptions,
  type ChatProvider,
  type ContentPart,
  type StopReason,
  type SystemPrompt,
  type ToolCall,
  type ToolSpec,
  type Usage,
} from "./types";

/**
 * Generic OpenAI-compatible Chat Completions adapter (§21.3): OpenAI, Groq,
 * Together, Fireworks, DeepSeek, Mistral, OpenRouter, xAI, local Ollama and
 * vLLM servers. Streams `/chat/completions` with tool calls, which arrive as
 * fragments keyed by index and are assembled when the turn finishes.
 *
 * JSON outputs are requested in the system prompt and validated with zod on
 * the way back, rather than with `response_format`, which not every
 * compatible server accepts.
 */

/** Accepts ".../v1" (the usual form) or a full ".../chat/completions" URL. */
export function chatCompletionsUrl(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  return base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
}

type OAPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
type OAToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type OAMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string | OAPart[] }
  | { role: "assistant"; content: string | null; tool_calls?: OAToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export function systemText(system: SystemPrompt, json?: { schema: Record<string, unknown> }): string {
  const parts = [system.stable];
  if (system.context) parts.push(system.context);
  if (json) parts.push(`Respond with one JSON object only, no prose and no code fences. It must match this JSON Schema:\n${JSON.stringify(json.schema)}`);
  return parts.join("\n\n");
}

export function toOpenAIMessages(system: SystemPrompt, messages: ChatMessage[], json?: { schema: Record<string, unknown> }): OAMessage[] {
  const out: OAMessage[] = [{ role: "system", content: systemText(system, json) }];
  for (const m of messages) {
    const parts: ContentPart[] = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content;
    if (m.role === "assistant") {
      const text = parts.filter((p): p is Extract<ContentPart, { type: "text" }> => p.type === "text").map((p) => p.text).join("");
      const calls: OAToolCall[] = parts
        .filter((p): p is Extract<ContentPart, { type: "tool_call" }> => p.type === "tool_call")
        .map((p) => ({ id: p.id, type: "function", function: { name: p.name, arguments: JSON.stringify(p.input ?? {}) } }));
      if (!text && calls.length === 0) continue;
      out.push({ role: "assistant", content: text || null, ...(calls.length > 0 ? { tool_calls: calls } : {}) });
      continue;
    }
    // Tool results must directly follow the assistant message that asked for them.
    for (const p of parts) {
      if (p.type === "tool_result") out.push({ role: "tool", tool_call_id: p.toolCallId, content: p.isError ? `Error: ${p.content}` : p.content });
    }
    const userParts: OAPart[] = [];
    for (const p of parts) {
      if (p.type === "text" && p.text) userParts.push({ type: "text", text: p.text });
      if (p.type === "image") userParts.push({ type: "image_url", image_url: { url: `data:${p.mediaType};base64,${p.data}` } });
    }
    if (userParts.length === 0) continue;
    const textOnly = userParts.every((p) => p.type === "text");
    out.push({ role: "user", content: textOnly ? userParts.map((p) => (p as { text: string }).text).join("\n") : userParts });
  }
  return out;
}

export function buildOpenAIRequest(messages: ChatMessage[], tools: ToolSpec[], opts: ChatOptions): Record<string, unknown> {
  return {
    model: opts.model,
    messages: toOpenAIMessages(opts.system, messages, opts.json),
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: opts.maxTokens,
    ...(typeof opts.temperature === "number" ? { temperature: opts.temperature } : {}),
    ...(tools.length > 0
      ? {
          tools: tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } })),
          tool_choice: "auto",
        }
      : {}),
  };
}

export function buildOpenAIHeaders(apiKey: string | undefined, extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...extra,
    "content-type": "application/json",
    accept: "text/event-stream",
    ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
  };
}

/* ── Stream accumulation ──────────────────────────────────────────────── */

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export interface OpenAITurn {
  stopReason: StopReason;
  message: ChatMessage;
  toolCalls: ToolCall[];
  usage: Usage;
  model: string;
}

export class OpenAIStreamAccumulator {
  private text = "";
  private calls = new Map<number, { id: string; name: string; args: string }>();
  private finishReason: string | null = null;
  private usage: Usage = { ...EMPTY_USAGE };
  private model = "";
  private sawDone = false;

  /** The `[DONE]` sentinel arrived. */
  markDone(): void {
    this.sawDone = true;
  }

  push(chunk: unknown): ChatDelta[] {
    if (!isPlainObject(chunk)) return [];
    if (chunk.error !== undefined && chunk.error !== null) {
      const err = isPlainObject(chunk.error) ? chunk.error : { message: String(chunk.error) };
      const status = num(err.code) ?? num(err.status) ?? 500;
      throw new ProviderError("http", `Stream error: ${typeof err.message === "string" ? err.message : "unknown"}`, {
        status,
        retryable: status === 429 || status >= 500,
      });
    }
    if (typeof chunk.model === "string" && chunk.model) this.model = chunk.model;
    this.readUsage(chunk.usage);

    const choices = Array.isArray(chunk.choices) ? chunk.choices : [];
    const choice = choices.find((c) => isPlainObject(c) && (c.index === undefined || c.index === 0));
    if (!isPlainObject(choice)) return [];
    const delta = isPlainObject(choice.delta) ? choice.delta : isPlainObject(choice.message) ? choice.message : {};
    const out: ChatDelta[] = [];

    if (typeof delta.content === "string" && delta.content) {
      this.text += delta.content;
      out.push({ type: "text", text: delta.content });
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const raw of delta.tool_calls) {
        if (!isPlainObject(raw)) continue;
        const fn = isPlainObject(raw.function) ? raw.function : {};
        const id = typeof raw.id === "string" ? raw.id : "";
        let index = num(raw.index);
        if (index === null) {
          // Some servers omit the index: match by id, else append.
          const byId = id ? [...this.calls.entries()].find(([, c]) => c.id === id) : undefined;
          index = byId ? byId[0] : this.calls.size;
        }
        let call = this.calls.get(index);
        if (!call) {
          call = { id: "", name: "", args: "" };
          this.calls.set(index, call);
        }
        if (id) call.id = id;
        if (typeof fn.name === "string" && fn.name) call.name = fn.name;
        if (typeof fn.arguments === "string") call.args += fn.arguments;
        else if (isPlainObject(fn.arguments)) call.args = JSON.stringify(fn.arguments);
      }
    }
    if (typeof choice.finish_reason === "string" && choice.finish_reason) this.finishReason = choice.finish_reason;
    return out;
  }

  private readUsage(u: unknown): void {
    if (!isPlainObject(u)) return;
    const input = num(u.prompt_tokens);
    const output = num(u.completion_tokens);
    const details = isPlainObject(u.prompt_tokens_details) ? u.prompt_tokens_details : {};
    const cached = num(details.cached_tokens);
    if (input !== null) this.usage.inputTokens = input;
    if (output !== null) this.usage.outputTokens = output;
    if (cached !== null) this.usage.cacheReadTokens = cached;
  }

  finish(): OpenAITurn {
    if (!this.sawDone && this.finishReason === null) {
      throw new ProviderError("protocol", "The stream ended before the response was complete", { retryable: true });
    }
    const toolCalls: ToolCall[] = [...this.calls.entries()]
      .sort(([a], [b]) => a - b)
      .filter(([, c]) => c.name)
      .map(([index, c]) => {
        const id = c.id || `call_${index}_${Math.random().toString(36).slice(2, 10)}`;
        const raw = c.args.trim();
        if (raw === "") return { id, name: c.name, input: {} };
        try {
          const parsed: unknown = JSON.parse(raw);
          return isPlainObject(parsed)
            ? { id, name: c.name, input: parsed }
            : { id, name: c.name, input: {}, inputError: "Tool input must be a JSON object." };
        } catch {
          return { id, name: c.name, input: {}, inputError: `Tool input was not valid JSON: ${raw.slice(0, 200)}` };
        }
      });

    let stopReason: StopReason;
    switch (this.finishReason) {
      case "tool_calls":
      case "function_call":
        stopReason = "tool_use";
        break;
      case "length":
        stopReason = "max_tokens";
        break;
      case "content_filter":
        stopReason = "refusal";
        break;
      case "stop":
      case null:
        // Several servers report "stop" even when they returned tool calls.
        stopReason = toolCalls.length > 0 ? "tool_use" : "end_turn";
        break;
      default:
        stopReason = toolCalls.length > 0 ? "tool_use" : "other";
    }

    const content: ContentPart[] = [];
    if (this.text) content.push({ type: "text", text: this.text });
    for (const c of toolCalls) content.push({ type: "tool_call", id: c.id, name: c.name, input: c.input });
    return { stopReason, message: { role: "assistant", content }, toolCalls, usage: { ...this.usage }, model: this.model };
  }
}

/** Runs recorded or live SSE chunks through the accumulator. Exported for tests. */
export async function* streamOpenAITurn(source: AsyncIterable<Uint8Array | string>, fallbackModel: string): AsyncGenerator<ChatDelta> {
  const acc = new OpenAIStreamAccumulator();
  for await (const sse of parseSSE(source)) {
    const data = sse.data.trim();
    if (data === "[DONE]") {
      acc.markDone();
      break;
    }
    if (!data) continue;
    let chunk: unknown;
    try {
      chunk = JSON.parse(data);
    } catch {
      throw new ProviderError("protocol", "The provider sent an unreadable stream chunk", { retryable: true });
    }
    for (const d of acc.push(chunk)) yield d;
  }
  const turn = acc.finish();
  yield { type: "done", ...turn, model: turn.model || fallbackModel };
}

/* ── Provider ─────────────────────────────────────────────────────────── */

export interface OpenAICompatProviderConfig {
  id: string;
  label: string;
  dbId: string | null;
  baseUrl: string;
  /** Optional: local servers (Ollama, vLLM) usually need none. */
  apiKey?: string;
  extraHeaders?: Record<string, string>;
  costPer1kIn?: number;
  costPer1kOut?: number;
  fetchImpl?: FetchLike;
}

export function createOpenAICompatProvider(cfg: OpenAICompatProviderConfig): ChatProvider {
  const url = chatCompletionsUrl(cfg.baseUrl);
  return {
    id: cfg.id,
    kind: "openai",
    label: cfg.label,
    dbId: cfg.dbId,
    costPer1kIn: cfg.costPer1kIn ?? 0,
    costPer1kOut: cfg.costPer1kOut ?? 0,
    async *chat(messages, tools, opts) {
      const body = buildOpenAIRequest(messages, tools, opts);
      const stream = await openEventStream({
        url,
        headers: buildOpenAIHeaders(cfg.apiKey, cfg.extraHeaders),
        body,
        signal: opts.signal,
        firstByteTimeoutMs: opts.firstByteTimeoutMs ?? DEFAULT_FIRST_BYTE_TIMEOUT_MS,
        idleTimeoutMs: opts.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS,
        fetchImpl: cfg.fetchImpl,
      });
      yield* streamOpenAITurn(stream, opts.model);
    },
  };
}

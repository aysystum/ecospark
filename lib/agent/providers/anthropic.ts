import "server-only";

import { ProviderError } from "./errors";
import { DEFAULT_FIRST_BYTE_TIMEOUT_MS, DEFAULT_IDLE_TIMEOUT_MS, openEventStream, type FetchLike } from "./http";
import { structuredOutputSchema } from "./schema";
import { parseSSE } from "./sse";
import {
  EMPTY_USAGE,
  type ChatDelta,
  type ChatMessage,
  type ChatOptions,
  type ChatProvider,
  type ContentPart,
  type StopReason,
  type ToolCall,
  type ToolSpec,
  type Usage,
} from "./types";

/**
 * Native Anthropic Messages API adapter over plain fetch (§21.3).
 *
 * - API version 2026-10-21: no sampling parameters (temperature/top_p/top_k
 *   are rejected), depth is set with output_config.effort instead.
 * - Thinking is adaptive by default on current models. Thinking blocks, with
 *   their signatures, are kept in order and replayed unchanged alongside tool
 *   results, as the API requires.
 * - Refusals arrive as stop_reason "refusal" on an HTTP 200; tools from a
 *   refused turn never run. On the official API, models that support it get
 *   server-side refusal fallback (`fallbacks: "default"`), and the echo rules
 *   for a mid-stream fallback are applied when the turn is replayed.
 * - Photo verification sends a base64 image content block.
 */

export const ANTHROPIC_DEFAULT_BASE_URL = "https://api.anthropic.com";
export const ANTHROPIC_API_VERSION = "2026-10-21";
export const ANTHROPIC_FALLBACK_BETA = "server-side-fallback-2026-07-01";

const FIVE_FAMILY = /^claude-(opus|sonnet|haiku|fable|mythos)-5(-|$)/;

/** output_config.effort is accepted by Claude 4.5+ Opus, Sonnet 4.6 and every 5.x model. */
export function supportsEffort(model: string): boolean {
  return FIVE_FAMILY.test(model) || /^claude-opus-4-[5-8]/.test(model) || /^claude-sonnet-4-6/.test(model);
}

/** JSON outputs (output_config.format) on the models that support structured outputs. */
export function supportsStructuredOutput(model: string): boolean {
  return FIVE_FAMILY.test(model) || /^claude-opus-4-8/.test(model) || /^claude-haiku-4-5/.test(model);
}

/** Models with server-side refusal fallback in the "default" form. Haiku has none. */
export function supportsServerFallback(model: string): boolean {
  return /^claude-(sonnet-5-5|opus-5-5|opus-5|fable-5-1|fable-5-2)$/.test(model);
}

/** Accepts "https://api.anthropic.com", ".../v1" or a full ".../v1/messages". */
export function anthropicMessagesUrl(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  if (base.endsWith("/v1/messages")) return base;
  if (base.endsWith("/v1")) return `${base}/messages`;
  return `${base}/v1/messages`;
}

export function isOfficialAnthropicHost(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname === "api.anthropic.com";
  } catch {
    return false;
  }
}

type Block = Record<string, unknown>;
type WireMessage = { role: "user" | "assistant"; content: Block[] };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function partToBlocks(part: ContentPart): Block[] {
  switch (part.type) {
    case "text":
      return part.text.length > 0 ? [{ type: "text", text: part.text }] : [];
    case "image":
      return [{ type: "image", source: { type: "base64", media_type: part.mediaType, data: part.data } }];
    case "tool_call":
      return [{ type: "tool_use", id: part.id, name: part.name, input: isPlainObject(part.input) ? part.input : {} }];
    case "tool_result":
      return [{ type: "tool_result", tool_use_id: part.toolCallId, content: part.content, ...(part.isError ? { is_error: true } : {}) }];
    case "opaque":
      return part.provider === "anthropic" ? [part.block] : [];
  }
}

/** Neutral messages to Messages API messages. Consecutive same-role messages merge into one turn. */
export function toAnthropicMessages(messages: ChatMessage[]): WireMessage[] {
  const out: WireMessage[] = [];
  for (const m of messages) {
    const blocks = typeof m.content === "string" ? partToBlocks({ type: "text", text: m.content }) : m.content.flatMap(partToBlocks);
    if (blocks.length === 0) continue;
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content.push(...blocks);
    else out.push({ role: m.role, content: blocks });
  }
  return out;
}

export interface AnthropicRequestFlags {
  /** The official API host: enables eager tool-input streaming and server-side fallback. */
  official: boolean;
}

/** Builds the JSON body. Pure, so tests can assert exactly what goes on the wire. */
export function buildAnthropicRequest(messages: ChatMessage[], tools: ToolSpec[], opts: ChatOptions, flags: AnthropicRequestFlags): Record<string, unknown> {
  const system: Block[] = [{ type: "text", text: opts.system.stable, cache_control: { type: "ephemeral" } }];
  if (opts.system.context) system.push({ type: "text", text: opts.system.context });

  const outputConfig: Record<string, unknown> = {};
  if (opts.effort && supportsEffort(opts.model)) outputConfig.effort = opts.effort;
  if (opts.json && supportsStructuredOutput(opts.model)) outputConfig.format = { type: "json_schema", schema: structuredOutputSchema(opts.json.schema) };

  return {
    model: opts.model,
    max_tokens: opts.maxTokens,
    stream: true,
    system,
    messages: toAnthropicMessages(messages),
    ...(tools.length > 0
      ? {
          tools: tools.map((t) => ({
            name: t.name,
            description: t.description,
            input_schema: t.inputSchema,
            // Inputs are validated with zod before any tool runs, so eager streaming is safe.
            ...(flags.official ? { eager_input_streaming: true } : {}),
          })),
        }
      : {}),
    ...(Object.keys(outputConfig).length > 0 ? { output_config: outputConfig } : {}),
    ...(flags.official && supportsServerFallback(opts.model) ? { fallbacks: "default" } : {}),
  };
}

export function buildAnthropicHeaders(apiKey: string, body: Record<string, unknown>, extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...extra,
    "content-type": "application/json",
    accept: "text/event-stream",
    "x-api-key": apiKey,
    "anthropic-version": ANTHROPIC_API_VERSION,
    ...("fallbacks" in body ? { "anthropic-beta": ANTHROPIC_FALLBACK_BETA } : {}),
  };
}

/* ── Stream accumulation ──────────────────────────────────────────────── */

type AccBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; json: string; input: unknown; inputError?: string; done: boolean }
  | { type: "thinking"; thinking: string; signature: string }
  | { type: "other"; raw: Block };

const STOP_REASONS: readonly StopReason[] = ["end_turn", "tool_use", "max_tokens", "refusal", "stop_sequence", "pause_turn"];

function toStopReason(v: unknown): StopReason {
  return typeof v === "string" && (STOP_REASONS as readonly string[]).includes(v) ? (v as StopReason) : "other";
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

const ERROR_STATUS: Record<string, number> = {
  invalid_request_error: 400,
  authentication_error: 401,
  permission_error: 403,
  not_found_error: 404,
  request_too_large: 413,
  rate_limit_error: 429,
  api_error: 500,
  timeout_error: 504,
  overloaded_error: 529,
};

/** Turns an in-stream `error` event into a classified ProviderError. */
export function anthropicStreamError(evt: unknown): ProviderError {
  const err = isPlainObject(evt) && isPlainObject(evt.error) ? evt.error : {};
  const type = typeof err.type === "string" ? err.type : "api_error";
  const status = ERROR_STATUS[type] ?? 500;
  const message = typeof err.message === "string" ? err.message : type;
  return new ProviderError("http", `Stream error (${type}): ${message}`, { status, retryable: status === 429 || status >= 500 });
}

export interface AnthropicTurn {
  stopReason: StopReason;
  message: ChatMessage;
  toolCalls: ToolCall[];
  usage: Usage;
  model: string;
}

/**
 * Folds Messages API stream events into text deltas and, at the end, the
 * complete assistant turn. Content blocks are tracked by index, so thinking,
 * text, tool_use and fallback blocks keep their exact order for replay.
 */
export class AnthropicStreamAccumulator {
  private blocks: (AccBlock | undefined)[] = [];
  private model = "";
  private stopReason: StopReason = "other";
  private usage: Usage = { ...EMPTY_USAGE };
  private stopped = false;

  get complete(): boolean {
    return this.stopped;
  }

  /** Applies one parsed event; returns the text to stream, if any. */
  push(evt: unknown): ChatDelta[] {
    if (!isPlainObject(evt)) return [];
    switch (evt.type) {
      case "message_start": {
        const msg = isPlainObject(evt.message) ? evt.message : {};
        if (typeof msg.model === "string") this.model = msg.model;
        this.readUsage(msg.usage);
        return [];
      }
      case "content_block_start": {
        const index = num(evt.index);
        const block = isPlainObject(evt.content_block) ? evt.content_block : null;
        if (index === null || !block) return [];
        if (block.type === "text") {
          const text = typeof block.text === "string" ? block.text : "";
          this.blocks[index] = { type: "text", text };
          return text ? [{ type: "text", text }] : [];
        }
        if (block.type === "tool_use") {
          this.blocks[index] = { type: "tool_use", id: String(block.id ?? ""), name: String(block.name ?? ""), json: "", input: {}, done: false };
          return [];
        }
        if (block.type === "thinking") {
          this.blocks[index] = {
            type: "thinking",
            thinking: typeof block.thinking === "string" ? block.thinking : "",
            signature: typeof block.signature === "string" ? block.signature : "",
          };
          return [];
        }
        // redacted_thinking, fallback, server tool blocks and anything newer: kept verbatim.
        this.blocks[index] = { type: "other", raw: { ...block } };
        return [];
      }
      case "content_block_delta": {
        const index = num(evt.index);
        const delta = isPlainObject(evt.delta) ? evt.delta : null;
        const block = index === null ? undefined : this.blocks[index];
        if (!delta || !block) return [];
        if (delta.type === "text_delta" && block.type === "text" && typeof delta.text === "string") {
          block.text += delta.text;
          return delta.text ? [{ type: "text", text: delta.text }] : [];
        }
        if (delta.type === "input_json_delta" && block.type === "tool_use" && typeof delta.partial_json === "string") {
          block.json += delta.partial_json;
          return [];
        }
        if (delta.type === "thinking_delta" && block.type === "thinking" && typeof delta.thinking === "string") {
          block.thinking += delta.thinking;
          return [];
        }
        if (delta.type === "signature_delta" && block.type === "thinking" && typeof delta.signature === "string") {
          block.signature = delta.signature;
          return [];
        }
        return [];
      }
      case "content_block_stop": {
        const index = num(evt.index);
        const block = index === null ? undefined : this.blocks[index];
        if (block?.type === "tool_use") this.finalizeToolInput(block);
        return [];
      }
      case "message_delta": {
        const delta = isPlainObject(evt.delta) ? evt.delta : {};
        if ("stop_reason" in delta && delta.stop_reason !== null) this.stopReason = toStopReason(delta.stop_reason);
        this.readUsage(evt.usage);
        return [];
      }
      case "message_stop":
        this.stopped = true;
        return [];
      default:
        return [];
    }
  }

  private finalizeToolInput(block: Extract<AccBlock, { type: "tool_use" }>): void {
    block.done = true;
    const raw = block.json.trim();
    if (raw === "") {
      block.input = {};
      return;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      if (isPlainObject(parsed)) block.input = parsed;
      else {
        block.input = {};
        block.inputError = "Tool input must be a JSON object.";
      }
    } catch {
      block.input = {};
      block.inputError = `Tool input was not valid JSON: ${raw.slice(0, 200)}`;
    }
  }

  private readUsage(u: unknown): void {
    if (!isPlainObject(u)) return;
    const input = num(u.input_tokens);
    const output = num(u.output_tokens);
    const read = num(u.cache_read_input_tokens);
    const write = num(u.cache_creation_input_tokens);
    if (input !== null) this.usage.inputTokens = input;
    if (output !== null) this.usage.outputTokens = output;
    if (read !== null) this.usage.cacheReadTokens = read;
    if (write !== null) this.usage.cacheWriteTokens = write;
  }

  /** The finished turn. Throws if the stream ended before message_stop. */
  finish(): AnthropicTurn {
    if (!this.stopped) throw new ProviderError("protocol", "The stream ended before the message was complete", { retryable: true });
    for (const b of this.blocks) if (b?.type === "tool_use" && !b.done) this.finalizeToolInput(b);

    const blocks = this.blocks.filter((b): b is AccBlock => b !== undefined);
    // After a mid-stream fallback, everything before the last fallback marker
    // except plain text is omitted from the replay, and its tools never run.
    let boundary = -1;
    blocks.forEach((b, i) => {
      if (b.type === "other" && b.raw.type === "fallback") boundary = i;
    });

    const parts: ContentPart[] = [];
    const toolCalls: ToolCall[] = [];
    blocks.forEach((b, i) => {
      const beforeBoundary = i < boundary;
      if (beforeBoundary && b.type !== "text") return;
      switch (b.type) {
        case "text":
          if (b.text) parts.push({ type: "text", text: b.text });
          break;
        case "tool_use":
          parts.push({ type: "tool_call", id: b.id, name: b.name, input: b.input });
          toolCalls.push({ id: b.id, name: b.name, input: b.input, ...(b.inputError ? { inputError: b.inputError } : {}) });
          break;
        case "thinking":
          parts.push({ type: "opaque", provider: "anthropic", block: { type: "thinking", thinking: b.thinking, signature: b.signature } });
          break;
        case "other":
          parts.push({ type: "opaque", provider: "anthropic", block: b.raw });
          break;
      }
    });

    return {
      stopReason: this.stopReason,
      message: { role: "assistant", content: parts },
      toolCalls,
      usage: { ...this.usage },
      model: this.model,
    };
  }
}

/** Runs recorded or live SSE chunks through the accumulator. Exported for tests. */
export async function* streamAnthropicTurn(source: AsyncIterable<Uint8Array | string>, fallbackModel: string): AsyncGenerator<ChatDelta> {
  const acc = new AnthropicStreamAccumulator();
  for await (const sse of parseSSE(source)) {
    if (sse.event === "ping") continue;
    let evt: unknown;
    try {
      evt = JSON.parse(sse.data);
    } catch {
      throw new ProviderError("protocol", "The provider sent an unreadable stream event", { retryable: true });
    }
    if (isPlainObject(evt) && evt.type === "error") throw anthropicStreamError(evt);
    for (const d of acc.push(evt)) yield d;
    if (acc.complete) break;
  }
  const turn = acc.finish();
  yield { type: "done", ...turn, model: turn.model || fallbackModel };
}

/* ── Provider ─────────────────────────────────────────────────────────── */

export interface AnthropicProviderConfig {
  id: string;
  label: string;
  dbId: string | null;
  apiKey: string;
  baseUrl?: string;
  extraHeaders?: Record<string, string>;
  costPer1kIn?: number;
  costPer1kOut?: number;
  fetchImpl?: FetchLike;
}

export function createAnthropicProvider(cfg: AnthropicProviderConfig): ChatProvider {
  const baseUrl = cfg.baseUrl || ANTHROPIC_DEFAULT_BASE_URL;
  const url = anthropicMessagesUrl(baseUrl);
  const official = isOfficialAnthropicHost(baseUrl);
  return {
    id: cfg.id,
    kind: "anthropic",
    label: cfg.label,
    dbId: cfg.dbId,
    costPer1kIn: cfg.costPer1kIn ?? 0,
    costPer1kOut: cfg.costPer1kOut ?? 0,
    async *chat(messages, tools, opts) {
      const body = buildAnthropicRequest(messages, tools, opts, { official });
      const stream = await openEventStream({
        url,
        headers: buildAnthropicHeaders(cfg.apiKey, body, cfg.extraHeaders),
        body,
        signal: opts.signal,
        firstByteTimeoutMs: opts.firstByteTimeoutMs ?? DEFAULT_FIRST_BYTE_TIMEOUT_MS,
        idleTimeoutMs: opts.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS,
        fetchImpl: cfg.fetchImpl,
      });
      yield* streamAnthropicTurn(stream, opts.model);
    },
  };
}

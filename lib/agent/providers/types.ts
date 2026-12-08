import "server-only";

/**
 * Provider-neutral shapes for the agent's model calls (§21.3).
 *
 * Every adapter speaks this vocabulary, so the tool loop, the brief, task
 * generation, moderation and photo verification never branch on which
 * provider answered. Provider-specific blocks that must be replayed exactly
 * (Anthropic thinking and fallback blocks) travel as `opaque` parts in their
 * original position; adapters for other providers skip them.
 */

/** What a model call is for. Each kind has its own route and fallbacks. */
export type TaskKind = "chat" | "brief" | "verify_photo" | "generate_tasks" | "moderate";
export const TASK_KINDS: readonly TaskKind[] = ["chat", "brief", "verify_photo", "generate_tasks", "moderate"];

export type ProviderKind = "anthropic" | "openai";

export type ImageMediaType = "image/jpeg" | "image/png" | "image/webp" | "image/gif";
export const IMAGE_MEDIA_TYPES: readonly ImageMediaType[] = ["image/jpeg", "image/png", "image/webp", "image/gif"];

export type ContentPart =
  | { type: "text"; text: string }
  /** Base64 image (no data: prefix), for photo verification. */
  | { type: "image"; mediaType: ImageMediaType; data: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "tool_result"; toolCallId: string; name: string; content: string; isError?: boolean }
  /** A provider block replayed byte-for-byte (thinking, redacted thinking, fallback markers). */
  | { type: "opaque"; provider: ProviderKind; block: Record<string, unknown> };

export interface ChatMessage {
  role: "user" | "assistant";
  content: string | ContentPart[];
}

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema for the input object. */
  inputSchema: Record<string, unknown>;
}

export type Effort = "low" | "medium" | "high";

export interface SystemPrompt {
  /** Persona and rules: identical across turns, so providers can cache it. */
  stable: string;
  /** The per-turn context bundle: the user's live numbers, delimited as data. */
  context?: string;
}

export interface ChatOptions {
  model: string;
  system: SystemPrompt;
  maxTokens: number;
  /** Sent to OpenAI-compatible providers only (the Anthropic API rejects sampling parameters on 2026-10-21). */
  temperature?: number;
  /** Thinking depth on models that support it. */
  effort?: Effort;
  /** Ask for a JSON object matching this schema (structured outputs where supported). */
  json?: { schema: Record<string, unknown> };
  signal?: AbortSignal;
  /** Time allowed for the response headers to arrive. */
  firstByteTimeoutMs?: number;
  /** Longest silence allowed between two stream chunks. */
  idleTimeoutMs?: number;
}

export type StopReason = "end_turn" | "tool_use" | "max_tokens" | "refusal" | "stop_sequence" | "pause_turn" | "other";

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export const EMPTY_USAGE: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

export interface ToolCall {
  id: string;
  name: string;
  /** Parsed JSON input, or `{}` when the model's JSON could not be parsed. */
  input: unknown;
  /** Set when the streamed input was not valid JSON: the tool must not run. */
  inputError?: string;
}

/**
 * What a provider streams back. Text arrives as it is generated; tool calls
 * arrive only in `done`, once the turn is complete and it is known which of
 * them are safe to run (a refusal or fallback can void earlier blocks).
 */
export type ChatDelta =
  | { type: "text"; text: string }
  | {
      type: "done";
      stopReason: StopReason;
      /** The assistant turn exactly as it must be replayed with tool results. */
      message: ChatMessage;
      toolCalls: ToolCall[];
      usage: Usage;
      model: string;
    };

export interface ChatProvider {
  /** Stable identifier for logs and metering, e.g. "env:anthropic" or "db:<uuid>". */
  id: string;
  kind: ProviderKind;
  /** Human name shown in the dock footer and the admin panel. */
  label: string;
  /** ai_providers.id when the provider came from the database. */
  dbId: string | null;
  costPer1kIn: number;
  costPer1kOut: number;
  chat(messages: ChatMessage[], tools: ToolSpec[], opts: ChatOptions): AsyncIterable<ChatDelta>;
}

/** Text of a message, ignoring non-text parts. */
export function messageText(m: ChatMessage): string {
  if (typeof m.content === "string") return m.content;
  return m.content
    .filter((p): p is Extract<ContentPart, { type: "text" }> => p.type === "text")
    .map((p) => p.text)
    .join("");
}

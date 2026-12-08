import "server-only";

/**
 * Server-Sent Events parser (WHATWG event-stream rules) shared by both
 * adapters. Network chunks can split anywhere — mid-line, mid-CRLF, even
 * mid-UTF-8 character — so input is decoded incrementally and only complete
 * lines are interpreted.
 */

export interface SSEMessage {
  /** Event type; "message" when the stream sets none. */
  event: string;
  /** Data lines joined with "\n". */
  data: string;
  id?: string;
}

export class SSEParser {
  private decoder = new TextDecoder("utf-8");
  private buffer = "";
  private dataLines: string[] = [];
  private eventName = "";
  private lastId: string | undefined;
  private started = false;

  /** Feeds one chunk and returns every event it completed. */
  feed(chunk: Uint8Array | string): SSEMessage[] {
    this.buffer += typeof chunk === "string" ? chunk : this.decoder.decode(chunk, { stream: true });
    if (!this.started && this.buffer.length > 0) {
      this.started = true;
      if (this.buffer.charCodeAt(0) === 0xfeff) this.buffer = this.buffer.slice(1);
    }
    return this.drain(false);
  }

  /**
   * Flushes at end of stream. A final event without its blank line is still
   * delivered: several OpenAI-compatible servers end that way.
   */
  end(): SSEMessage[] {
    this.buffer += this.decoder.decode();
    const out = this.drain(true);
    if (this.buffer.length > 0) {
      this.line(this.buffer, out);
      this.buffer = "";
    }
    this.dispatch(out);
    return out;
  }

  private drain(final: boolean): SSEMessage[] {
    const out: SSEMessage[] = [];
    let start = 0;
    for (let i = 0; i < this.buffer.length; i++) {
      const ch = this.buffer[i];
      if (ch !== "\n" && ch !== "\r") continue;
      if (ch === "\r") {
        // A CR at the very end may be the first half of a CRLF split across chunks.
        if (i === this.buffer.length - 1 && !final) break;
        this.line(this.buffer.slice(start, i), out);
        if (this.buffer[i + 1] === "\n") i++;
      } else {
        this.line(this.buffer.slice(start, i), out);
      }
      start = i + 1;
    }
    this.buffer = this.buffer.slice(start);
    return out;
  }

  private line(raw: string, out: SSEMessage[]): void {
    if (raw === "") {
      this.dispatch(out);
      return;
    }
    if (raw[0] === ":") return; // comment / keep-alive
    const colon = raw.indexOf(":");
    const field = colon === -1 ? raw : raw.slice(0, colon);
    let value = colon === -1 ? "" : raw.slice(colon + 1);
    if (value[0] === " ") value = value.slice(1);
    switch (field) {
      case "event":
        this.eventName = value;
        break;
      case "data":
        this.dataLines.push(value);
        break;
      case "id":
        if (!value.includes("\u0000")) this.lastId = value;
        break;
      default:
        // "retry" and unknown fields are ignored.
        break;
    }
  }

  private dispatch(out: SSEMessage[]): void {
    if (this.dataLines.length > 0) {
      out.push({ event: this.eventName || "message", data: this.dataLines.join("\n"), ...(this.lastId !== undefined ? { id: this.lastId } : {}) });
    }
    this.dataLines = [];
    this.eventName = "";
  }
}

/** Parses an event stream from any chunk source (a fetch body, or recorded strings in tests). */
export async function* parseSSE(source: AsyncIterable<Uint8Array | string>): AsyncGenerator<SSEMessage> {
  const parser = new SSEParser();
  for await (const chunk of source) {
    for (const message of parser.feed(chunk)) yield message;
  }
  for (const message of parser.end()) yield message;
}

/** Wraps fixed chunks as an async source, for tests and replays. */
export async function* chunksOf(chunks: Iterable<Uint8Array | string>): AsyncGenerator<Uint8Array | string> {
  for (const chunk of chunks) yield chunk;
}

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { SSEParser, parseSSE } from "@/lib/agent/providers/sse";
import { byteChunks, collect, source } from "./fixtures";

describe("SSE parser", () => {
  it("parses events with names, ids and multi-line data", () => {
    const p = new SSEParser();
    const out = p.feed("event: greet\nid: 7\ndata: hello\ndata: world\n\ndata: plain\n\n");
    expect(out).toEqual([
      { event: "greet", data: "hello\nworld", id: "7" },
      { event: "message", data: "plain", id: "7" },
    ]);
  });

  it("ignores comments, keep-alives and unknown fields", () => {
    const p = new SSEParser();
    expect(p.feed(": keep-alive\n\nretry: 3000\nfoo: bar\ndata: x\n\n")).toEqual([{ event: "message", data: "x" }]);
  });

  it("does not dispatch events without data", () => {
    const p = new SSEParser();
    expect(p.feed("event: lonely\n\n")).toEqual([]);
  });

  it("strips exactly one space after the colon", () => {
    const p = new SSEParser();
    expect(p.feed("data:  two spaces\n\ndata:none\n\n").map((e) => e.data)).toEqual([" two spaces", "none"]);
  });

  it("handles a CRLF split across chunks without breaking the event", () => {
    const p = new SSEParser();
    const events = [...p.feed("data: a\r"), ...p.feed("\ndata: b\r\n\r"), ...p.feed("\n")];
    expect(events).toEqual([{ event: "message", data: "a\nb" }]);
  });

  it("accepts bare CR line endings", () => {
    const p = new SSEParser();
    expect([...p.feed("data: one\r\rdata: two\r"), ...p.end()].map((e) => e.data)).toEqual(["one", "two"]);
  });

  it("reassembles UTF-8 characters split across byte chunks", async () => {
    const text = "data: Today’s 1.5× bonus 🌱\n\n";
    for (const size of [1, 2, 3, 5]) {
      const events = await collect(parseSSE(source(byteChunks(text, size))));
      expect(events).toEqual([{ event: "message", data: "Today’s 1.5× bonus 🌱" }]);
    }
  });

  it("strips a leading byte-order mark", () => {
    const p = new SSEParser();
    expect(p.feed(String.fromCharCode(0xfeff) + "data: x\n\n")).toEqual([{ event: "message", data: "x" }]);
  });

  it("flushes a final event that has no trailing blank line", async () => {
    const events = await collect(parseSSE(source(["data: {\"a\":1}\n", "data: [DONE]"])));
    expect(events).toEqual([{ event: "message", data: '{"a":1}\n[DONE]' }]);
  });
});

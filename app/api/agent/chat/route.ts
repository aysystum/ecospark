import { z } from "zod";
import { localAgentReply } from "@/lib/agent/local";
import { clientIp, rateLimit } from "@/lib/auth/guards";
import { getDashboard } from "@/lib/data/viewer";
import { isDemoMode } from "@/lib/env";
import { getServerSupabase } from "@/lib/supabase/server";

const body = z.object({ message: z.string().trim().min(1).max(2000) });

/**
 * Agent chat (§21.2). The context bundle is built server-side for exactly the
 * session's user. Responses stream so the dock never sits dead, and both
 * sides of the exchange land in agent_messages (the user's own conversation)
 * so the dock remembers across sessions.
 *
 * Phase 3 replaces the responder with the provider registry (§21.3):
 * route → provider → fallback → this deterministic reply as the final tier.
 */
export async function POST(request: Request) {
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid message" }, { status: 400 });

  const ctx = await getDashboard();
  const limit = rateLimit(`agent:${ctx.viewer.id}:${await clientIp()}`, 20, 60_000);
  if (!limit.ok) return Response.json({ error: "Give me a moment — too many messages at once." }, { status: 429 });

  const reply = localAgentReply(parsed.data.message, ctx);

  // Persist the exchange (fire-and-forget: memory is a garnish, never a gate).
  if (!isDemoMode) {
    void persistExchange(ctx.viewer.id, parsed.data.message, reply);
  }

  const encoder = new TextEncoder();
  const words = reply.split(/(\s+)/);

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (let i = 0; i < words.length; i += 2) {
        controller.enqueue(encoder.encode(words.slice(i, i + 2).join("")));
        await new Promise((r) => setTimeout(r, 18));
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Agent-Provider": "local-fallback",
    },
  });
}

async function persistExchange(userId: string, message: string, reply: string): Promise<void> {
  try {
    const supabase = await getServerSupabase();
    if (!supabase) return;
    // One conversation per user, created on first message.
    const { data: existing } = await supabase
      .from("agent_conversations")
      .select("id")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const conversationId =
      existing?.id ??
      (
        await supabase
          .from("agent_conversations")
          .insert({ user_id: userId, title: message.slice(0, 60) })
          .select("id")
          .single()
      ).data?.id;
    if (!conversationId) return;
    await supabase.from("agent_messages").insert([
      { conversation_id: conversationId, user_id: userId, role: "user", content: message },
      { conversation_id: conversationId, user_id: userId, role: "assistant", content: reply },
    ]);
  } catch {
    // never let memory break the chat itself
  }
}

import { z } from "zod";
import { localAgentReply } from "@/lib/agent/local";
import { completeText } from "@/lib/agent/providers/registry";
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
 * The responder is the provider registry (§21.3): the routed model, then its
 * fallbacks, then — when every provider is down or slow — the deterministic
 * local reply, which is why the dock always answers.
 */
export async function POST(request: Request) {
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid message" }, { status: 400 });

  const ctx = await getDashboard();
  const limit = rateLimit(`agent:${ctx.viewer.id}:${await clientIp()}`, 20, 60_000);
  if (!limit.ok) return Response.json({ error: "Give me a moment — too many messages at once." }, { status: 429 });

  const fallback = localAgentReply(parsed.data.message, ctx);
  const ai = await completeText(
    "chat",
    {
      system: {
        stable: [
          "You are Spark, the EcoSpark coach. EcoSpark pays people Spark for verified real-world sustainability tasks.",
          "Answer in at most 90 words, warm and concrete, second person. Never invent balances, streaks or tasks.",
          "If the person asks what to do, point at their actual open tasks or the daily bonus from the context.",
        ].join("\n"),
        context: agentContext(ctx),
      },
      messages: [{ role: "user", content: parsed.data.message }],
      signal: AbortSignal.timeout(18_000),
    },
  );
  const reply = ai?.value.trim() ? ai.value.trim() : fallback;
  const provider = ai?.value.trim() ? `${ai.provider.label}/${ai.model}` : "local-fallback";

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
      "X-Agent-Provider": provider,
    },
  });
}

/** The facts the coach may rely on — nothing the client could have invented. */
function agentContext(ctx: Awaited<ReturnType<typeof getDashboard>>): string {
  const viewer = ctx.viewer as { username?: string; displayName?: string; tier?: number; streak?: number; balance?: number } | undefined;
  const tasks = (ctx.tasks ?? []) as { title: string; spark: number; state: string; isDailyBonus?: boolean }[];
  const open = tasks.filter((t) => t.state === "active");
  const lines = [
    viewer?.displayName ? `Name: ${viewer.displayName}` : viewer?.username ? `Name: ${viewer.username}` : "",
    typeof viewer?.balance === "number" ? `Spark balance: ${viewer.balance}` : "",
    typeof viewer?.streak === "number" ? `Current streak: ${viewer.streak} days` : "",
    typeof viewer?.tier === "number" ? `Tier: ${viewer.tier}` : "",
    open.length > 0
      ? `Open tasks: ${open.map((t) => `${t.title} (+${t.spark} Spark${t.isDailyBonus ? ", daily bonus" : ""})`).join("; ")}`
      : "No open tasks right now.",
  ];
  return lines.filter(Boolean).join("\n");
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

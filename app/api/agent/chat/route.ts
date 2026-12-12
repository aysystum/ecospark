import { z } from "zod";
import { localAgentReply } from "@/lib/agent/local";
import { completeText } from "@/lib/agent/providers/registry";
import { IMAGE_MEDIA_TYPES } from "@/lib/agent/providers/types";
import { clientIp, rateLimit } from "@/lib/auth/guards";
import { getDashboard } from "@/lib/data/viewer";
import { isDemoMode } from "@/lib/env";
import { getServerSupabase } from "@/lib/supabase/server";

const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;

/**
 * Agent chat (§21.2, Phase-1 §6). Multi-conversation: the client names the
 * conversation, creates one with `conversationId: "new"`, or continues the
 * most recent one by omitting the field. Attachments (images and small
 * documents) ride the same message; images reach vision-capable models as
 * content parts, and every attachment is remembered in the transcript.
 */
export async function POST(request: Request) {
  const limit = rateLimit(`agent:${await clientIp()}`, 30, 60_000);
  if (!limit.ok) return Response.json({ error: "Give me a moment — too many messages at once." }, { status: 429 });

  const ct = request.headers.get("content-type") ?? "";
  let message = "";
  let conversationId: string | null = null;
  const attachments: { name: string; type: string; data: string }[] = [];

  if (ct.includes("multipart/form-data")) {
    const form = await request.formData();
    message = String(form.get("message") ?? "").trim();
    const raw = form.get("conversationId");
    if (typeof raw === "string") conversationId = raw;
    for (const [key, value] of form.entries()) {
      if (!key.startsWith("file_") || !(value instanceof File)) continue;
      if (value.size === 0 || value.size > MAX_ATTACHMENT_BYTES) continue;
      if (!/^image\/(png|jpeg|webp|gif)$/.test(value.type) && !/^(text\/|application\/pdf)/.test(value.type)) continue;
      attachments.push({ name: value.name.slice(0, 80), type: value.type, data: Buffer.from(await value.arrayBuffer()).toString("base64") });
    }
    if (message.length > 2000) return Response.json({ error: "Invalid message" }, { status: 400 });
  } else {
    const body = z
      .object({ message: z.string().trim().max(2000), conversationId: z.string().max(64).optional() })
      .safeParse(await request.json().catch(() => null));
    if (!body.success || (!body.data.message && false)) return Response.json({ error: "Invalid message" }, { status: 400 });
    message = body.data.message;
    conversationId = body.data.conversationId ?? null;
  }
  if (!message && attachments.length === 0) return Response.json({ error: "Say something first." }, { status: 400 });

  const ctx = await getDashboard();
  const userLimit = rateLimit(`agent-user:${ctx.viewer.id}:${await clientIp()}`, 20, 60_000);
  if (!userLimit.ok) return Response.json({ error: "Give me a moment — too many messages at once." }, { status: 429 });

  const fallback = localAgentReply(message, ctx);

  const contentParts: ({ type: "text"; text: string } | { type: "image"; mediaType: (typeof IMAGE_MEDIA_TYPES)[number]; data: string })[] = [];
  if (message) contentParts.push({ type: "text", text: message });
  for (const a of attachments) {
    if (IMAGE_MEDIA_TYPES.includes(a.type as (typeof IMAGE_MEDIA_TYPES)[number])) {
      contentParts.push({ type: "image", mediaType: a.type as (typeof IMAGE_MEDIA_TYPES)[number], data: a.data });
    }
  }
  const docNotes = attachments
    .filter((a) => !IMAGE_MEDIA_TYPES.includes(a.type as (typeof IMAGE_MEDIA_TYPES)[number]))
    .map((a) => `The member attached a file: ${a.name} (${a.type}). Acknowledge it; detailed parsing arrives with the tools phase.`);

  const ai = await completeText("chat", {
    system: {
      stable: [
        "You are Spark, the EcoSpark coach. EcoSpark pays people Spark for verified real-world sustainability tasks.",
        "Answer in at most 90 words, warm and concrete, second person. Never invent balances, streaks or tasks.",
        "If the person asks what to do, point at their actual open tasks or the daily bonus from the context.",
        docNotes.length > 0 ? docNotes.join("\n") : "",
      ]
        .filter(Boolean)
        .join("\n"),
      context: agentContext(ctx),
    },
    messages: [{ role: "user", content: contentParts.length > 1 ? contentParts : message }],
    signal: AbortSignal.timeout(20_000),
  });
  const reply = ai?.value.trim() ? ai.value.trim() : fallback;
  const provider = ai?.value.trim() ? `${ai.provider.label}/${ai.model}` : "local-fallback";

  // Resolve (and create) the conversation, then persist both sides.
  let resolvedId = conversationId;
  const namesIt = !message ? (attachments[0]?.name ?? "Attachment chat") : message.slice(0, 60);
  if (!isDemoMode) {
    resolvedId = await resolveConversation(ctx.viewer.id, resolvedId, namesIt);
    if (resolvedId) {
      const transcriptUser = message || `(${attachments.map((a) => a.name).join(", ")})`;
      void persistExchange(ctx.viewer.id, resolvedId, transcriptUser, reply, provider, attachments);
    }
  }

  const encoder = new TextEncoder();
  const words = reply.split(/(\s+)/);

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(encoder.encode(JSON.stringify({ conversationId: resolvedId }) + "\n"));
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

/** Create-on-demand: "new" starts a fresh thread; null continues the latest. */
async function resolveConversation(userId: string, conversationId: string | null, title: string): Promise<string | null> {
  const supabase = await getServerSupabase();
  if (!supabase) return null;
  if (conversationId === "new") {
    const { data } = await supabase.from("agent_conversations").insert({ user_id: userId, title }).select("id").single();
    return data?.id ?? null;
  }
  if (conversationId) return conversationId;
  const { data: existing } = await supabase
    .from("agent_conversations")
    .select("id")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing?.id) return existing.id;
  const { data } = await supabase.from("agent_conversations").insert({ user_id: userId, title }).select("id").single();
  return data?.id ?? null;
}

async function persistExchange(userId: string, conversationId: string, message: string, reply: string, provider: string, attachments: { name: string; type: string }[]): Promise<void> {
  try {
    const supabase = await getServerSupabase();
    if (!supabase) return;
    await supabase.from("agent_messages").insert([
      {
        conversation_id: conversationId,
        user_id: userId,
        role: "user",
        content: message,
        model: attachments.length ? `files:${attachments.map((a) => a.name).join(",")}` : null,
      },
      { conversation_id: conversationId, user_id: userId, role: "assistant", content: reply, model: provider },
    ]);
  } catch {
    // never let memory break the chat itself
  }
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

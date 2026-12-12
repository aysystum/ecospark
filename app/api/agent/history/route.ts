import { clientIp, rateLimit } from "@/lib/auth/guards";
import { isDemoMode } from "@/lib/env";
import { getServerSupabase } from "@/lib/supabase/server";

/**
 * The agent's memory (§21.2, Phase-1 §6.2): the conversations list, or one
 * conversation's transcript. `GET /api/agent/history?id=<uuid>` reads that
 * thread; the bare route lists every thread with its latest message.
 */
export async function GET(request: Request) {
  if (isDemoMode) return Response.json({ conversations: [], messages: [], demo: true });
  const supabase = await getServerSupabase();
  if (!supabase) return Response.json({ conversations: [], messages: [], demo: true });

  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return Response.json({ error: "Sign in first." }, { status: 401 });
  const limit = rateLimit(`agent-history:${auth.user.id}:${await clientIp()}`, 60, 60_000);
  if (!limit.ok) return Response.json({ error: "Slow down a little." }, { status: 429 });

  const id = new URL(request.url).searchParams.get("id");
  if (id) {
    const { data: transcript, error } = await supabase
      .from("agent_messages")
      .select("id, role, content, created_at")
      .eq("conversation_id", id)
      .eq("user_id", auth.user.id)
      .order("created_at", { ascending: true })
      .limit(60);
    if (error) return Response.json({ messages: [] });
    return Response.json({
      messages: (transcript ?? []).map((m) => ({ id: m.id, role: m.role === "user" ? "user" : "agent", text: m.content, at: m.created_at })),
    });
  }

  // Thread list: every conversation with its latest message as a preview.
  const { data: convos, error } = await supabase
    .from("agent_conversations")
    .select("id, title, created_at, agent_messages(content, role, created_at)")
    .eq("user_id", auth.user.id)
    .order("created_at", { ascending: false })
    .limit(24);
  if (error) return Response.json({ conversations: [] });

  const conversations = (convos ?? []).map((c) => {
    const msgs = (c.agent_messages ?? []) as { content: string; role: string; created_at: string }[];
    const last = msgs.length ? msgs[msgs.length - 1] : null;
    return {
      id: c.id as string,
      title: (c.title as string | null) ?? "New chat",
      createdAt: c.created_at as string,
      preview: last?.content.slice(0, 80) ?? "",
      updatedAt: last?.created_at ?? (c.created_at as string),
    };
  });

  return Response.json({ conversations });
}

/** Delete a conversation; RLS confines the delete to the owner. */
export async function DELETE(request: Request) {
  const supabase = await getServerSupabase();
  if (!supabase) return Response.json({ ok: false }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return Response.json({ ok: false }, { status: 401 });
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return Response.json({ ok: false }, { status: 400 });
  const { error } = await supabase.from("agent_conversations").delete().eq("id", id);
  return Response.json({ ok: !error });
}

/** Rename a conversation. */
export async function PATCH(request: Request) {
  const supabase = await getServerSupabase();
  if (!supabase) return Response.json({ ok: false }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return Response.json({ ok: false }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { id?: string; title?: string } | null;
  if (!body?.id || !body.title?.trim()) return Response.json({ ok: false }, { status: 400 });
  const { error } = await supabase.from("agent_conversations").update({ title: body.title.trim().slice(0, 64) }).eq("id", body.id);
  return Response.json({ ok: !error });
}

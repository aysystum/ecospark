import { clientIp, rateLimit } from "@/lib/auth/guards";
import { isDemoMode } from "@/lib/env";
import { getServerSupabase } from "@/lib/supabase/server";

/**
 * The agent's memory (§21.2): the last stretch of the current conversation,
 * reloaded when the dock opens. Live mode reads agent_messages under RLS;
 * demo mode has nothing to remember and says so honestly.
 */

export async function GET() {
  if (isDemoMode) return Response.json({ messages: [], demo: true });
  const supabase = await getServerSupabase();
  if (!supabase) return Response.json({ messages: [], demo: true });

  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return Response.json({ error: "Sign in first." }, { status: 401 });
  const limit = rateLimit(`agent-history:${auth.user.id}:${await clientIp()}`, 30, 60_000);
  if (!limit.ok) return Response.json({ error: "Slow down a little." }, { status: 429 });

  // Newest conversation for this user (one per user by convention).
  const { data: convo } = await supabase
    .from("agent_conversations")
    .select("id")
    .eq("user_id", auth.user.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!convo) return Response.json({ messages: [] });

  const { data, error } = await supabase
    .from("agent_messages")
    .select("id, role, content, created_at")
    .eq("conversation_id", convo.id)
    .order("created_at", { ascending: true })
    .limit(40);
  if (error) return Response.json({ messages: [] });

  return Response.json({
    messages: (data ?? []).map((m) => ({ id: m.id, role: m.role === "user" ? "user" : "agent", text: m.content, at: m.created_at })),
  });
}

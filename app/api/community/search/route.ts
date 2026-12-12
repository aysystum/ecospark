import { getServerSupabase } from "@/lib/supabase/server";

/**
 * Community search (§2.4): the X-style people rail. Posts search runs
 * client-side over the loaded feed; people come from profiles under RLS.
 * Short queries return nothing — the input decides when to ask.
 */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  if (q.length < 2) return Response.json({ people: [] });
  const supabase = await getServerSupabase();
  if (!supabase) return Response.json({ people: [] });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return Response.json({ people: [] });

  const escaped = q.replace(/[%_,()]/g, " ").slice(0, 40);
  const { data, error } = await supabase
    .from("profiles")
    .select("username, display_name, avatar_url, tier")
    .or(`username.ilike.%${escaped}%,display_name.ilike.%${escaped}%`)
    .order("lifetime_points", { ascending: false })
    .limit(8);
  if (error) return Response.json({ people: [] });
  return Response.json({
    people: (data ?? []).map((p) => ({
      username: String(p.username),
      displayName: String(p.display_name ?? p.username),
      avatarUrl: (p.avatar_url as string | null) ?? null,
      tier: Number(p.tier ?? 0),
    })),
  });
}

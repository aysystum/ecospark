import { z } from "zod";
import { clientIp, rateLimit } from "@/lib/auth/guards";
import { isDemoMode } from "@/lib/env";
import { getServerSupabase } from "@/lib/supabase/server";

const body = z.object({
  path: z.string().max(160),
  courseSlug: z.string().max(80).nullable().optional(),
  seconds: z.number().int().min(0).max(3600),
});

/**
 * The page-history floor (§7.2): one append-only row per dwell run, written
 * by the session's own JWT under RLS. Rate-limited and capped — tracking is
 * a garnish, never a gate.
 */
export async function POST(request: Request) {
  if (isDemoMode) return new Response(null, { status: 204 });
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 204 });
  const supabase = await getServerSupabase();
  if (!supabase) return new Response(null, { status: 204 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return new Response(null, { status: 204 });
  const limit = rateLimit(`pv:${auth.user.id}:${await clientIp()}`, 120, 60_000);
  if (!limit.ok) return new Response(null, { status: 204 });

  await supabase.from("page_views").insert({
    user_id: auth.user.id,
    path: parsed.data.path,
    course_slug: parsed.data.courseSlug ?? null,
    seconds_on_page: parsed.data.seconds,
  });
  return new Response(null, { status: 204 });
}

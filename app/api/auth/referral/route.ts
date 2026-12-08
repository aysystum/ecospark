import { NextResponse, type NextRequest } from "next/server";
import { clientIp, rateLimit } from "@/lib/auth/guards";
import { REFERRAL_PATTERN } from "@/lib/auth/schemas";
import { DEMO_REFERRER } from "@/lib/demo/fixtures";
import { getAnonSupabase } from "@/lib/supabase/anon";

export type ReferralLookup = { valid: boolean; username?: string; displayName?: string | null; avatarUrl?: string | null };

/** Resolves a referral code to the referrer's public identity (§10.1). */
export async function GET(request: NextRequest) {
  const code = (request.nextUrl.searchParams.get("code") ?? "").trim().toUpperCase();
  const limit = rateLimit(`ref:${await clientIp()}`, 30, 60_000);
  if (!limit.ok || !REFERRAL_PATTERN.test(code)) return json({ valid: false });

  const supabase = getAnonSupabase();
  if (!supabase) {
    return json(code === DEMO_REFERRER.code ? { valid: true, username: DEMO_REFERRER.username, displayName: DEMO_REFERRER.displayName, avatarUrl: null } : { valid: false });
  }

  const { data, error } = await supabase.rpc("resolve_referral_code", { p_code: code });
  const row = Array.isArray(data) ? data[0] : null;
  if (error || !row) return json({ valid: false });
  return json({ valid: true, username: row.username, displayName: row.display_name, avatarUrl: row.avatar_url });
}

function json(body: ReferralLookup) {
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}

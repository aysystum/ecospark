import { NextResponse, type NextRequest } from "next/server";
import { clientIp, rateLimit } from "@/lib/auth/guards";
import { RESERVED_USERNAMES, USERNAME_PATTERN } from "@/lib/auth/schemas";
import { DEMO_TAKEN_USERNAMES } from "@/lib/demo/fixtures";
import { getAnonSupabase } from "@/lib/supabase/anon";

export type UsernameCheck = { available: boolean; reason: "invalid_format" | "reserved" | "taken" | "rate_limited" | null };

/**
 * Courtesy availability check (§10.1). The `profiles.username` unique
 * constraint is the real authority (§10.2) — this only spares the user a
 * failed submit.
 */
export async function GET(request: NextRequest) {
  const u = (request.nextUrl.searchParams.get("u") ?? "").trim().toLowerCase();
  const limit = rateLimit(`uname:${await clientIp()}`, 90, 60_000);
  if (!limit.ok) return json({ available: false, reason: "rate_limited" }, 429);

  if (!USERNAME_PATTERN.test(u)) return json({ available: false, reason: "invalid_format" });
  if (RESERVED_USERNAMES.has(u)) return json({ available: false, reason: "reserved" });

  const supabase = getAnonSupabase();
  if (!supabase) return json({ available: !DEMO_TAKEN_USERNAMES.has(u), reason: DEMO_TAKEN_USERNAMES.has(u) ? "taken" : null });

  const { data, error } = await supabase.rpc("check_username_available", { p_username: u });
  if (error) return json({ available: true, reason: null }); // fail open; the constraint still guards the claim
  const res = data as { available: boolean; reason: UsernameCheck["reason"] };
  return json({ available: Boolean(res.available), reason: res.reason ?? null });
}

function json(body: UsernameCheck, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

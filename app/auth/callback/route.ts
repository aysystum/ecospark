import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { safeNext } from "@/lib/auth/schemas";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { getServerSupabase } from "@/lib/supabase/server";

/**
 * Email confirmation and recovery land here (§10.5).
 *
 * Supports both link styles Supabase can send: PKCE `?code=` (default for
 * @supabase/ssr) and `?token_hash=&type=` (custom email templates). After a
 * signup confirmation the profile is marked verified and the user goes to
 * onboarding. The referral is NOT paid here — it is held until the referee's
 * first verified task, because paying on signup is the most farmable thing
 * you could build.
 */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const next = safeNext(url.searchParams.get("next"));

  const supabase = await getServerSupabase();
  if (!supabase) return NextResponse.redirect(new URL("/login", url));

  let userId: string | null = null;
  if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) return failed(url, "This link has expired or was already used.");
    userId = data.user?.id ?? null;
  } else if (tokenHash && type) {
    const { data, error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (error) return failed(url, "This link has expired or was already used.");
    userId = data.user?.id ?? null;
  } else {
    return failed(url, "That link is incomplete.");
  }

  if (type === "recovery") return NextResponse.redirect(new URL("/reset/update", url));

  if (userId) {
    // Service-role only; idempotent on the database side.
    await getAdminSupabase()?.rpc("mark_verified", { p_user: userId });
  }

  const dest = new URL(next === "/dashboard" ? "/dashboard?welcome=1" : next, url);
  return NextResponse.redirect(dest);
}

function failed(url: URL, message: string) {
  const dest = new URL("/login", url);
  dest.searchParams.set("error", message);
  return NextResponse.redirect(dest);
}

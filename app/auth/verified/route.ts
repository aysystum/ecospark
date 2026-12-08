import { NextResponse, type NextRequest } from "next/server";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { getServerSupabase } from "@/lib/supabase/server";

/** After a six-digit code verification on /verify: mark verified, then onboard. */
export async function GET(request: NextRequest) {
  const supabase = await getServerSupabase();
  const { data } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
  if (!data.user?.email_confirmed_at) return NextResponse.redirect(new URL("/login", request.url));
  await getAdminSupabase()?.rpc("mark_verified", { p_user: data.user.id });
  return NextResponse.redirect(new URL("/dashboard?welcome=1", request.url));
}

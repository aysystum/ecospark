import { createServerClient } from "@supabase/ssr";
import type { User } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";

/**
 * Refreshes the Supabase session on every matched request and returns the
 * verified user (getUser() round-trips to Supabase Auth, unlike getSession()).
 */
export async function updateSession(request: NextRequest): Promise<{ response: NextResponse; user: User | null }> {
  let response = NextResponse.next({ request });
  const supabase = createServerClient(env.supabaseUrl, env.supabaseKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (toSet) => {
        for (const { name, value } of toSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of toSet) response.cookies.set(name, value, options);
      },
    },
  });
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { response, user };
}

/** Admin role lives in app_metadata (user-immutable) and the JWT `app_role` claim (§6.2). */
export type AppRole = "support" | "moderator" | "owner";
const RANK: Record<AppRole, number> = { support: 1, moderator: 2, owner: 3 };

export function appRoleOf(user: User | null): AppRole | null {
  const role = user?.app_metadata?.app_role;
  return role === "support" || role === "moderator" || role === "owner" ? role : null;
}

export function hasRole(user: User | null, min: AppRole): boolean {
  const role = appRoleOf(user);
  return role !== null && RANK[role] >= RANK[min];
}

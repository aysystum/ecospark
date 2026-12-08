import type { Metadata } from "next";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { AdminConsole } from "@/components/admin/AdminConsole";
import { AdminLogin } from "@/components/admin/AdminLogin";
import { appRoleOf } from "@/lib/supabase/proxy";
import { getServerSupabase } from "@/lib/supabase/server";
import { getAdminData } from "./actions";

// A staff console is per-request by definition: there is nothing to prerender.
export const instant = false;

export const metadata: Metadata = {
  title: "Staff",
  description: "EcoSpark staff console.",
  robots: { index: false, follow: false },
};

/**
 * /admin — a destination of its own, outside the member shell.
 *
 * Signed out → the staff sign-in. Signed in without an app_role → a genuine
 * 404, identical to a URL that does not exist. Signed in as staff → the
 * console. The proxy enforces the same rules one layer earlier; this page
 * re-checks because middleware alone is never an authorisation boundary.
 */
export default async function AdminPage() {
  // The console reads the session and live counters on every request: opt out
  // of the prerender pass explicitly (Next 16 otherwise reports a blocking
  // runtime access on cookies() and Date.now()).
  await connection();
  const supabase = await getServerSupabase();
  const { data } = (await supabase?.auth.getUser()) ?? { data: { user: null } };

  if (!data.user) return <AdminLogin />;
  if (!appRoleOf(data.user)) notFound();

  const initial = await getAdminData();
  if (!initial.allowed) notFound();

  return <AdminConsole initial={initial} />;
}

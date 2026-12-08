"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { rateLimit } from "@/lib/auth/guards";
import { isDemoMode } from "@/lib/env";
import { updateDemoAccount } from "@/lib/settings/demo-store";
import { friendlyError } from "@/lib/settings/errors";
import { getServerSupabase } from "@/lib/supabase/server";

/**
 * Inbox mutations. RLS (notifications_mark / notifications_delete) limits
 * every statement to the caller's own rows, and the column grant allows
 * only `read_at` to change; the explicit user_id filter is belt and braces.
 */

export type InboxResult = { ok: true; demo: boolean; count: number } | { ok: false; error: string };

// Live ids are uuids; demo fixture ids are short slugs.
const idSchema = isDemoMode ? z.string().regex(/^[\w-]{1,64}$/) : z.uuid();
const markSchema = z.union([z.object({ all: z.literal(true) }), z.object({ ids: z.array(idSchema).min(1).max(200) })]);

async function signedIn() {
  const supabase = await getServerSupabase();
  if (!supabase) return null;
  const { data } = await supabase.auth.getUser();
  return data.user ? { supabase, user: data.user } : null;
}

export async function markNotificationsReadAction(input: unknown): Promise<InboxResult> {
  const parsed = markSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Those notifications couldn't be found. Reload the page and try again." };
  const target = parsed.data;

  if (isDemoMode) {
    const count = await updateDemoAccount((a) => {
      let n = 0;
      for (const item of a.notifications) {
        if (!item.read && ("all" in target || target.ids.includes(item.id))) {
          item.read = true;
          n++;
        }
      }
      return n;
    });
    return { ok: true, demo: true, count };
  }

  const session = await signedIn();
  if (!session) return { ok: false, error: friendlyError("not_authenticated") };
  if (!rateLimit(`inbox:${session.user.id}`, 120, 60_000).ok) return { ok: false, error: friendlyError("rate_limited") };

  let query = session.supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() }, { count: "exact" })
    .eq("user_id", session.user.id)
    .is("read_at", null);
  if ("ids" in target) query = query.in("id", target.ids);
  const { error, count } = await query;
  if (error) return { ok: false, error: friendlyError(error.message, {}, "We couldn't mark those as read. Try again.") };
  revalidatePath("/", "layout"); // the unread badge lives in the shell
  return { ok: true, demo: false, count: count ?? 0 };
}

export async function deleteNotificationAction(input: unknown): Promise<InboxResult> {
  const parsed = z.object({ id: idSchema }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "That notification couldn't be found. Reload the page and try again." };
  const { id } = parsed.data;

  if (isDemoMode) {
    const count = await updateDemoAccount((a) => {
      const before = a.notifications.length;
      a.notifications = a.notifications.filter((n) => n.id !== id);
      return before - a.notifications.length;
    });
    return { ok: true, demo: true, count };
  }

  const session = await signedIn();
  if (!session) return { ok: false, error: friendlyError("not_authenticated") };
  if (!rateLimit(`inbox:${session.user.id}`, 120, 60_000).ok) return { ok: false, error: friendlyError("rate_limited") };

  const { error, count } = await session.supabase.from("notifications").delete({ count: "exact" }).eq("id", id).eq("user_id", session.user.id);
  if (error) return { ok: false, error: friendlyError(error.message, {}, "We couldn't delete that notification. Try again.") };
  revalidatePath("/", "layout");
  return { ok: true, demo: false, count: count ?? 0 };
}

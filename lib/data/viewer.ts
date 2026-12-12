import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { isDemoMode } from "@/lib/env";
import { DEMO_VIEWER, demoDashboard } from "@/lib/demo/fixtures";
import { peekDemoSlice, readDemoSession, walletView } from "@/lib/demo/session";
import { getServerSupabase } from "@/lib/supabase/server";
import { demoCourseProgress } from "@/lib/learn/demo-progress";
import { tierForPoints, type TierId } from "@/lib/economy/tiers";
import type { CompanionId, DashboardData, TodayTask, Viewer } from "./types";

/**
 * Data Access Layer for the signed-in user. Every query runs under RLS with
 * the user's own JWT and is scoped to their id; private profile columns come
 * through get_my_profile(), which only ever returns the caller's row.
 * Request-memoised with React cache(): layout, top bar and page share one trip.
 */

const COMPANIONS: readonly CompanionId[] = ["fern", "rill", "volt", "lumen"];

export const getViewer = cache(async (): Promise<Viewer> => {
  // Demo data is clock-dependent and must render per request, like live data.
  if (isDemoMode) {
    await connection();
    // Balance, lifetime points and tier come from the visitor's shared demo
    // wallet, so Spark earned or spent anywhere shows up everywhere.
    const s = await readDemoSession();
    const w = walletView(s);
    const acct = peekDemoSlice<{ username?: string } | null>(s, "account", () => null);
    return {
      ...DEMO_VIEWER,
      username: acct?.username ?? DEMO_VIEWER.username,
      balance: w.balance,
      locked: w.locked,
      lifetimePoints: w.lifetime,
      tier: w.tier,
    };
  }

  // Live mode is per-request too: mark dynamic before any clock-dependent
  // work (streak windows, taper days) so the prerender pass stays clean.
  await connection();
  const supabase = await getServerSupabase();
  const { data: auth } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
  if (!supabase || !auth.user) redirect("/login");

  const [{ data: profile }, { data: wallet }] = await Promise.all([
    supabase.rpc("get_my_profile"),
    supabase.from("wallets").select("balance, locked").eq("user_id", auth.user.id).maybeSingle(),
  ]);
  if (!profile) redirect("/login?error=" + encodeURIComponent("Your profile is still being created. Try again in a moment."));

  const p = profile as Record<string, unknown> & {
    id: string;
    username: string;
    display_name: string | null;
    avatar_url: string | null;
    tier: number;
    prestige: number;
    lifetime_points: number;
    streak_current: number;
    streak_best: number;
    streak_freezes: number;
    last_active_date: string | null;
    timezone: string;
    equipped: { companion?: string; frame?: string; banner?: string; nameplate?: string; title?: string } | null;
    onboarded_at: string | null;
    referral_code: string;
    home_lat: number | null;
    home_lon: number | null;
  };
  const companion = COMPANIONS.find((c) => c === p.equipped?.companion) ?? null;

  // Resolve the equipped frame's palette. One row, and only when a frame is on:
  // every avatar in the app paints this, so an equipped frame must not be
  // limited to the profile page. Failure is non-fatal — the avatar falls back
  // to the plain ring rather than breaking the shell.
  let frame: Viewer["frame"] = null;
  const frameId = p.equipped?.frame;
  if (frameId) {
    try {
      const { data } = await supabase.from("reward_items").select("name, rarity, data").eq("id", frameId).maybeSingle();
      const row = data as { name?: string; rarity?: string; data?: { colors?: unknown; style?: unknown } } | null;
      const colors = Array.isArray(row?.data?.colors)
        ? (row!.data!.colors as unknown[]).filter((c): c is string => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c)).slice(0, 4)
        : [];
      if (row) {
        frame = {
          name: row.name ?? undefined,
          rarity: row.rarity ?? undefined,
          style: typeof row.data?.style === "string" ? row.data.style : undefined,
          colors: colors.length ? colors : ["#46f0a0", "#b8f56a"],
        };
      }
    } catch {
      frame = null;
    }
  }

  return {
    mode: "live",
    id: p.id,
    email: auth.user.email ?? null,
    username: p.username,
    displayName: p.display_name || p.username,
    avatarUrl: p.avatar_url,
    tier: (p.tier ?? tierForPoints(Number(p.lifetime_points))) as TierId,
    prestige: p.prestige ?? 0,
    lifetimePoints: Number(p.lifetime_points ?? 0),
    balance: Number(wallet?.balance ?? 0),
    locked: Number(wallet?.locked ?? 0),
    streakCurrent: p.streak_current ?? 0,
    streakBest: p.streak_best ?? 0,
    streakFreezes: p.streak_freezes ?? 0,
    lastActiveDate: p.last_active_date ?? null,
    timezone: p.timezone || "UTC",
    companion,
    onboarded: Boolean(p.onboarded_at),
    referralCode: p.referral_code,
    location: p.home_lat !== null && p.home_lon !== null ? { lat: Number(p.home_lat), lon: Number(p.home_lon) } : null,
    frame,
  };
});

type TemplateRow = {
  title: string;
  description: string;
  category: TodayTask["category"];
  difficulty: number;
  base_points: number;
  co2_grams: number | null;
  proof_type: TodayTask["proof"];
  proof_config?: { questions?: { q: string; options: string[] }[] } | null;
  image_url?: string | null;
};

export function mapTask(t: {
  id: string;
  state: TodayTask["state"];
  is_daily_bonus: boolean;
  multiplier: number | string | null;
  expires_at: string;
  review_note?: string | null;
  task_templates: TemplateRow | TemplateRow[] | null;
  reviewed_at?: string | null;
}): TodayTask {
  const tpl = (Array.isArray(t.task_templates) ? t.task_templates[0] : t.task_templates) as TemplateRow;
  const mult = Number(t.multiplier ?? 1) * (t.is_daily_bonus ? 1.5 : 1);
  return {
    id: t.id,
    title: tpl.title,
    description: tpl.description,
    category: tpl.category,
    difficulty: tpl.difficulty,
    spark: Math.floor(tpl.base_points * mult),
    co2Grams: tpl.co2_grams ?? 0,
    proof: tpl.proof_type,
    isDailyBonus: t.is_daily_bonus,
    state: t.state,
    expiresAt: t.expires_at ?? null,
    reviewNote: t.review_note ?? null,
    approveNote: t.state === "verified" ? (t.review_note ?? null) : null,
    imageUrl: tpl.image_url ?? null,
    quiz: tpl.proof_config?.questions,
  };
}

export const TASK_SELECT =
  "id, state, is_daily_bonus, multiplier, expires_at, review_note, reviewed_at, task_templates(title, description, category, difficulty, base_points, co2_grams, proof_type, proof_config, image_url)";

export async function getDashboard(): Promise<DashboardData> {
  if (isDemoMode) {
    await connection();
    const [viewer, learn] = await Promise.all([getViewer(), demoCourseProgress()]);
    return { ...demoDashboard(), viewer, courses: learn };
  }

  // The ledger window and the sparkline are read off the clock, so this page
  // renders per request rather than being prerendered.
  await connection();
  const viewer = await getViewer();
  const supabase = (await getServerSupabase())!;
  // Lazily expire yesterday's work, settle the streak and assign today's set.
  await supabase.rpc("ensure_today_tasks");

  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: viewer.timezone }).format(new Date());

  const [{ data: tasks }, { data: notifications }, { data: ledger }, { data: neighbours }, { data: event }] = await Promise.all([
    supabase.from("user_tasks").select(TASK_SELECT).eq("user_id", viewer.id).eq("assigned_on", today).order("is_daily_bonus", { ascending: false }),
    supabase.from("notifications").select("id, kind, title, body, created_at, read_at").eq("user_id", viewer.id).order("created_at", { ascending: false }).limit(5),
    supabase.from("ledger_entries").select("amount, reason, created_at").eq("user_id", viewer.id).gte("created_at", since),
    supabase.rpc("get_my_weekly_window"),
    supabase.from("world_events").select("slug, name, description, progress, target, ends_at, unit").lte("starts_at", new Date().toISOString()).gte("ends_at", new Date().toISOString()).order("ends_at").limit(1).maybeSingle(),
  ]);

  const todayTasks = (tasks ?? []).map(mapTask);

  const days = new Map<string, number>();
  let earnedToday = 0;
  const startOfDay = new Date(`${today}T00:00:00`);
  for (const e of ledger ?? []) {
    const key = String(e.created_at).slice(0, 10);
    days.set(key, (days.get(key) ?? 0) + Number(e.amount));
    if (new Date(e.created_at) >= startOfDay && Number(e.amount) > 0) earnedToday += Number(e.amount);
  }
  const sparkline = Array.from({ length: 30 }, (_, i) => days.get(new Date(Date.now() - (29 - i) * 864e5).toISOString().slice(0, 10)) ?? 0);

  const nextClose = new Date();
  nextClose.setUTCDate(nextClose.getUTCDate() + ((7 - nextClose.getUTCDay()) % 7));
  nextClose.setUTCHours(23, 59, 59, 0);

  const active = todayTasks.filter((t) => t.state === "active");
  const bonus = active.find((t) => t.isDailyBonus);
  return {
    viewer,
    brief: todayTasks.length
      ? `${active.length} task${active.length === 1 ? "" : "s"} waiting today${bonus ? ` — the 1.5× bonus is “${bonus.title}” for ${bonus.spark} Spark` : ""}. ${
          viewer.streakCurrent > 0 ? `One verified task keeps your ${viewer.streakCurrent}-day streak alive.` : "One verified task starts your streak."
        }`
      : "Your first tasks are being prepared — check back in a moment.",
    tasks: todayTasks,
    leaderboard: {
      seasonEndsAt: nextClose.toISOString(),
      neighbours: ((neighbours as { rank: number; username: string; display_name: string; score: number; is_viewer: boolean }[] | null) ?? []).map((n) => ({
        rank: Number(n.rank),
        username: n.username,
        displayName: n.display_name,
        score: Number(n.score),
        isViewer: n.is_viewer,
      })),
    },
    courses: [],
    event: event
      ? { slug: event.slug, name: event.name, description: event.description, progress: Number(event.progress), target: Number(event.target), endsAt: event.ends_at, unit: event.unit }
      : null,
    notifications: (notifications ?? []).map((n) => ({
      id: n.id,
      kind: n.kind,
      title: n.title,
      body: n.body ?? "",
      createdAt: n.created_at,
      read: Boolean(n.read_at),
    })),
    earnedToday,
    sparkline,
  };
}

export async function getUnreadCount(): Promise<number> {
  if (isDemoMode) {
    await connection();
    return demoDashboard().notifications.filter((n) => !n.read).length;
  }
  const viewer = await getViewer();
  const supabase = (await getServerSupabase())!;
  const { count } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("user_id", viewer.id)
    .is("read_at", null);
  return count ?? 0;
}

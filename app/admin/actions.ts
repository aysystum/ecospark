"use server";

import { createServerClient } from "@supabase/ssr";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { clearLimit, clientIp, rateLimit } from "@/lib/auth/guards";
import { env, isDemoMode } from "@/lib/env";
import { friendlyError } from "@/lib/settings/errors";
import { getAnonSupabase } from "@/lib/supabase/anon";
import { appRoleOf, hasRole, type AppRole } from "@/lib/supabase/proxy";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { getServerSupabase } from "@/lib/supabase/server";

/**
 * The staff console (§21.2) — /admin.
 *
 * Access is a custom `app_role` claim in auth.users.raw_app_meta_data, which
 * users cannot edit. Three layers agree on it: the edge proxy, this module's
 * gate, and RLS. Sign-in is a username + password pair: the username resolves
 * to the staff account's address server-side (staff_signin_email only ever
 * returns addresses for accounts that already carry a role), the password is
 * exchanged with Supabase Auth, and the resulting session is re-checked
 * before the console renders.
 *
 * Nothing here needs a service-role key: reads run under the staff member's
 * JWT through is_admin() policies, and privileged writes are SECURITY DEFINER
 * functions that re-check the role and write admin_audit_log.
 */

/* ── Shapes ─────────────────────────────────────────────────────────────── */

export interface AdminOverview {
  users: number;
  verifiedTasks: number;
  openReports: number;
  flaggedSubmissions: number;
  posts24h: number;
}

export interface AdminMetrics {
  users: number;
  newUsers24h: number;
  totalBalance: number;
  totalLocked: number;
  ledgerSum: number;
  entries24h: number;
  minted24h: number;
  burned24h: number;
  wager24h: number;
  payout24h: number;
  settledBets24h: number;
  openReports: number;
  pendingReviews: number;
  tiers: Record<string, number>;
}

export interface AdminSubmission {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  taskTitle: string;
  submittedAt: string;
  proofUrl: string | null;
  aiVerdict: string | null;
}

export interface AdminReport {
  id: string;
  targetType: string;
  targetId: string;
  reason: string;
  createdAt: string;
  reporter: string | null;
}

export interface AdminUserRow {
  id: string;
  username: string;
  displayName: string;
  tier: number;
  lifetime: number;
  streak: number;
  balance: number;
  bannedUntil: string | null;
  bannedReason: string | null;
}

export interface AdminConfigRow {
  key: string;
  value: unknown;
  description: string | null;
  updatedAt: string | null;
}

export interface AdminGameRow {
  slug: string;
  name: string;
  enabled: boolean;
  minBet: number;
  maxBet: number;
}

export interface AdminAuditRow {
  id: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  adminId: string | null;
  createdAt: string;
}

export interface AdminData {
  allowed: boolean;
  role: AppRole | null;
  overview?: AdminOverview;
  submissions?: AdminSubmission[];
  reports?: AdminReport[];
  metrics?: AdminMetrics;
  config?: AdminConfigRow[];
  games?: AdminGameRow[];
  audit?: AdminAuditRow[];
}

/* ── Gate + first paint ─────────────────────────────────────────────────── */

export async function getAdminData(): Promise<AdminData> {
  if (isDemoMode) return { allowed: false, role: null };
  const supabase = await getServerSupabase();
  if (!supabase) return { allowed: false, role: null };

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const role = appRoleOf(user);
  if (!role) return { allowed: false, role: null };

  const [users, tasks, reports, flagged, posts, metricsRes, subs, reps, cfg, games, audit] = await Promise.all([
    supabase.from("profiles").select("id", { count: "exact", head: true }),
    supabase.from("user_tasks").select("id", { count: "exact", head: true }).eq("state", "verified"),
    supabase.from("reports").select("id", { count: "exact", head: true }).eq("status", "open"),
    supabase.from("user_tasks").select("id", { count: "exact", head: true }).eq("state", "submitted"),
    supabase.from("posts").select("id", { count: "exact", head: true }).gte("created_at", new Date(Date.now() - 86_400_000).toISOString()),
    supabase.rpc("admin_metrics"),
    supabase
      .from("user_tasks")
      .select("id, submitted_at, proof_url, ai_verdict, user_id, task_templates(title, category, proof_hint), profiles:user_id(username, display_name, avatar_url)")
      .eq("state", "submitted")
      .order("submitted_at", { ascending: true })
      .limit(30),
    supabase
      .from("reports")
      .select("id, target_type, target_id, reason, created_at, profiles:reporter_id(username)")
      .eq("status", "open")
      .order("created_at", { ascending: true })
      .limit(30),
    supabase.from("app_config").select("key, value, description, updated_at").order("key"),
    supabase.from("casino_games").select("slug, name, enabled, min_bet, max_bet").order("slug"),
    supabase.from("admin_audit_log").select("id, action, target_type, target_id, admin_id, created_at").order("created_at", { ascending: false }).limit(60),
  ]);

  const m = (metricsRes.data ?? {}) as Partial<AdminMetrics>;

  return {
    allowed: true,
    role,
    overview: {
      users: users.count ?? 0,
      verifiedTasks: tasks.count ?? 0,
      openReports: reports.count ?? 0,
      flaggedSubmissions: flagged.count ?? 0,
      posts24h: posts.count ?? 0,
    },
    metrics: {
      users: Number(m.users ?? users.count ?? 0),
      newUsers24h: Number(m.newUsers24h ?? 0),
      totalBalance: Number(m.totalBalance ?? 0),
      totalLocked: Number(m.totalLocked ?? 0),
      ledgerSum: Number(m.ledgerSum ?? 0),
      entries24h: Number(m.entries24h ?? 0),
      minted24h: Number(m.minted24h ?? 0),
      burned24h: Number(m.burned24h ?? 0),
      wager24h: Number(m.wager24h ?? 0),
      payout24h: Number(m.payout24h ?? 0),
      settledBets24h: Number(m.settledBets24h ?? 0),
      openReports: Number(m.openReports ?? reports.count ?? 0),
      pendingReviews: Number(m.pendingReviews ?? flagged.count ?? 0),
      tiers: (m.tiers ?? {}) as Record<string, number>,
    },
    submissions: ((subs.data ?? []) as Record<string, unknown>[]).map((s) => {
      const tt = s.task_templates as { title: string } | { title: string }[] | null;
      const p = s.profiles as { username: string; display_name: string | null; avatar_url: string | null } | null;
      return {
        id: String(s.id),
        username: p?.username ?? "?",
        displayName: p?.display_name || p?.username || "?",
        avatarUrl: p?.avatar_url ?? null,
        taskTitle: Array.isArray(tt) ? (tt[0]?.title ?? "Task") : (tt?.title ?? "Task"),
        submittedAt: String(s.submitted_at ?? ""),
        proofUrl: (s.proof_url as string | null) ?? null,
        aiVerdict: (s.ai_verdict as string | null) ?? null,
      };
    }),
    reports: ((reps.data ?? []) as Record<string, unknown>[]).map((r) => {
      const p = r.profiles as { username: string } | null;
      return {
        id: String(r.id),
        targetType: String(r.target_type),
        targetId: String(r.target_id),
        reason: String(r.reason),
        createdAt: String(r.created_at),
        reporter: p?.username ?? null,
      };
    }),
    config: ((cfg.data ?? []) as Record<string, unknown>[]).map((c) => ({
      key: String(c.key),
      value: c.value,
      description: (c.description as string | null) ?? null,
      updatedAt: (c.updated_at as string | null) ?? null,
    })),
    games: ((games.data ?? []) as Record<string, unknown>[]).map((g) => ({
      slug: String(g.slug),
      name: String(g.name),
      enabled: Boolean(g.enabled),
      minBet: Number(g.min_bet ?? 0),
      maxBet: Number(g.max_bet ?? 0),
    })),
    audit: ((audit.data ?? []) as Record<string, unknown>[]).map((a) => ({
      id: String(a.id),
      action: String(a.action),
      targetType: (a.target_type as string | null) ?? null,
      targetId: (a.target_id as string | null) ?? null,
      adminId: (a.admin_id as string | null) ?? null,
      createdAt: String(a.created_at),
    })),
  };
}

/* ── Sign-in ────────────────────────────────────────────────────────────── */

export interface AdminLoginState {
  ok: boolean;
  error?: string;
}

const DEMO_ERROR = "The staff console unlocks once the Supabase project is connected.";

export async function adminLoginAction(_prev: AdminLoginState, form: FormData): Promise<AdminLoginState> {
  const username = String(form.get("username") ?? "").trim();
  const password = String(form.get("password") ?? "");

  if (username.length < 3 || password.length < 8) {
    return { ok: false, error: "Enter your staff username and password." };
  }
  if (isDemoMode) return { ok: false, error: DEMO_ERROR };

  const ip = await clientIp();
  const gate = rateLimit(`admin-login:${ip}`, 6, 15 * 60_000);
  if (!gate.ok) {
    return { ok: false, error: `Too many attempts. Try again in ${Math.ceil(gate.retryAfterSec / 60)} minutes.` };
  }

  const anon = getAnonSupabase();
  if (!anon) return { ok: false, error: DEMO_ERROR };
  const { data: email } = await anon.rpc("staff_signin_email", { p_username: username });
  if (!email) return { ok: false, error: "That username and password don't match a staff account." };

  // Short staff session: 8 hours, not 30 days.
  const store = await cookies();
  const supabase = createServerClient(env.supabaseUrl, env.supabaseKey, {
    cookieOptions: { maxAge: 60 * 60 * 8 },
    cookies: {
      getAll: () => store.getAll(),
      setAll: (toSet) => {
        for (const { name, value, options } of toSet) store.set(name, value, { ...options, maxAge: 60 * 60 * 8 });
      },
    },
  });

  const { data, error } = await supabase.auth.signInWithPassword({ email: String(email), password });
  if (error || !data.user) {
    return { ok: false, error: "That username and password don't match a staff account." };
  }
  if (!hasRole(data.user, "support")) {
    await supabase.auth.signOut();
    return { ok: false, error: "This account is not staff." };
  }

  clearLimit(`admin-login:${ip}`);
  redirect("/admin");
}

export async function adminSignOutAction(): Promise<void> {
  const supabase = await getServerSupabase();
  await supabase?.auth.signOut();
  redirect("/admin");
}

/* ── Submissions ────────────────────────────────────────────────────────── */

const reviewSchema = z.object({ taskId: z.string().uuid(), approve: z.boolean(), note: z.string().max(300).optional() });

export async function reviewSubmissionAction(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = reviewSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That review didn't parse." };
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  if (!rateLimit("admin-review", 40, 60_000).ok) return { ok: false, error: friendlyError("rate_limited") };

  const { error } = await supabase.rpc("admin_review_task", {
    p_task: parsed.data.taskId,
    p_approve: parsed.data.approve,
    p_note: parsed.data.note ?? null,
  });
  if (error) return { ok: false, error: error.message.includes("forbidden") ? "Your role can't review submissions." : "The review didn't land — the task may have moved." };
  revalidatePath("/admin");
  return { ok: true };
}

/* ── Reports ────────────────────────────────────────────────────────────── */

const reportSchema = z.object({ reportId: z.string().uuid(), action: z.enum(["actioned", "dismissed"]) });

export async function resolveReportAction(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = reportSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That resolution didn't parse." };

  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!hasRole(user, "support")) return { ok: false, error: friendlyError("not_authenticated") };

  const { error } = await supabase
    .from("reports")
    .update({ status: parsed.data.action, handled_by: user?.id ?? null })
    .eq("id", parsed.data.reportId);
  if (error) return { ok: false, error: "The report didn't resolve." };
  await supabase.from("admin_audit_log").insert({
    admin_id: user?.id ?? null,
    action: `report_${parsed.data.action}`,
    target_type: "report",
    target_id: parsed.data.reportId,
  });
  revalidatePath("/admin");
  return { ok: true };
}

/* ── Spark grants / revokes ─────────────────────────────────────────────── */

const sparkSchema = z.object({
  userId: z.string().uuid(),
  amount: z.number().int().refine((n) => n !== 0, "Amount can't be zero"),
  note: z.string().min(5).max(200),
});

export async function adjustSparkAction(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = sparkSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Give an amount and a reason (5+ characters)." };
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  if (!rateLimit("admin-spark", 12, 60_000).ok) return { ok: false, error: friendlyError("rate_limited") };

  // The RPC demands a typed confirmation: "GRANT 250" / "REVOKE 250".
  const confirm = `${parsed.data.amount > 0 ? "GRANT" : "REVOKE"} ${Math.abs(parsed.data.amount)}`;
  const { error } = await supabase.rpc("admin_adjust_spark", {
    p_user: parsed.data.userId,
    p_amount: parsed.data.amount,
    p_reason_note: parsed.data.note,
    p_confirm: confirm,
  });
  if (error) {
    if (error.message.includes("forbidden")) return { ok: false, error: "Only the owner role can move Spark." };
    if (error.message.includes("insufficient")) return { ok: false, error: "That revoke would push the balance below zero." };
    return { ok: false, error: "The adjustment was refused." };
  }
  revalidatePath("/admin");
  return { ok: true };
}

/* ── Suspension ─────────────────────────────────────────────────────────── */

const banSchema = z.object({ userId: z.string().uuid(), days: z.number().int().min(0).max(3650), reason: z.string().max(200).optional() });

export async function setBanAction(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = banSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Ban length must be 0–3650 days." };

  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };

  const { error } = await supabase.rpc("admin_set_ban", {
    p_user: parsed.data.userId,
    p_days: parsed.data.days,
    p_reason: parsed.data.reason ?? null,
  });
  if (error) {
    if (error.message.includes("forbidden")) return { ok: false, error: "Your role can't suspend accounts." };
    return { ok: false, error: "The suspension didn't land." };
  }
  revalidatePath("/admin");
  return { ok: true };
}

/* ── User search ────────────────────────────────────────────────────────── */

const searchSchema = z.string().min(2).max(40);

export async function searchUsersAction(query: string): Promise<{ ok: true; rows: AdminUserRow[] } | { ok: false; error: string }> {
  if (!searchSchema.safeParse(query).success) return { ok: false, error: "Search needs 2+ characters." };
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };

  const { data, error } = await supabase.rpc("admin_user_search", { p_query: query, p_limit: 20 });
  if (error) return { ok: false, error: "The search failed." };

  const rows = ((data ?? []) as Record<string, unknown>[]).map((u) => ({
    id: String(u.id),
    username: String(u.username),
    displayName: String(u.display_name ?? u.username),
    tier: Number(u.tier ?? 0),
    lifetime: Number(u.lifetime_points ?? 0),
    streak: Number(u.streak_current ?? 0),
    balance: Number(u.balance ?? 0),
    bannedUntil: (u.banned_until as string | null) ?? null,
    bannedReason: (u.ban_reason as string | null) ?? null,
  }));
  return { ok: true, rows };
}

/* ── Ledger reconciliation ──────────────────────────────────────────────── */

/** Owner-only repair: append one `correction` row per drifted wallet. */
export async function reconcileLedgerAction(apply: boolean): Promise<{ ok: true; drifted: number; fixed: number } | { ok: false; error: string }> {
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!hasRole(user, "owner")) return { ok: false, error: "Only the owner role can reconcile the ledger." };

  const { data, error } = await supabase.rpc("admin_reconcile_ledger", { p_apply: apply });
  if (error) return { ok: false, error: error.message.includes("forbidden") ? "Only the owner role can reconcile the ledger." : "The reconciliation failed." };
  const r = (data ?? {}) as { drifted?: number; fixed?: number };
  revalidatePath("/admin");
  return { ok: true, drifted: Number(r.drifted ?? 0), fixed: Number(r.fixed ?? 0) };
}

/* ── Economy constants ──────────────────────────────────────────────────── */

const configSchema = z.object({ key: z.string().min(1).max(80), value: z.string().min(1).max(4000) });

export async function updateConfigAction(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = configSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That config row didn't parse." };

  let value: unknown;
  try {
    value = JSON.parse(parsed.data.value);
  } catch {
    return { ok: false, error: "Value must be valid JSON — 12, \"text\", true, [1,2] or {\"k\":1}." };
  }

  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!hasRole(user, "owner")) return { ok: false, error: "Only the owner role can edit economy constants." };

  const { error } = await supabase.from("app_config").update({ value, updated_by: user?.id ?? null, updated_at: new Date().toISOString() }).eq("key", parsed.data.key);
  if (error) return { ok: false, error: "The change was refused." };
  await supabase.from("admin_audit_log").insert({ admin_id: user?.id ?? null, action: "config.update", target_type: "app_config", target_id: parsed.data.key, after: { value } });
  revalidatePath("/admin");
  return { ok: true };
}

const gameSchema = z.object({
  slug: z.string().min(2).max(40),
  enabled: z.boolean(),
  minBet: z.number().int().min(1).max(1_000_000),
  maxBet: z.number().int().min(1).max(10_000_000),
});

export async function updateGameAction(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = gameSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check the limits — minimum must be below maximum." };
  if (parsed.data.minBet > parsed.data.maxBet) return { ok: false, error: "The minimum can't exceed the maximum." };

  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!hasRole(user, "owner")) return { ok: false, error: "Only the owner role can change table settings." };

  const { error } = await supabase
    .from("casino_games")
    .update({ enabled: parsed.data.enabled, min_bet: parsed.data.minBet, max_bet: parsed.data.maxBet })
    .eq("slug", parsed.data.slug);
  if (error) return { ok: false, error: "The table settings didn't save." };
  await supabase.from("admin_audit_log").insert({
    admin_id: user?.id ?? null,
    action: "game.update",
    target_type: "casino_game",
    target_id: parsed.data.slug,
    after: { enabled: parsed.data.enabled, min_bet: parsed.data.minBet, max_bet: parsed.data.maxBet },
  });
  revalidatePath("/admin");
  return { ok: true };
}

/* ── The roster ─────────────────────────────────────────────────────────── */

export interface AdminUserFull {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  tier: number;
  lifetimePoints: number;
  streakCurrent: number;
  streakBest: number;
  balance: number;
  locked: number;
  verifiedTasks: number;
  lastVerifiedAt: string | null;
  bannedUntil: string | null;
  banReason: string | null;
  shadowBanned: boolean;
  createdAt: string;
}

export interface RosterResult {
  rows: AdminUserFull[];
  total: number;
  limit: number;
  offset: number;
}

const rosterSchema = z.object({
  query: z.string().max(40).optional(),
  sort: z.enum(["newest", "oldest", "balance", "lifetime", "streak", "banned"]).optional(),
  limit: z.number().int().min(1).max(100).optional(),
  offset: z.number().int().min(0).max(100000).optional(),
});

export async function listUsersAction(input: unknown): Promise<{ ok: true; data: RosterResult } | { ok: false; error: string }> {
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!hasRole(user, "support")) return { ok: false, error: friendlyError("not_authenticated") };

  const parsed = rosterSchema.safeParse(input ?? {});
  if (!parsed.success) return { ok: false, error: "That filter didn't parse." };
  if (!rateLimit("admin-roster", 90, 60_000).ok) return { ok: false, error: friendlyError("rate_limited") };

  const { data, error } = await supabase.rpc("admin_list_users", {
    p_query: parsed.data.query ?? null,
    p_sort: parsed.data.sort ?? "newest",
    p_limit: parsed.data.limit ?? 25,
    p_offset: parsed.data.offset ?? 0,
  });
  if (error) return { ok: false, error: error.message.includes("forbidden") ? "Your role can't read the roster." : "The roster didn't load." };
  const r = (data ?? {}) as { rows?: Record<string, unknown>[]; total?: number; limit?: number; offset?: number };
  return {
    ok: true,
    data: {
      rows: (r.rows ?? []).map((u) => ({
        id: String(u.id),
        username: String(u.username),
        displayName: String(u.display_name ?? u.username),
        avatarUrl: (u.avatar_url as string | null) ?? null,
        tier: Number(u.tier ?? 0),
        lifetimePoints: Number(u.lifetime_points ?? 0),
        streakCurrent: Number(u.streak_current ?? 0),
        streakBest: Number(u.streak_best ?? 0),
        balance: Number(u.balance ?? 0),
        locked: Number(u.locked ?? 0),
        verifiedTasks: Number(u.verified_tasks ?? 0),
        lastVerifiedAt: (u.last_verified_at as string | null) ?? null,
        bannedUntil: (u.banned_until as string | null) ?? null,
        banReason: (u.ban_reason as string | null) ?? null,
        shadowBanned: Boolean(u.shadow_banned),
        createdAt: String(u.created_at ?? ""),
      })),
      total: Number(r.total ?? 0),
      limit: Number(r.limit ?? 25),
      offset: Number(r.offset ?? 0),
    },
  };
}

export interface UserOverview {
  profile: {
    id: string; username: string; displayName: string; bio: string | null; country: string | null; timezone: string | null;
    tier: number; lifetimePoints: number; prestige: number; streakCurrent: number; streakBest: number; streakFreezes: number;
    bannedUntil: string | null; banReason: string | null; shadowBanned: boolean; selfExcludedUntil: string | null;
    onboardedAt: string | null; createdAt: string; lastActiveDate: string | null;
  } | null;
  wallet: { balance: number; locked: number; updatedAt: string | null } | null;
  tasks: Record<string, number>;
  arena24h: { stake: number; payout: number; bets: number } | null;
  posts: number;
  ledger: { id: string; amount: number; reason: string; refType: string | null; metadata: Record<string, unknown> | null; createdAt: string }[];
  inventory: { id: string; quantity: number; acquiredVia: string; acquiredAt: string; slug: string; name: string; rarity: string }[];
  viewerIsOwner: boolean;
}

export async function userOverviewAction(userId: string): Promise<{ ok: true; data: UserOverview } | { ok: false; error: string }> {
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!hasRole(user, "support") || !z.string().uuid().safeParse(userId).success) return { ok: false, error: friendlyError("not_authenticated") };
  if (!rateLimit(`admin-overview:${userId}`, 60, 60_000).ok) return { ok: false, error: friendlyError("rate_limited") };

  const { data, error } = await supabase.rpc("admin_user_overview", { p_user: userId });
  if (error) return { ok: false, error: error.message.includes("forbidden") ? "Your role can't read this profile." : "The profile didn't load." };
  const r = (data ?? {}) as Record<string, unknown>;
  const prof = r.profile as Record<string, unknown> | null;
  const wal = r.wallet as Record<string, unknown> | null;
  const arena = r.arena24h as Record<string, unknown> | null;
  return {
    ok: true,
    data: {
      profile: prof
        ? {
            id: String(prof.id), username: String(prof.username), displayName: String(prof.display_name ?? prof.username),
            bio: (prof.bio as string | null) ?? null, country: (prof.country as string | null) ?? null, timezone: (prof.timezone as string | null) ?? null,
            tier: Number(prof.tier ?? 0), lifetimePoints: Number(prof.lifetime_points ?? 0), prestige: Number(prof.prestige ?? 0),
            streakCurrent: Number(prof.streak_current ?? 0), streakBest: Number(prof.streak_best ?? 0), streakFreezes: Number(prof.streak_freezes ?? 0),
            bannedUntil: (prof.banned_until as string | null) ?? null, banReason: (prof.ban_reason as string | null) ?? null,
            shadowBanned: Boolean(prof.shadow_banned), selfExcludedUntil: (prof.self_excluded_until as string | null) ?? null,
            onboardedAt: (prof.onboarded_at as string | null) ?? null, createdAt: String(prof.created_at ?? ""),
            lastActiveDate: (prof.last_active_date as string | null) ?? null,
          }
        : null,
      wallet: wal
        ? { balance: Number(wal.balance ?? 0), locked: Number(wal.locked ?? 0), updatedAt: (wal.updated_at as string | null) ?? null }
        : null,
      tasks: (r.tasks ?? {}) as Record<string, number>,
      arena24h: arena
        ? { stake: Number(arena.stake ?? 0), payout: Number(arena.payout ?? 0), bets: Number(arena.bets ?? 0) }
        : null,
      posts: Number(r.posts ?? 0),
      ledger: ((r.ledger ?? []) as Record<string, unknown>[]).map((l) => ({
        id: String(l.id),
        amount: Number(l.amount ?? 0),
        reason: String(l.reason ?? ""),
        refType: (l.ref_type as string | null) ?? null,
        metadata: (l.metadata as Record<string, unknown> | null) ?? null,
        createdAt: String(l.created_at ?? ""),
      })),
      inventory: ((r.inventory ?? []) as Record<string, unknown>[]).map((i) => ({
        id: String(i.id),
        quantity: Number(i.quantity ?? 1),
        acquiredVia: String(i.acquired_via ?? "grant"),
        acquiredAt: String(i.acquired_at ?? ""),
        slug: String(i.slug ?? ""),
        name: String(i.name ?? ""),
        rarity: String(i.rarity ?? "common"),
      })),
      viewerIsOwner: Boolean(r.viewer_is_owner),
    },
  };
}

/* ── Broadcast ───────────────────────────────────────────────────────────── */

const broadcastSchema = z.object({
  title: z.string().min(3).max(120),
  body: z.string().min(1).max(600),
  kind: z.enum(["system", "event", "task", "social", "arena", "reward", "leaderboard"]).optional(),
});

export async function broadcastAction(input: unknown): Promise<{ ok: true; recipients: number } | { ok: false; error: string }> {
  const parsed = broadcastSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "A title (3+) and a body are needed." };
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!hasRole(user, "owner")) return { ok: false, error: "Only the owner role can broadcast." };
  if (!rateLimit("admin-broadcast", 5, 60_000).ok) return { ok: false, error: "That's a lot of broadcasting — give it a minute." };

  const { data, error } = await supabase.rpc("admin_broadcast", {
    p_title: parsed.data.title,
    p_body: parsed.data.body,
    p_kind: parsed.data.kind ?? "system",
  });
  if (error) return { ok: false, error: error.message.includes("forbidden") ? "Only the owner role can broadcast." : "The broadcast didn't send." };
  revalidatePath("/admin");
  return { ok: true, recipients: Number(data ?? 0) };
}

/* ── Rewards: item patches and case odds ───────────────────────────────── */

const itemPatchSchema = z.object({
  itemId: z.string().uuid(),
  price: z.number().int().min(0).max(10_000_000).optional(),
  purchasable: z.boolean().optional(),
  requiresTier: z.number().int().min(0).max(5).optional(),
  supply: z.number().int().min(0).max(1_000_000).optional(),
  name: z.string().min(2).max(80).optional(),
  description: z.string().max(300).optional(),
});

export async function updateRewardItemAction(input: unknown): Promise<{ ok: true; item: Record<string, unknown> } | { ok: false; error: string }> {
  const parsed = itemPatchSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check the values — price, tier gate and supply must be sane." };
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!hasRole(user, "owner")) return { ok: false, error: "Only the owner role can edit the catalog." };
  if (!rateLimit("admin-item", 40, 60_000).ok) return { ok: false, error: friendlyError("rate_limited") };

  const patch: Record<string, unknown> = {};
  const f = parsed.data;
  if (f.price !== undefined) patch.price = f.price;
  if (f.purchasable !== undefined) patch.purchasable = f.purchasable;
  if (f.requiresTier !== undefined) patch.requires_tier = String(f.requiresTier);
  if (f.supply !== undefined) patch.supply = String(f.supply);
  if (f.name !== undefined) patch.name = f.name;
  if (f.description !== undefined) patch.description = f.description;
  const { data, error } = await supabase.rpc("admin_update_reward_item", { p_item: f.itemId, p_patch: patch });
  if (error) return { ok: false, error: error.message.includes("forbidden") ? "Only the owner role can edit the catalog." : "The item didn't save." };
  revalidatePath("/admin");
  revalidatePath("/rewards");
  return { ok: true, item: (data ?? {}) as Record<string, unknown> };
}

const lootTableSchema = z.object({
  boxId: z.string().uuid(),
  entries: z
    .array(z.object({ item_id: z.string().uuid(), weight: z.number().int().min(1).max(100000), rarity: z.string().min(2).max(20) }))
    .min(1)
    .max(30),
});

export async function updateLootTableAction(input: unknown): Promise<{ ok: true; entries: number } | { ok: false; error: string }> {
  const parsed = lootTableSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "1–30 entries, each with a weight of 1+." };
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!hasRole(user, "owner")) return { ok: false, error: "Only the owner role can edit case odds." };
  if (!rateLimit("admin-loot", 20, 60_000).ok) return { ok: false, error: friendlyError("rate_limited") };

  const { data, error } = await supabase.rpc("admin_update_loot_table", { p_box: parsed.data.boxId, p_entries: parsed.data.entries });
  if (error) return { ok: false, error: error.message.includes("forbidden") ? "Only the owner role can edit case odds." : error.message };
  revalidatePath("/admin");
  revalidatePath("/rewards");
  return { ok: true, entries: Number((data as { entries?: number } | null)?.entries ?? 0) };
}

/* ── Catalog reads for the consoles' pickers ───────────────────────────── */

export interface AdminItemRow {
  id: string;
  slug: string;
  name: string;
  type: string;
  rarity: string;
  price: number | null;
  purchasable: boolean;
  requiresTier: number;
  supply: number | null;
  sold: number;
}

export async function listCatalogAction(): Promise<
  { ok: true; items: AdminItemRow[]; boxes: (AdminItemRow & { entries: { item_id: string; weight: number; rarity: string }[] })[] } | { ok: false; error: string }
> {
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!hasRole(user, "support")) return { ok: false, error: friendlyError("not_authenticated") };

  const [{ data: items }, { data: tables }] = await Promise.all([
    supabase.from("reward_items").select("id, slug, name, type, rarity, price, purchasable, requires_tier, supply, sold").order("type").order("rarity"),
    supabase.from("loot_box_tables").select("box_item_id, entries"),
  ]);
  if (items === null) return { ok: false, error: "The catalog didn't load." };
  const entryByBox = new Map(
    ((tables ?? []) as { box_item_id: string; entries: { item_id: string; weight: number; rarity: string }[] }[]).map((t) => [t.box_item_id, t.entries]),
  );
  const all = (items as Record<string, unknown>[]).map((i) => ({
    id: String(i.id),
    slug: String(i.slug),
    name: String(i.name),
    type: String(i.type),
    rarity: String(i.rarity),
    price: i.price === null ? null : Number(i.price),
    purchasable: Boolean(i.purchasable),
    requiresTier: Number(i.requires_tier ?? 0),
    supply: i.supply === null ? null : Number(i.supply),
    sold: Number(i.sold ?? 0),
  }));
  return {
    ok: true,
    items: all.filter((i) => i.type !== "loot_box"),
    boxes: all
      .filter((i) => i.type === "loot_box")
      .map((b) => ({ ...b, entries: entryByBox.get(b.id) ?? [] })),
  };
}

/* ── Custom-task proposals (§1.6) ───────────────────────────────────────── */

export interface AdminProposal {
  id: string;
  slug: string;
  title: string;
  description: string;
  category: string;
  difficulty: number;
  basePoints: number;
  imageUrl: string | null;
  proofType: string;
  authorId: string;
  authorUsername: string;
  createdAt: string;
}

export async function listPendingProposalsAction(): Promise<{ ok: true; proposals: AdminProposal[] } | { ok: false; error: string }> {
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!hasRole(user, "moderator")) return { ok: false, error: friendlyError("not_authenticated") };

  const { data, error } = await supabase.rpc("admin_pending_proposals");
  if (error) return { ok: false, error: "The proposal queue didn't load." };
  return {
    ok: true,
    proposals: ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      slug: String(r.slug ?? ""),
      title: String(r.title),
      description: String(r.description ?? ""),
      category: String(r.category ?? "nature"),
      difficulty: Number(r.difficulty ?? 2),
      basePoints: Number(r.base_points ?? 30),
      imageUrl: (r.image_url as string | null) ?? null,
      proofType: String(r.proof_type ?? "photo"),
      authorId: String(r.author_id ?? ""),
      authorUsername: String(r.author_username ?? "unknown"),
      createdAt: String(r.created_at ?? ""),
    })),
  };
}

const moderateProposalSchema = z.object({
  proposalId: z.string().uuid(),
  approve: z.boolean(),
  note: z.string().trim().max(280).optional().nullable(),
});

export async function moderateProposalAction(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = moderateProposalSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That decision didn't parse." };
  if (!parsed.data.approve && (parsed.data.note == null || parsed.data.note.length < 4)) {
    return { ok: false, error: "A rejection needs a reason — the author sees it." };
  }
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!hasRole(user, "moderator")) return { ok: false, error: friendlyError("not_authenticated") };
  if (!rateLimit("admin-proposals", 40, 60_000).ok) return { ok: false, error: friendlyError("rate_limited") };

  const { error } = await supabase.rpc("moderate_custom_task", {
    p_template: parsed.data.proposalId,
    p_approve: parsed.data.approve,
    p_note: parsed.data.note ?? null,
  });
  if (error) return { ok: false, error: error.message.includes("review_reason_required") ? "A rejection needs a reason." : "The decision didn't land." };
  revalidatePath("/admin");
  return { ok: true };
}

/* ── Roles, profiles, bulk (§4) ─────────────────────────────────────────── */

const roleSchema = z.object({ userId: z.string().uuid(), role: z.enum(["support", "moderator", "owner"]) });

/**
 * Role changes write auth.users.raw_app_meta_data — service-role territory.
 * The audit row is appended with the admin's own identity so the trail stays
 * complete.
 */
export async function setUserRoleAction(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = roleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That role assignment didn't parse." };
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!hasRole(user, "owner")) return { ok: false, error: "Only an owner can change roles." };
  const admin = getAdminSupabase();
  if (!admin) return { ok: false, error: "The service key isn't configured, so roles can't be edited." };

  const { error } = await admin.auth.admin.updateUserById(parsed.data.userId, {
    app_metadata: { app_role: parsed.data.role },
  });
  if (error) return { ok: false, error: "The role didn't land — Supabase refused it." };
  await admin.from("admin_audit_log").insert({
    admin_id: user?.id ?? null,
    action: "user.role",
    target_type: "profile",
    target_id: parsed.data.userId,
    after: { role: parsed.data.role },
  });
  revalidatePath("/admin");
  return { ok: true };
}

const profileEditSchema = z.object({
  userId: z.string().uuid(),
  displayName: z.string().trim().min(2).max(40).optional(),
  bio: z.string().trim().max(280).optional(),
});

export async function updateUserProfileAction(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = profileEditSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "A display name needs 2–40 characters; bios cap at 280." };
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!hasRole(user, "support")) return { ok: false, error: friendlyError("not_authenticated") };
  if (!rateLimit("admin-profile", 30, 60_000).ok) return { ok: false, error: friendlyError("rate_limited") };

  const { error } = await supabase.rpc("admin_update_profile", {
    p_user: parsed.data.userId,
    p_display_name: parsed.data.displayName ?? null,
    p_bio: parsed.data.bio ?? null,
  });
  if (error) return { ok: false, error: "The profile edit didn't land." };
  revalidatePath("/admin");
  return { ok: true };
}

const bulkSchema = z.object({
  userIds: z.array(z.string().uuid()).min(1).max(50),
  days: z.number().int().min(1).max(365),
  note: z.string().trim().min(4).max(280),
});

export async function bulkSuspendAction(input: unknown): Promise<{ ok: true; affected: number } | { ok: false; error: string }> {
  const parsed = bulkSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Pick accounts, give days (1–365) and a reason." };
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!hasRole(user, "moderator")) return { ok: false, error: friendlyError("not_authenticated") };
  if (!rateLimit("admin-bulk", 10, 60_000).ok) return { ok: false, error: friendlyError("rate_limited") };

  const { data, error } = await supabase.rpc("admin_bulk_suspend", {
    p_users: parsed.data.userIds,
    p_days: parsed.data.days,
    p_note: parsed.data.note,
  });
  if (error) return { ok: false, error: "The bulk suspension didn't land." };
  revalidatePath("/admin");
  return { ok: true, affected: Number(data ?? 0) };
}

/** Paged audit log with filters (§3.3). */

export async function listAuditAction(input: {
  action?: string;
  adminId?: string;
  since?: string;
  limit?: number;
  offset?: number;
}): Promise<{ ok: true; rows: { id: string; action: string; targetType: string | null; targetId: string | null; adminId: string | null; before: unknown; after: unknown; createdAt: string }[]; total: number } | { ok: false; error: string }> {
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!hasRole(user, "support")) return { ok: false, error: friendlyError("not_authenticated") };

  let q = supabase
    .from("admin_audit_log")
    .select("id, action, target_type, target_id, admin_id, before, after, created_at", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(input.offset ?? 0, (input.offset ?? 0) + (input.limit ?? 50) - 1);
  if (input.action) q = q.ilike("action", `${input.action}%`);
  if (input.adminId) q = q.eq("admin_id", input.adminId);
  if (input.since) q = q.gte("created_at", input.since);

  const { data, error, count } = await q;
  if (error) return { ok: false, error: "The audit log didn't load." };
  return {
    ok: true,
    rows: ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      action: String(r.action),
      targetType: (r.target_type as string | null) ?? null,
      targetId: (r.target_id as string | null) ?? null,
      adminId: (r.admin_id as string | null) ?? null,
      before: r.before ?? null,
      after: r.after ?? null,
      createdAt: String(r.created_at),
    })),
    total: count ?? 0,
  };
}

/* ── GIF packs (§ Messages) ─────────────────────────────────────────────── */

export interface GifPack {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  position: number;
  stickers: { id: string; label: string; url: string; tags: string; position: number }[];
}

export async function listGifPacksAction(): Promise<{ ok: true; packs: GifPack[] } | { ok: false; error: string }> {
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const { data, error } = await supabase
    .from("gif_packs")
    .select("id, slug, name, description, position, active, gif_stickers(id, label, url, tags, position, active)")
    .order("position", { ascending: true })
    .order("name", { ascending: true });
  if (error) return { ok: false, error: "The GIF packs didn't load." };
  const packs = ((data ?? []) as Record<string, unknown>[]).map((p) => ({
    id: String(p.id),
    slug: String(p.slug),
    name: String(p.name),
    description: (p.description as string | null) ?? null,
    position: Number(p.position ?? 100),
    stickers: (((p.gif_stickers as Record<string, unknown>[] | null) ?? [])
      .filter((s) => s.active !== false)
      .map((s) => ({ id: String(s.id), label: String(s.label), url: String(s.url), tags: String(s.tags ?? ""), position: Number(s.position ?? 100) }))
      .sort((a, b) => a.position - b.position)),
  }));
  return { ok: true, packs };
}

const packSchema = z.object({
  id: z.string().uuid().nullable(),
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/, "Use lowercase letters, numbers and dashes."),
  name: z.string().min(2).max(60),
  description: z.string().max(160).nullable(),
  position: z.number().int().min(0).max(9999),
  active: z.boolean(),
});

export async function saveGifPackAction(input: z.input<typeof packSchema>): Promise<{ ok: boolean; error?: string; id?: string }> {
  const parsed = packSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the pack details." };
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const { data, error } = await supabase.rpc("admin_upsert_gif_pack", {
    p_id: parsed.data.id,
    p_slug: parsed.data.slug,
    p_name: parsed.data.name,
    p_description: parsed.data.description,
    p_position: parsed.data.position,
    p_active: parsed.data.active,
  });
  if (error) return { ok: false, error: friendlyError(error.message) };
  revalidatePath("/admin");
  revalidatePath("/messages");
  return { ok: true, id: String(data) };
}

export async function deleteGifPackAction(id: string): Promise<{ ok: boolean; error?: string }> {
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "That pack doesn't exist." };
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const { error } = await supabase.rpc("admin_delete_gif_pack", { p_id: id });
  if (error) return { ok: false, error: friendlyError(error.message) };
  revalidatePath("/admin");
  revalidatePath("/messages");
  return { ok: true };
}

const stickerSchema = z.object({
  id: z.string().uuid().nullable(),
  pack: z.string().uuid(),
  label: z.string().min(1).max(60),
  url: z.string().url().refine((u) => /^https?:\/\//.test(u), "Use an https URL."),
  tags: z.string().max(160),
  position: z.number().int().min(0).max(9999),
});

export async function saveGifStickerAction(input: z.input<typeof stickerSchema>): Promise<{ ok: boolean; error?: string; id?: string }> {
  const parsed = stickerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the sticker details." };
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const { data, error } = await supabase.rpc("admin_upsert_gif_sticker", {
    p_id: parsed.data.id,
    p_pack: parsed.data.pack,
    p_label: parsed.data.label,
    p_url: parsed.data.url,
    p_tags: parsed.data.tags,
    p_position: parsed.data.position,
  });
  if (error) return { ok: false, error: friendlyError(error.message) };
  revalidatePath("/admin");
  revalidatePath("/messages");
  return { ok: true, id: String(data) };
}

export async function deleteGifStickerAction(id: string): Promise<{ ok: boolean; error?: string }> {
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "That sticker doesn't exist." };
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const { error } = await supabase.rpc("admin_delete_gif_sticker", { p_id: id });
  if (error) return { ok: false, error: friendlyError(error.message) };
  revalidatePath("/admin");
  revalidatePath("/messages");
  return { ok: true };
}

/**
 * GIF uploads land in the public `gifs` bucket. The bucket allows authenticated
 * inserts, but the action is admin-gated here so a member cannot fill it.
 */
export async function uploadGifAction(form: FormData): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!hasRole(user, "moderator")) return { ok: false, error: "Only staff can add stickers." };

  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose a file first." };
  if (file.size > 6 * 1024 * 1024) return { ok: false, error: "Stickers cap at 6 MB." };
  const ok = ["image/gif", "image/webp", "image/png", "image/jpeg"];
  if (!ok.includes(file.type)) return { ok: false, error: "Use a GIF, WebP or PNG." };

  const ext = file.type === "image/gif" ? "gif" : file.type === "image/webp" ? "webp" : file.type === "image/png" ? "png" : "jpg";
  const path = `stickers/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage.from("gifs").upload(path, await file.arrayBuffer(), { contentType: file.type, upsert: false });
  if (error) return { ok: false, error: "The upload failed — try again." };
  const { data } = supabase.storage.from("gifs").getPublicUrl(path);
  return { ok: true, url: data.publicUrl };
}

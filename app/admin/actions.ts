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
      .select("id, submitted_at, proof_url, ai_verdict, task_templates(title), profiles:user_id(username)")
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
      const p = s.profiles as { username: string } | null;
      return {
        id: String(s.id),
        username: p?.username ?? "?",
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

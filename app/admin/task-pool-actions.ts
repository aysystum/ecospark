"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { rateLimit } from "@/lib/auth/guards";
import { isDemoMode } from "@/lib/env";
import { hasRole } from "@/lib/supabase/proxy";
import { getServerSupabase } from "@/lib/supabase/server";
import { findDuplicateGroups, type DuplicateGroup, type PoolTemplateRow } from "@/lib/tasks/dedupe";
import { generatePoolTasks, listPoolTemplates, poolStats, removeDuplicatePairs, type PoolStats } from "@/lib/tasks/pool";

/**
 * The task pool room of the staff console (§21.2).
 *
 * Reads go through the service role because the pool tables are read-only for
 * everyone else; every action below re-checks the caller's app_role first, so
 * the role gate does not depend on which screen called it.
 */

export interface TaskPoolData {
  stats: PoolStats | null;
  duplicates: DuplicateGroup[];
  recent: PoolTemplateRow[];
}

type Fail = { ok: false; error: string };

async function ownerGate(): Promise<{ ok: true } | Fail> {
  if (isDemoMode) return { ok: false, error: "The pool needs the live backend." };
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: "Not signed in." };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!hasRole(user, "owner")) return { ok: false, error: "Only an owner can manage the task pool." };
  return { ok: true };
}

/** Moderator+ gate shared by the pool and people actions. */
async function staffGate(min: "moderator" | "owner" = "moderator"): Promise<{ ok: true } | Fail> {
  if (isDemoMode) return { ok: false, error: "The console needs the live backend." };
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: "Not signed in." };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!hasRole(user, min)) return { ok: false, error: `Only a ${min} can do that.` };
  return { ok: true };
}

export async function getTaskPoolAction(): Promise<{ ok: true; data: TaskPoolData } | Fail> {
  const gate = await ownerGate();
  if (!gate.ok) return gate;
  if (!rateLimit("admin-pool-read", 60, 60_000).ok) return { ok: false, error: "Slow down for a moment." };

  const [stats, templates] = await Promise.all([poolStats(), listPoolTemplates(400)]);
  return {
    ok: true,
    data: {
      stats,
      duplicates: findDuplicateGroups(templates),
      recent: [...templates].sort((a, b) => b.pool_seq - a.pool_seq).slice(0, 14),
    },
  };
}

const generateSchema = z.object({ count: z.number().int().min(1).max(12).optional() });

export async function generatePoolAction(
  input: unknown,
): Promise<{ ok: true; added: number; skipped: number; provider: string | null; model: string | null; message?: string } | Fail> {
  const gate = await ownerGate();
  if (!gate.ok) return gate;
  const parsed = generateSchema.safeParse(input ?? {});
  if (!parsed.success) return { ok: false, error: "Pick a count between 1 and 12." };
  if (!rateLimit("admin-pool-generate", 10, 60_000).ok) return { ok: false, error: "That's a lot of generation — give it a minute." };

  const result = await generatePoolTasks({ count: parsed.data.count ?? 8 });
  revalidatePath("/admin");
  revalidatePath("/tasks");
  if (!result.ok) return { ok: false, error: result.message ?? "Generation failed." };
  return {
    ok: true,
    added: result.added,
    skipped: result.skipped,
    provider: result.provider,
    model: result.model,
    ...(result.message ? { message: result.message } : {}),
  };
}

const removeSchema = z.object({
  pairs: z
    .array(z.object({ templateId: z.string().uuid(), keepId: z.string().uuid() }))
    .min(1)
    .max(200),
});

export async function removeDuplicatesAction(
  input: unknown,
): Promise<{ ok: true; removed: number; flagged: number } | Fail> {
  const gate = await ownerGate();
  if (!gate.ok) return gate;
  const parsed = removeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That selection didn't parse." };
  if (!rateLimit("admin-pool-dedupe", 20, 60_000).ok) return { ok: false, error: "Slow down for a moment." };

  const result = await removeDuplicatePairs(parsed.data.pairs);
  if (result.message) return { ok: false, error: result.message };
  revalidatePath("/admin");
  revalidatePath("/tasks");
  return { ok: true, removed: result.removed, flagged: result.flagged };
}

/* ── Pool template control ──────────────────────────────────────────────── */

const templatePatchSchema = z.object({
  templateId: z.string().uuid(),
  title: z.string().min(4).max(120).optional(),
  description: z.string().min(10).max(600).optional(),
  proofHint: z.string().max(140).optional(),
  basePoints: z.number().int().min(1).max(1000).optional(),
  co2Grams: z.number().int().min(0).max(20000).optional(),
  difficulty: z.number().int().min(1).max(5).optional(),
  cooldownHours: z.number().int().min(0).max(8760).optional(),
  status: z.enum(["active", "draft", "retired", "flagged_duplicate"]).optional(),
});

export async function updateTemplateAction(input: unknown): Promise<{ ok: true } | Fail> {
  const gate = await staffGate("moderator");
  if (!gate.ok) return gate;
  const parsed = templatePatchSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check the values — points 1–1000, difficulty 1–5." };
  if (!rateLimit("admin-template", 40, 60_000).ok) return { ok: false, error: "Slow down for a moment." };

  const patch: Record<string, unknown> = {};
  const f = parsed.data;
  if (f.title !== undefined) patch.title = f.title;
  if (f.description !== undefined) patch.description = f.description;
  if (f.proofHint !== undefined) patch.proof_hint = f.proofHint;
  if (f.basePoints !== undefined) patch.base_points = String(f.basePoints);
  if (f.co2Grams !== undefined) patch.co2_grams = String(f.co2Grams);
  if (f.difficulty !== undefined) patch.difficulty = String(f.difficulty);
  if (f.cooldownHours !== undefined) patch.cooldown_hours = String(f.cooldownHours);
  if (f.status !== undefined) patch.status = f.status;
  if (Object.keys(patch).length === 0) return { ok: false, error: "Nothing to change." };

  const supabase = await getServerSupabase();
  const { error } = await supabase!.rpc("admin_update_template", { p_template: f.templateId, p_patch: patch });
  if (error) return { ok: false, error: error.message.includes("forbidden") ? "Your role can't edit tasks." : error.message };
  revalidatePath("/admin");
  revalidatePath("/tasks");
  return { ok: true };
}

/* ── Force-assign / clear a person's line ──────────────────────────────── */

const assignSchema = z.object({ userId: z.string().uuid(), templateId: z.string().uuid() });

export async function forceAssignTaskAction(input: unknown): Promise<{ ok: true; alreadyToday?: boolean } | Fail> {
  const gate = await staffGate("moderator");
  if (!gate.ok) return gate;
  const parsed = assignSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That assignment didn't parse." };
  if (!rateLimit("admin-assign", 40, 60_000).ok) return { ok: false, error: "Slow down for a moment." };

  const supabase = await getServerSupabase();
  const { data, error } = await supabase!.rpc("admin_force_assign_task", { p_user: parsed.data.userId, p_template: parsed.data.templateId });
  if (error) return { ok: false, error: error.message.includes("forbidden") ? "Your role can't assign tasks." : "The task didn't land on their list." };
  revalidatePath("/admin");
  return { ok: true, alreadyToday: Boolean((data as { already_today?: boolean } | null)?.already_today) };
}

const clearSchema = z.object({ userId: z.string().uuid() });

export async function clearTodayTasksAction(input: unknown): Promise<{ ok: true; expired: number } | Fail> {
  const gate = await staffGate("moderator");
  if (!gate.ok) return gate;
  const parsed = clearSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That request didn't parse." };
  if (!rateLimit("admin-clear", 20, 60_000).ok) return { ok: false, error: "Slow down for a moment." };

  const supabase = await getServerSupabase();
  const { data, error } = await supabase!.rpc("admin_clear_today_tasks", { p_user: parsed.data.userId });
  if (error) return { ok: false, error: error.message.includes("forbidden") ? "Your role can't clear task lists." : "Couldn't clear their day." };
  revalidatePath("/admin");
  return { ok: true, expired: Number(data ?? 0) };
}

/* ── Streak + self-exclusion ────────────────────────────────────────────── */

const streakSchema = z.object({ userId: z.string().uuid(), streak: z.number().int().min(0).max(100000) });

export async function setStreakAction(input: unknown): Promise<{ ok: true } | Fail> {
  const gate = await staffGate("moderator");
  if (!gate.ok) return gate;
  const parsed = streakSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Streak must be 0 or more." };
  if (!rateLimit("admin-streak", 20, 60_000).ok) return { ok: false, error: "Slow down for a moment." };

  const supabase = await getServerSupabase();
  const { error } = await supabase!.rpc("admin_set_streak", { p_user: parsed.data.userId, p_streak: parsed.data.streak });
  if (error) return { ok: false, error: error.message.includes("forbidden") ? "Your role can't set streaks." : "The streak didn't save." };
  revalidatePath("/admin");
  return { ok: true };
}

const exclusionSchema = z.object({ userId: z.string().uuid(), days: z.number().int().min(0).max(3650) });

export async function setSelfExclusionAction(input: unknown): Promise<{ ok: true } | Fail> {
  const gate = await staffGate("moderator");
  if (!gate.ok) return gate;
  const parsed = exclusionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Exclusion must be 0–3650 days." };
  if (!rateLimit("admin-exclusion", 20, 60_000).ok) return { ok: false, error: "Slow down for a moment." };

  const supabase = await getServerSupabase();
  const { error } = await supabase!.rpc("admin_set_self_exclusion", { p_user: parsed.data.userId, p_days: parsed.data.days });
  if (error) return { ok: false, error: error.message.includes("forbidden") ? "Your role can't set exclusions." : "The exclusion didn't save." };
  revalidatePath("/admin");
  return { ok: true };
}

/* ── Grant an item (no ledger movement) ────────────────────────────────── */

const grantItemSchema = z.object({ userId: z.string().uuid(), itemId: z.string().uuid(), quantity: z.number().int().min(1).max(99).optional() });

export async function grantItemAction(input: unknown): Promise<{ ok: true } | Fail> {
  const gate = await staffGate("moderator");
  if (!gate.ok) return gate;
  const parsed = grantItemSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Pick an item and a quantity of 1–99." };
  if (!rateLimit("admin-grant-item", 20, 60_000).ok) return { ok: false, error: "Slow down for a moment." };

  const supabase = await getServerSupabase();
  const { error } = await supabase!.rpc("admin_grant_item", {
    p_user: parsed.data.userId,
    p_item: parsed.data.itemId,
    p_quantity: parsed.data.quantity ?? 1,
  });
  if (error) return { ok: false, error: error.message.includes("forbidden") ? "Your role can't grant items." : "The item didn't land." };
  revalidatePath("/admin");
  return { ok: true };
}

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

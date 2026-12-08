"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isDemoMode } from "@/lib/env";
import { getServerSupabase } from "@/lib/supabase/server";

const onboardingSchema = z.object({
  interests: z.array(z.enum(["energy", "water", "waste", "transport", "food", "nature", "community", "learning"])).min(1).max(8),
  dailyGoal: z.union([z.literal(1), z.literal(3), z.literal(6)]),
  companion: z.enum(["fern", "rill", "volt", "lumen"]),
});

export type OnboardingResult = { ok: true; balance: number | null; demo: boolean } | { ok: false; error: string };

/**
 * Completes onboarding (§10.5). The 200 Spark welcome grant is paid inside
 * `complete_onboarding()` via credit_user() with an idempotency key, so a
 * double-submit can never pay twice.
 */
export async function completeOnboardingAction(input: unknown): Promise<OnboardingResult> {
  const parsed = onboardingSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Pick at least one interest." };
  if (isDemoMode) return { ok: true, balance: null, demo: true };

  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: "Not signed in." };
  const { data, error } = await supabase.rpc("complete_onboarding", {
    p_interests: parsed.data.interests,
    p_daily_goal: parsed.data.dailyGoal,
    p_companion: parsed.data.companion,
  });
  if (error) return { ok: false, error: "We couldn't save that. Please try again." };
  revalidatePath("/dashboard");
  const balance = (data as { balance?: number } | null)?.balance ?? null;
  return { ok: true, balance, demo: false };
}

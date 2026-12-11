"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import sharp from "sharp";
import { z } from "zod";
import { clientIp, rateLimit } from "@/lib/auth/guards";
import { DEMO_TASKS } from "@/lib/demo/fixtures";
import { creditDemo, demoSlice, mutateDemoSession } from "@/lib/demo/session";
import { isDemoMode } from "@/lib/env";
import { getServerSupabase } from "@/lib/supabase/server";
import { verifyPhotoSubmission } from "@/lib/tasks/photo-verify";
import { maybeGrowPool } from "@/lib/tasks/pool";

export type ProofVerdict =
  | { outcome: "verified"; spark: number; confidence: number | null; aiReason?: string | null; demo: boolean; wallet?: { balance: number; locked: number } }
  | { outcome: "review"; message: string; aiReason?: string | null; demo: boolean }
  | { outcome: "rejected"; reason: string; resubmit: boolean; aiGenerated?: boolean; aiConfidence?: number | null; demo: boolean }
  | { outcome: "error"; message: string };

const MAX_PHOTO_BYTES = 12 * 1024 * 1024;
const base = z.object({ taskId: z.string().min(1).max(64), kind: z.enum(["photo", "receipt", "checkbox", "none", "timer", "quiz", "geo"]) });

const FRIENDLY: Record<string, string> = {
  task_not_active: "This task is no longer active.",
  task_expired: "This task expired at midnight.",
  task_not_found: "We couldn't find that task.",
  timer_not_started: "Start the timer first.",
  invalid_proof_path: "That upload didn't land in your proof folder.",
  account_restricted: "Your account can't submit proofs right now.",
  proof_type_not_supported: "This proof type arrives in a later phase.",
};

/**
 * Proof submission (§11.3). The decision is made inside Postgres by
 * submit_task_proof() under the caller's own JWT — server-authoritative
 * without the service-role key. Photos are re-encoded with sharp first,
 * which strips EXIF/GPS, and stored in the caller's private proofs folder.
 */
export async function submitProofAction(form: FormData): Promise<ProofVerdict> {
  const parsed = base.safeParse({ taskId: form.get("taskId"), kind: form.get("kind") });
  if (!parsed.success) return { outcome: "error", message: "That submission was malformed." };
  const { taskId, kind } = parsed.data;

  if (isDemoMode) return demoVerdict(taskId, kind, form);

  const supabase = await getServerSupabase();
  if (!supabase) return { outcome: "error", message: "Verification isn't configured." };
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { outcome: "error", message: "Please sign in again." };

  const limit = rateLimit(`proof:${auth.user.id}:${await clientIp()}`, 20, 10 * 60_000);
  if (!limit.ok) return { outcome: "error", message: "Too many submissions — take a breather and try again shortly." };

  const proof: Record<string, unknown> = {};

  if (kind === "photo" || kind === "receipt") {
    const file = form.get("photo");
    if (!(file instanceof File) || file.size === 0) return { outcome: "error", message: "Attach a photo first." };
    if (file.size > MAX_PHOTO_BYTES) return { outcome: "error", message: "That photo is over 12 MB." };
    let jpeg: Buffer;
    try {
      jpeg = await sharp(Buffer.from(await file.arrayBuffer()))
        .rotate() // honour orientation, then drop every metadata block on re-encode
        .resize(2048, 2048, { fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 85, mozjpeg: true })
        .toBuffer();
    } catch {
      return { outcome: "error", message: "We couldn't read that image. Try a JPEG or PNG." };
    }
    const path = `${auth.user.id}/${taskId}-${randomUUID()}.jpg`;
    const { error: upErr } = await supabase.storage.from("proofs").upload(path, jpeg, { contentType: "image/jpeg", upsert: false });
    if (upErr) return { outcome: "error", message: "Upload failed. Please try again." };
    proof.proof_url = path;

    // Vision pass before the verdict is stored: the photo and the task text go
    // to a multimodal model, which decides whether the image shows the task,
    // and whether it is a real photograph at all. A provider outage returns
    // null and the submission simply goes to the human queue as before.
    const { data: row } = await supabase
      .from("user_tasks")
      .select("template_id, task_templates(title, description, proof_hint, category)")
      .eq("id", taskId)
      .eq("user_id", auth.user.id)
      .maybeSingle();
    const tpl = (Array.isArray(row?.task_templates) ? row?.task_templates[0] : row?.task_templates) as
      | { title: string; description: string; proof_hint: string | null; category: string }
      | null
      | undefined;
    if (tpl) {
      const verdict = await verifyPhotoSubmission({
        title: tpl.title,
        description: tpl.description,
        proofHint: tpl.proof_hint ?? null,
        category: tpl.category,
        kind,
        jpeg,
      });
      if (verdict) proof.ai_verdict = verdict;
    }
  }
  if (kind === "quiz") {
    const answers = String(form.get("answers") ?? "").split(",").filter(Boolean).map(Number);
    proof.answers = answers;
  }

  const { data, error } = await supabase.rpc("submit_task_proof", { p_task: taskId, p_proof: proof });
  if (error) {
    const key = Object.keys(FRIENDLY).find((k) => error.message.includes(k));
    return { outcome: "error", message: key ? FRIENDLY[key] : "Verification failed. Your task is still active — try again." };
  }
  revalidatePath("/tasks");
  revalidatePath("/dashboard");

  const r = data as { outcome: string; spark?: number; reason?: string; resubmit?: boolean; ai_reason?: string; ai_generated?: boolean; ai_confidence?: number };

  if (r.outcome === "verified") {
    // Every fifth verification checks whether the pool can still carry the
    // next person, and tops it up if not. Best-effort: never blocks a payout.
    const userId = auth.user.id;
    after(async () => {
      try {
        const { count } = await supabase.from("user_tasks").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("state", "verified");
        await maybeGrowPool(count ?? 0);
      } catch {
        /* growth is opportunistic */
      }
    });
    return { outcome: "verified", spark: Number(r.spark ?? 0), confidence: null, aiReason: r.ai_reason ?? null, demo: false };
  }
  if (r.outcome === "review") {
    return {
      outcome: "review",
      message: "Submitted. A reviewer will check it — you're paid the moment it's approved, with no penalty for the wait.",
      aiReason: r.ai_reason ?? null,
      demo: false,
    };
  }
  return {
    outcome: "rejected",
    reason: r.reason ?? "Not quite.",
    resubmit: Boolean(r.resubmit),
    aiGenerated: Boolean(r.ai_generated),
    aiConfidence: typeof r.ai_confidence === "number" ? r.ai_confidence : null,
    demo: false,
  };
}

/** Records the server's own start time for timer proofs; the client clock is never trusted. */
export async function startTimerAction(taskId: string): Promise<{ ok: boolean; startedAt?: string }> {
  if (isDemoMode) return { ok: true, startedAt: new Date().toISOString() };
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false };
  const { data, error } = await supabase.rpc("start_task_timer", { p_task: taskId });
  return error ? { ok: false } : { ok: true, startedAt: String(data) };
}

export async function selfAssignAction(templateId: string): Promise<{ ok: boolean; message?: string }> {
  if (isDemoMode) return { ok: false, message: "Self-assignment needs the live backend." };
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, message: "Not signed in." };
  const { error } = await supabase.rpc("self_assign_task", { p_template: templateId });
  if (error) {
    const msg = error.message.includes("already_assigned")
      ? "Already on today's list."
      : error.message.includes("cooldown")
        ? "You did this one recently — it's on cooldown."
        : error.message.includes("daily_cap")
          ? "You've added the maximum for today."
          : "Couldn't add that task.";
    return { ok: false, message: msg };
  }
  revalidatePath("/tasks");
  return { ok: true };
}

/* Demo mode: deterministic verdicts so every path of the UI can be explored.
 * The value comes from the fixture task (never the client), and a verified
 * task pays the visitor's shared demo wallet through the same taper and
 * idempotency rules as credit_user(). */
async function demoVerdict(taskId: string, kind: string, form: FormData): Promise<ProofVerdict> {
  await new Promise((r) => setTimeout(r, kind === "photo" || kind === "receipt" ? 1800 : 700));
  const task = DEMO_TASKS.find((t) => t.id === taskId);
  if (!task) return { outcome: "error", message: "We couldn't find that task." };
  const verified = (confidence: number | null) =>
    mutateDemoSession((s): ProofVerdict => {
      const done = demoSlice(s, "tasks", () => ({ verified: {} as Record<string, { spark: number; at: string; confidence: number | null }> }));
      if (done.verified[taskId]) return { outcome: "error", message: "This task is already verified." };
      const e = creditDemo(s, {
        amount: task.spark,
        reason: "task_verified",
        memo: task.isDailyBonus ? `${task.title} (1.5× bonus)` : task.title,
        refType: "task",
        refHref: "/tasks?tab=completed",
        idempotencyKey: `task:${taskId}`,
        metadata: { co2_grams: task.co2Grams, daily_bonus: task.isDailyBonus, ...(confidence ? { confidence } : {}) },
      });
      done.verified[taskId] = { spark: e.amount, at: e.createdAt, confidence };
      return { outcome: "verified", spark: e.amount, confidence, demo: true, wallet: { balance: s.wallet.balance, locked: s.wallet.locked } };
    });
  if (kind === "photo" || kind === "receipt") {
    const file = form.get("photo");
    if (!(file instanceof File) || file.size === 0) return { outcome: "error", message: "Attach a photo first." };
    return verified(0.93);
  }
  if (kind === "quiz") {
    const score = Number(form.get("score") ?? 0);
    return score >= 2 ? verified(null) : { outcome: "rejected", reason: `You scored ${score} of 3 — you need 2 to pass.`, resubmit: true, demo: true };
  }
  return verified(null);
}

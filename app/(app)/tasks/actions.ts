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
  photo_required: "Attach a photo first — every completion carries its evidence.",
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
  // A verified task can settle a running duel on the spot (the DB trigger
  // does the awarding); this just makes the duels board show it at once.
  revalidatePath("/duels");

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

/* ── Custom tasks (§1.6) ────────────────────────────────────────────────── */

const proposalSchema = z.object({
  title: z.string().trim().min(8).max(120),
  description: z.string().trim().min(20).max(600),
  category: z.enum(["energy", "water", "waste", "transport", "food", "nature", "community", "learning"]),
  difficulty: z.number().int().min(1).max(5),
  imageUrl: z.string().max(200).nullable().optional(),
  proof: z.enum(["photo", "receipt", "checkbox", "timer"]).nullable().optional(),
});

export type ProposeResult = { ok: true; id: string } | { ok: false; error: string };

const PROPOSE_ERRORS: Record<string, string> = {
  title_length: "The title needs 8–120 characters.",
  description_length: "Describe it in 20–600 characters, so a reviewer knows exactly what to look for.",
  difficulty_range: "Pick a difficulty between 1 and 5.",
  invalid_media_path: "That image didn't come from your uploads.",
  account_restricted: "Your account can't propose tasks right now.",
  rate_limited: "You've proposed a few tasks today — the line is full. Try again tomorrow.",
};

/** A member proposes their own task. It joins the shared line only after a moderator clears it. */
export async function proposeTaskAction(input: unknown): Promise<ProposeResult> {
  const parsed = proposalSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Fill every field: title (8+ chars), description (20+ chars), category and difficulty." };
  if (isDemoMode) {
    await new Promise((r) => setTimeout(r, 600));
    return { ok: true, id: `demo-${Date.now()}` };
  }
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: "Not signed in." };
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { ok: false, error: "Please sign in again." };
  const limit = rateLimit(`propose:${auth.user.id}`, 4, 24 * 3600_000);
  if (!limit.ok) return { ok: false, error: PROPOSE_ERRORS.rate_limited };

  const { data, error } = await supabase.rpc("propose_custom_task", {
    p_title: parsed.data.title,
    p_description: parsed.data.description,
    p_category: parsed.data.category,
    p_difficulty: parsed.data.difficulty,
    p_image_url: parsed.data.imageUrl ?? null,
    p_proof: parsed.data.proof ?? null,
  });
  if (error) {
    const known = Object.keys(PROPOSE_ERRORS).find((k) => error.message.includes(k));
    return { ok: false, error: known ? PROPOSE_ERRORS[known] : "The proposal didn't land — try again in a moment." };
  }
  revalidatePath("/tasks");
  return { ok: true, id: String((data as { id?: string })?.id ?? "") };
}

/** The viewer's own proposals, with the review verdict if one has landed. */
export async function myProposalsAction(): Promise<{ ok: true; proposals: { id: string; title: string; state: string; note: string | null; createdAt: string }[] } | { ok: false; error: string }> {
  if (isDemoMode) return { ok: true, proposals: [] };
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: "Not signed in." };
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { ok: false, error: "Please sign in again." };
  const { data, error } = await supabase
    .from("task_templates")
    .select("id, title, review_status, created_at")
    .eq("generated_by", auth.user.id)
    .neq("review_status", "approved")
    .order("created_at", { ascending: false })
    .limit(12);
  if (error) return { ok: false, error: "Your proposals wouldn't load." };
  return {
    ok: true,
    proposals: (data ?? []).map((t) => ({
      id: String(t.id),
      title: String(t.title),
      state: String(t.review_status),
      // The reviewer's reason lives on the audit trail; surface it as a note.
      note: null,
      createdAt: String(t.created_at),
    })),
  };
}

export type UploadKind = "task-art" | "post-media";

/**
 * One upload path for both editors: images land in the caller's own folder
 * ("task-art/<uid>/…" is admin-visible, "posts/<uid>/…" public) with sharp
 * re-encoding, so nothing oversized or malformed ever reaches the bucket.
 */
const uploadSchema = z.object({ kind: z.enum(["task-art", "post-media"]) });
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

export async function uploadImageAction(form: FormData): Promise<{ ok: true; path: string; width: number; height: number } | { ok: false; error: string }> {
  const parsed = uploadSchema.safeParse({ kind: form.get("kind") });
  if (!parsed.success) return { ok: false, error: "That upload wasn't shaped right." };
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose an image first." };
  if (file.size > MAX_IMAGE_BYTES) return { ok: false, error: "Images cap at 8 MB." };

  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: "Not signed in." };
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { ok: false, error: "Please sign in again." };
  const limit = rateLimit(`imgup:${auth.user.id}`, 30, 10 * 60_000);
  if (!limit.ok) return { ok: false, error: "A few too many uploads — give it a minute." };

  let jpeg: Buffer;
  let width = 0;
  let height = 0;
  try {
    // Long edge 1920 is plenty for cards and feed grids; EXIF is stripped on re-encode.
    const out = await sharp(Buffer.from(await file.arrayBuffer()))
      .rotate()
      .resize(1920, 1920, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 84, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    jpeg = out.data;
    width = out.info.width;
    height = out.info.height;
  } catch {
    return { ok: false, error: "We couldn't read that image. Try a JPEG, PNG or WebP." };
  }
  const folder = parsed.data.kind === "task-art" ? "task-art" : "posts";
  const path = `${folder}/${auth.user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const { error } = await supabase.storage.from("media").upload(path, jpeg, { contentType: "image/jpeg", upsert: false });
  if (error) return { ok: false, error: "The upload failed — try again in a moment." };
  return { ok: true, path, width, height };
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

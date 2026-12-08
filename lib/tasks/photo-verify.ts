import "server-only";

import { z } from "zod";
import { completeJson } from "@/lib/agent/providers/registry";
import { isDemoMode } from "@/lib/env";

/**
 * Photo proof verification (§11.3).
 *
 * The photo and the exact task text go to a vision model, which answers three
 * questions at once: does the image show this task being done, is the image a
 * real photograph, and how sure is it. Only providers with a vision model are
 * routed here (see readCompatProviders); the chain falls over to the next one
 * on failure, and if all of them are down the submission simply goes to the
 * human queue — a provider outage never blocks a task.
 *
 * AI-generated images are rejected by policy: a generated picture is not proof
 * that anything happened.
 */

const VerdictSchema = z.object({
  verified: z.boolean(),
  confidence: z.number(),
  reason: z.string().max(400),
  ai_generated: z.boolean(),
  ai_confidence: z.number(),
});

/** Confidence needed to pay without a human. */
const PASS_AT = 0.65;
/** Confidence needed to call an image synthetic. */
const AI_IMAGE_AT = 0.6;

export interface PhotoVerdict {
  decision: "verified" | "rejected" | "review";
  verified: boolean;
  confidence: number;
  reason: string;
  ai_generated: boolean;
  ai_confidence: number;
  provider: string;
  model: string;
  checked_at: string;
}

const SYSTEM = {
  stable: [
    "You are the proof reviewer for EcoSpark, a sustainability app where people are paid for real-world actions.",
    "You receive one photo and the task the person claims to have done.",
    "Decide, strictly:",
    "1. verified — the photo itself shows this specific task having been done. Partial or generic evidence is not enough.",
    "2. ai_generated — the image looks synthetic: AI generation, CGI, a 3D render, an illustration, or an edited composite. Set this true whenever the image is not a real camera photograph, including screenshots of images.",
    "3. confidence — your certainty in `verified`; ai_confidence — your certainty in `ai_generated`.",
    "4. reason — one short sentence the person will read. If not verified, say what was missing.",
    "A photo of a screen, a stock image, a drawing or a duplicate of the same shot is not proof. Be fair but do not be generous: fake proof costs real money.",
    "Return only the JSON object the schema asks for.",
  ].join("\n"),
  context: "The task and the photo are the only evidence you have.",
};

export async function verifyPhotoSubmission(input: {
  title: string;
  description: string;
  proofHint: string | null;
  category: string;
  kind: "photo" | "receipt";
  jpeg: Buffer;
  signal?: AbortSignal;
}): Promise<PhotoVerdict | null> {
  if (isDemoMode) return null;

  const prompt = [
    `Task: ${input.title}`,
    `What counts: ${input.description}`,
    input.proofHint ? `Expected proof: ${input.proofHint}` : "",
    `Category: ${input.category}. Proof type: ${input.kind === "receipt" ? "a receipt or ticket" : "a photograph"}.`,
  ]
    .filter(Boolean)
    .join("\n");

  const completion = await completeJson(
    "verify_photo",
    VerdictSchema,
    {
      system: SYSTEM,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            { type: "image", mediaType: "image/jpeg", data: input.jpeg.toString("base64") },
          ],
        },
      ],
      signal: input.signal,
    },
  );
  if (!completion) return null;

  const v = completion.value;
  const confidence = clamp(v.confidence);
  const aiConfidence = clamp(v.ai_confidence);
  const reason = v.reason.trim().slice(0, 300) || "The photo did not clearly show this task.";

  let decision: PhotoVerdict["decision"] = "review";
  if (v.ai_generated && aiConfidence >= AI_IMAGE_AT) decision = "rejected";
  else if (v.verified && confidence >= PASS_AT) decision = "verified";

  return {
    decision,
    verified: v.verified,
    confidence,
    reason:
      decision === "rejected"
        ? "This image looks AI-generated or edited, and generated images can't prove a real-world action. Please upload a photo you took yourself."
        : reason,
    ai_generated: v.ai_generated,
    ai_confidence: aiConfidence,
    provider: completion.provider.label,
    model: completion.model,
    checked_at: new Date().toISOString(),
  };
}

function clamp(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

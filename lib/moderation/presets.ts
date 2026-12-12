/** The reviewer's reason presets (§1.2) — one tap, fully worded. Shared by the console's review and proposal rooms. */
export const REVIEW_PRESETS = {
  reject: ["The photo doesn't show the task being done.", "The image is too dark or blurry to verify.", "This looks like the task's sample image, not the real thing.", "The same photo was used for another task.", "The action isn't finished in this photo."],
  approve: ["Great, clean shot — verified.", "Proof checks out, thanks.", "Exactly what the task asked for."],
  proposal: ["The description doesn't say what to photograph.", "This duplicates a task already in the pool.", "The action can't be verified from a photo as written."],
} as const;

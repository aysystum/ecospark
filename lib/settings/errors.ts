import { formatSpark } from "@/lib/economy/format";

/**
 * Postgres raises short machine codes (`raise exception 'username_taken'`);
 * users get a sentence that says what happened and what to do next.
 */
const MESSAGES: { match: RegExp; text: string | ((ctx: ErrorContext) => string) }[] = [
  { match: /not_authenticated|jwt expired|invalid jwt/i, text: "Your session has ended. Sign in again, then retry." },
  { match: /username_invalid_format|username_invalid/i, text: "Usernames start with a letter and use 3 to 20 lowercase letters, digits or underscores." },
  { match: /username_reserved/i, text: "That username is reserved. Try a variation, for example with a number or underscore." },
  { match: /username_taken/i, text: "Someone already has that username. Try another." },
  { match: /username_change_cooldown/i, text: "You can change your username once every 30 days. Try again after the date shown." },
  {
    match: /insufficient_funds/i,
    text: (ctx) =>
      ctx.cost
        ? `You need ${formatSpark(ctx.cost)} Spark for this. Verify a few more tasks and come back.`
        : "You don't have enough Spark for this yet. Verify a few more tasks and come back.",
  },
  { match: /self_exclusion_cannot_shorten/i, text: "Your current Arena break lasts longer than that. You can extend it, but not shorten it." },
  { match: /confirmation_mismatch/i, text: "The confirmation text didn't match. Type it exactly as shown." },
  { match: /invalid_period/i, text: "Choose one of the listed break lengths." },
  { match: /grace_period_over/i, text: "The 30-day window to restore this account has passed." },
  { match: /nothing_to_cancel/i, text: "This account isn't scheduled for deletion." },
  { match: /system_notices_required/i, text: "Account and security notices always arrive in the app and by email." },
  { match: /settings_too_large/i, text: "That change is too large to save. Reload the page and try again." },
  { match: /invalid_setting/i, text: "That setting isn't valid anymore. Reload the page and try again." },
  { match: /pick_an_interest|invalid_interest/i, text: "Pick at least one interest from the list." },
  { match: /invalid_goal/i, text: "Choose a daily goal of 1, 3 or 6 tasks." },
  { match: /invalid_companion/i, text: "Choose one of the four companions." },
  { match: /rate_limited|too many/i, text: "That's a lot of requests in a short time. Wait a minute, then try again." },
  { match: /fetch failed|network|timeout/i, text: "We couldn't reach the server. Check your connection and try again." },
];

export interface ErrorContext {
  /** Spark cost of the attempted action, for insufficient-funds copy. */
  cost?: number;
}

export function friendlyError(raw: string | null | undefined, ctx: ErrorContext = {}, fallback = "That didn't save. Try again in a moment."): string {
  if (!raw) return fallback;
  for (const m of MESSAGES) {
    if (m.match.test(raw)) return typeof m.text === "function" ? m.text(ctx) : m.text;
  }
  return fallback;
}

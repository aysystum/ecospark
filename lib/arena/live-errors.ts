/**
 * The live RPC error vocabulary, in plain language. Lives in its own module
 * because "use server" files may only export async functions.
 */
export const LIVE_ERROR_MAP: Record<string, string> = {
  insufficient_funds: "You don't have enough Spark for that.",
  bet_below_min: "That stake is below the table minimum.",
  bet_above_max: "That stake is above your tier's cap.",
  arena_tier_required: "The Arena opens at Sapling tier.",
  self_excluded: "You've paused the Arena on this account.",
  account_restricted: "This account can't play right now.",
  seed_changed: "The seed changed mid-flight — your stake is safe; reload and retry.",
  nonce_conflict: "That bet raced another — reload and retry.",
  arena_round_open: "Finish your open round first.",
  game_disabled: "That table is closed right now.",
  bet_not_found: "That round is no longer open.",
  round_not_open: "That round already settled.",
  round_conflict: "That move raced another — reload.",
  invalid_outcome: "The round replay didn't line up — reload.",
  user_required: "Please sign in again.",
};

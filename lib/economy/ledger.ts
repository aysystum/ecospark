/**
 * Ledger reasons (spec §5.2, §7) — the TypeScript mirror of the
 * `public.ledger_reason` enum and of is_faucet_reason() / is_tapered_reason()
 * in 20261202000300_economy.sql. Labels and groups drive the wallet UI.
 */

export const LEDGER_REASONS = [
  // faucets (§7.1)
  "task_verified", "task_bonus", "daily_bonus", "streak_bonus", "streak_milestone",
  "referral_bonus", "referral_milestone", "learn_completed", "quiz_perfect",
  "achievement", "season_pass", "leaderboard_prize", "guild_payout", "event_reward",
  "welcome_grant",
  // sinks (§7.2)
  "case_purchase", "reward_purchase", "marketplace_buy", "marketplace_sell", "craft_cost",
  "streak_freeze", "task_reroll", "username_change", "guild_creation", "season_pass_purchase",
  // arena (§20)
  "bet_stake", "bet_payout", "bet_refund",
  "perp_margin", "perp_pnl", "perp_fee", "perp_funding", "perp_liquidation",
  "market_stake", "market_payout", "market_refund",
  "pool_contribution", "pool_payout",
  // operations
  "admin_grant", "admin_revoke", "migration_baseline", "correction",
] as const;

export type LedgerReason = (typeof LEDGER_REASONS)[number];

const FAUCETS = new Set<LedgerReason>([
  "task_verified", "task_bonus", "daily_bonus", "streak_bonus", "streak_milestone",
  "referral_bonus", "referral_milestone", "learn_completed", "quiz_perfect",
  "achievement", "season_pass", "leaderboard_prize", "guild_payout", "event_reward", "welcome_grant",
]);
const TAPERED = new Set<LedgerReason>(["task_verified", "task_bonus", "learn_completed", "quiz_perfect"]);

/** Faucets raise lifetime points (and so tier) as well as the balance. */
export function isFaucetReason(r: LedgerReason): boolean {
  return FAUCETS.has(r);
}

/** Tapered faucets pass through the daily soft taper (§7.4). */
export function isTaperedReason(r: LedgerReason): boolean {
  return TAPERED.has(r);
}

export function isLedgerReason(v: unknown): v is LedgerReason {
  return typeof v === "string" && (LEDGER_REASONS as readonly string[]).includes(v);
}

/** Wallet filter groups (§15). */
export type LedgerGroup = "earned" | "spent" | "arena" | "admin";

const ARENA = new Set<LedgerReason>([
  "bet_stake", "bet_payout", "bet_refund", "perp_margin", "perp_pnl", "perp_fee", "perp_funding",
  "perp_liquidation", "market_stake", "market_payout", "market_refund", "pool_contribution", "pool_payout",
]);
const ADMIN = new Set<LedgerReason>(["admin_grant", "admin_revoke", "migration_baseline", "correction"]);

export function ledgerGroup(r: LedgerReason): LedgerGroup {
  if (ARENA.has(r)) return "arena";
  if (ADMIN.has(r)) return "admin";
  return FAUCETS.has(r) || r === "marketplace_sell" ? "earned" : "spent";
}

/** Plain, user-facing names for each reason. */
export const LEDGER_LABELS: Record<LedgerReason, string> = {
  task_verified: "Task verified",
  task_bonus: "Task bonus",
  daily_bonus: "Daily login bonus",
  streak_bonus: "Streak bonus",
  streak_milestone: "Streak milestone",
  referral_bonus: "Referral bonus",
  referral_milestone: "Referral milestone",
  learn_completed: "Course completed",
  quiz_perfect: "Perfect quiz bonus",
  achievement: "Achievement unlocked",
  season_pass: "Season pass reward",
  leaderboard_prize: "Weekly leaderboard prize",
  guild_payout: "Grove payout",
  event_reward: "World event reward",
  welcome_grant: "Welcome grant",
  case_purchase: "Case opened",
  reward_purchase: "Shop purchase",
  marketplace_buy: "Marketplace purchase",
  marketplace_sell: "Marketplace sale",
  craft_cost: "Crafting",
  streak_freeze: "Streak freeze",
  task_reroll: "Task reroll",
  username_change: "Username change",
  guild_creation: "Grove founded",
  season_pass_purchase: "Season pass",
  bet_stake: "Arena stake",
  bet_payout: "Arena payout",
  bet_refund: "Arena refund",
  perp_margin: "Position margin",
  perp_pnl: "Position closed",
  perp_fee: "Trading fee",
  perp_funding: "Funding payment",
  perp_liquidation: "Position liquidated",
  market_stake: "Prediction stake",
  market_payout: "Prediction payout",
  market_refund: "Prediction refund",
  pool_contribution: "Pool contribution",
  pool_payout: "Pool payout",
  admin_grant: "Adjustment from EcoSpark",
  admin_revoke: "Adjustment from EcoSpark",
  migration_baseline: "Opening balance",
  correction: "Correction",
};

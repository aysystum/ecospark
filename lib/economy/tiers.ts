/**
 * Tier progression — spec §7.3 and Appendix A.
 *
 * `lifetime_points` is monotonic and separate from the spendable balance, so
 * spending Spark never costs tier. The Postgres `tier_for_points()` function
 * mirrors `tierForPoints` exactly; a boundary moves in both places together.
 */

export type TierId = 0 | 1 | 2 | 3 | 4 | 5;

export interface Tier {
  id: TierId;
  name: string;
  threshold: number;
  unlocks: string[];
  /** CSS custom property suffix used for the tier's accent. */
  hue: string;
}

export const TIERS: readonly Tier[] = [
  { id: 0, name: "Seedling", threshold: 0, unlocks: ["Daily tasks", "Learn", "Community"], hue: "seedling" },
  { id: 1, name: "Sapling", threshold: 1_000, unlocks: ["Arena casino", "Join a Grove"], hue: "sapling" },
  { id: 2, name: "Grove", threshold: 5_000, unlocks: ["Prediction markets", "Found a Grove"], hue: "grove" },
  { id: 3, name: "Canopy", threshold: 15_000, unlocks: ["Perpetual futures", "Rare cosmetics"], hue: "canopy" },
  { id: 4, name: "Heartwood", threshold: 50_000, unlocks: ["Epic cosmetics", "Higher Arena limits"], hue: "heartwood" },
  { id: 5, name: "Old Growth", threshold: 150_000, unlocks: ["Mythic cosmetics", "Legacy title", "Prestige"], hue: "oldgrowth" },
] as const;

export function tierForPoints(lifetime: number): TierId {
  if (!Number.isFinite(lifetime) || lifetime < 0) return 0;
  for (let i = TIERS.length - 1; i >= 0; i--) {
    if (lifetime >= TIERS[i].threshold) return TIERS[i].id;
  }
  return 0;
}

export interface TierProgress {
  tier: Tier;
  next: Tier | null;
  /** 0..1 progress from the current threshold to the next one. 1 at max tier. */
  pct: number;
  /** Lifetime Spark still needed for the next tier; 0 at max tier. */
  toNext: number;
}

export function tierProgress(lifetime: number): TierProgress {
  const tier = TIERS[tierForPoints(lifetime)];
  const next = TIERS[tier.id + 1] ?? null;
  if (!next) return { tier, next: null, pct: 1, toNext: 0 };
  const span = next.threshold - tier.threshold;
  const into = Math.max(0, lifetime - tier.threshold);
  return { tier, next, pct: Math.min(1, into / span), toNext: Math.max(0, next.threshold - lifetime) };
}

/** Prestige (§23.7): +2% earn rate per level, capped at +20%. */
export const PRESTIGE_STEP = 0.02;
export const PRESTIGE_CAP = 0.2;

export function prestigeMultiplier(prestige: number): number {
  const level = Math.max(0, Math.floor(prestige));
  return 1 + Math.min(PRESTIGE_CAP, level * PRESTIGE_STEP);
}

/** Feature gates by tier (§7.3, §20). */
export const GATES = {
  arenaCasino: 1,
  guildJoin: 1,
  predictionMarkets: 2,
  guildCreate: 2,
  perps: 3,
} as const satisfies Record<string, TierId>;

export function meetsGate(tier: number, gate: keyof typeof GATES): boolean {
  return tier >= GATES[gate];
}

/** Casino max bet scales with tier (§20.2): 1,000 at Sapling → 100,000 at Old Growth. */
export const CASINO_MAX_BET_BY_TIER: Readonly<Record<TierId, number>> = {
  0: 0,
  1: 1_000,
  2: 5_000,
  3: 15_000,
  4: 50_000,
  5: 100_000,
};
export const CASINO_MIN_BET = 10;

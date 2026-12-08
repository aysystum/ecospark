/**
 * Parimutuel prediction markets — spec §20.4.
 *
 *   T = Σ pools,  W = pool on the winning outcome,  r = rake (default 3%, ≤ 4 decimals)
 *   payout  = floor(a · T · (1 − r) / W)        per winning stake, computed exactly
 *   rake    = floor(T · r)
 *   dust    = T − Σ payouts − rake  ≥ 0          (rounding remainder, reported)
 *   odds_o  = T · (1 − r) / pool_o               (live; moves as people stake)
 *
 * Full refund, no rake (reason `market_refund`) when the market is void, when only one
 * outcome received stakes, or when nobody backed the winner (W = 0).
 */

export const PARIMUTUEL_RAKE = 0.03;
export const PARIMUTUEL_MAX_RAKE = 0.2;

export interface ParimutuelStake {
  id: string;
  outcome: string;
  /** Whole Spark, > 0. */
  amount: number;
}

export type ParimutuelResolution = { winner: string } | { void: true };
export type ParimutuelReason = "resolved" | "void" | "single_sided" | "no_winner";

export interface ParimutuelPayout {
  id: string;
  outcome: string;
  amount: number;
  payout: number;
}

export interface ParimutuelSettlement {
  status: "paid" | "refunded";
  reason: ParimutuelReason;
  /** T */
  total: number;
  /** W (0 when refunded for want of a winner). */
  winningPool: number;
  /** One entry per stake, in input order (losing stakes pay 0). */
  payouts: ParimutuelPayout[];
  rake: number;
  dust: number;
}

/** Rake in basis points; must lie in [0, 0.2] with at most four decimals (numeric(5,4)). */
function rakeBps(rake: number): number {
  const bps = Math.round(rake * 10_000);
  if (!Number.isFinite(rake) || Math.abs(rake * 10_000 - bps) > 1e-6 || rake < 0 || rake > PARIMUTUEL_MAX_RAKE) {
    throw new RangeError(`rake must be in [0, ${PARIMUTUEL_MAX_RAKE}] with at most 4 decimals (got ${rake})`);
  }
  return bps;
}

function assertStakes(stakes: readonly ParimutuelStake[]): void {
  for (const s of stakes) {
    if (typeof s.outcome !== "string" || s.outcome.length === 0) throw new RangeError("stake outcome must be a non-empty string");
    if (!Number.isSafeInteger(s.amount) || s.amount <= 0) throw new RangeError(`stake amount must be a positive integer (got ${s.amount})`);
  }
}

function assertPool(amount: number, name: string): void {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new RangeError(`${name} must be a non-negative integer (got ${amount})`);
}

/** Total staked per outcome. */
export function parimutuelPools(stakes: readonly ParimutuelStake[]): Record<string, number> {
  assertStakes(stakes);
  const pools: Record<string, number> = {};
  for (const s of stakes) pools[s.outcome] = (pools[s.outcome] ?? 0) + s.amount;
  return pools;
}

function poolTotal(pools: Readonly<Record<string, number>>): number {
  return Object.entries(pools).reduce((sum, [name, amount]) => {
    assertPool(amount, `pool "${name}"`);
    return sum + amount;
  }, 0);
}

/** Live decimal odds per outcome, T·(1 − r)/pool_o; null for an empty pool. */
export function parimutuelOdds(pools: Readonly<Record<string, number>>, rake = PARIMUTUEL_RAKE): Record<string, number | null> {
  const keep = 1 - rakeBps(rake) / 10_000;
  const total = poolTotal(pools);
  const odds: Record<string, number | null> = {};
  for (const [outcome, pool] of Object.entries(pools)) odds[outcome] = pool > 0 ? (total * keep) / pool : null;
  return odds;
}

/** A position's current implied payout, (a/W)·T·(1 − r), shown live (odds at settlement may differ). */
export function parimutuelImpliedPayout(
  pools: Readonly<Record<string, number>>,
  outcome: string,
  amount: number,
  rake = PARIMUTUEL_RAKE,
): number {
  const pool = pools[outcome] ?? 0;
  if (amount <= 0 || pool < amount) throw new RangeError("amount must be positive and already inside the outcome's pool");
  return (amount / pool) * poolTotal(pools) * (1 - rakeBps(rake) / 10_000);
}

/** What a new stake of `amount` on `outcome` would pay if the market settled right after it. */
export function parimutuelQuote(pools: Readonly<Record<string, number>>, outcome: string, amount: number, rake = PARIMUTUEL_RAKE): number {
  assertPool(amount, "amount");
  if (amount === 0) return 0;
  return parimutuelImpliedPayout({ ...pools, [outcome]: (pools[outcome] ?? 0) + amount }, outcome, amount, rake);
}

function refund(stakes: readonly ParimutuelStake[], reason: ParimutuelReason, total: number): ParimutuelSettlement {
  return {
    status: "refunded",
    reason,
    total,
    winningPool: 0,
    payouts: stakes.map((s) => ({ id: s.id, outcome: s.outcome, amount: s.amount, payout: s.amount })),
    rake: 0,
    dust: 0,
  };
}

/** Settles a market. Σ payouts + rake + dust = T always holds. */
export function settleMarket(
  stakes: readonly ParimutuelStake[],
  resolution: ParimutuelResolution,
  rake = PARIMUTUEL_RAKE,
): ParimutuelSettlement {
  const bps = rakeBps(rake);
  const pools = parimutuelPools(stakes);
  const total = poolTotal(pools);
  if ("void" in resolution) return refund(stakes, "void", total);
  if (typeof resolution.winner !== "string" || resolution.winner.length === 0) throw new RangeError("winner must be named");
  if (Object.values(pools).filter((p) => p > 0).length <= 1) return refund(stakes, "single_sided", total);
  const winningPool = pools[resolution.winner] ?? 0;
  if (winningPool === 0) return refund(stakes, "no_winner", total);

  const T = BigInt(total);
  const keepNum = T * BigInt(10_000 - bps); // T·(1 − r) · 10⁴
  const den = BigInt(winningPool) * BigInt(10_000);
  const payouts = stakes.map((s) => ({
    id: s.id,
    outcome: s.outcome,
    amount: s.amount,
    payout: s.outcome === resolution.winner ? Number((BigInt(s.amount) * keepNum) / den) : 0,
  }));
  const rakeAmount = Number((T * BigInt(bps)) / BigInt(10_000));
  const paid = payouts.reduce((sum, p) => sum + p.payout, 0);
  return { status: "paid", reason: "resolved", total, winningPool, payouts, rake: rakeAmount, dust: total - paid - rakeAmount };
}

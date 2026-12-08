/**
 * Perpetual futures — spec §20.3.
 *
 *   N = M × L (integer leverage 1…25),  q = N / P_e
 *   PnL long = N·(P − P_e)/P_e,  PnL short = N·(P_e − P)/P_e,  equity = M + PnL
 *   liquidate when equity ≤ N·mmr  ⇔  P ≤ P_e·(1 − 1/L + mmr) (long)
 *                                       P ≥ P_e·(1 + 1/L − mmr) (short)
 *   taker fee 0.05% of N on open and on close
 *   funding f = clamp(premium/24 + interest, ±0.0075); payment N·f, longs pay shorts when f > 0
 *
 * Spark rounding always favours the house: credits are floored, charges rounded up.
 */
import { assertStake } from "./math";

export const PERP_MIN_LEVERAGE = 1;
export const PERP_MAX_LEVERAGE = 25;
/** Taker fee in basis points of notional (0.05%). */
export const PERP_TAKER_FEE_BPS = 5;
export const PERP_FUNDING_CAP = 0.0075;

/** Maintenance-margin tiers: the first tier whose maxLeverage ≥ L applies. Each rate < 1/L. */
export const PERP_MMR_TIERS: ReadonlyArray<{ readonly maxLeverage: number; readonly rate: number }> = Object.freeze([
  { maxLeverage: 10, rate: 0.005 },
  { maxLeverage: 15, rate: 0.01 },
  { maxLeverage: 20, rate: 0.015 },
  { maxLeverage: 22, rate: 0.02 },
  { maxLeverage: 25, rate: 0.025 },
]);

export type PerpSide = "long" | "short";

export interface PerpPosition {
  side: PerpSide;
  /** Margin M in whole Spark. */
  margin: number;
  leverage: number;
  entryPrice: number;
}

export interface PerpOpen extends PerpPosition {
  notional: number;
  quantity: number;
  mmr: number;
  liquidationPrice: number;
  /** perp_fee charged on open. */
  openFee: number;
}

export interface PerpClose {
  pnl: number;
  equity: number;
  /** Spark returned to the wallet: floor(max(0, equity)). */
  credit: number;
  /** perp_fee charged on close (separate ledger entry). */
  closeFee: number;
}

export type PerpTrigger = "take_profit" | "stop_loss";

function assertLeverage(leverage: number): void {
  if (!Number.isInteger(leverage) || leverage < PERP_MIN_LEVERAGE || leverage > PERP_MAX_LEVERAGE) {
    throw new RangeError(`leverage must be an integer in ${PERP_MIN_LEVERAGE}–${PERP_MAX_LEVERAGE} (got ${leverage})`);
  }
}

function assertPrice(price: number, name = "price"): void {
  if (!Number.isFinite(price) || price <= 0) throw new RangeError(`${name} must be a positive number (got ${price})`);
}

function assertPosition(position: PerpPosition): void {
  if (position.side !== "long" && position.side !== "short") throw new RangeError(`unknown side: ${position.side}`);
  assertStake(position.margin);
  if (position.margin === 0) throw new RangeError("margin must be positive");
  assertLeverage(position.leverage);
  assertPrice(position.entryPrice, "entry price");
}

/** Snap float noise (≤ 1e-12 relative) to the nearest integer before rounding. */
function snap(x: number): number {
  const r = Math.round(x);
  return Math.abs(x - r) <= 1e-12 * Math.max(1, Math.abs(x)) ? r : x;
}

/** Tiered maintenance margin rate: 0.5% up to 10× … 2.5% at 25×. */
export function maintenanceMarginRate(leverage: number): number {
  assertLeverage(leverage);
  return PERP_MMR_TIERS.find((tier) => leverage <= tier.maxLeverage)!.rate;
}

/** N = M × L. */
export function perpNotional(margin: number, leverage: number): number {
  assertStake(margin);
  assertLeverage(leverage);
  return margin * leverage;
}

/** q = N / P_e. */
export function perpQuantity(position: PerpPosition): number {
  assertPosition(position);
  return perpNotional(position.margin, position.leverage) / position.entryPrice;
}

/** N·(P − P_e)/P_e for longs, N·(P_e − P)/P_e for shorts. */
export function perpPnl(position: PerpPosition, price: number): number {
  assertPosition(position);
  assertPrice(price);
  const move = (price - position.entryPrice) / position.entryPrice;
  return perpNotional(position.margin, position.leverage) * (position.side === "long" ? move : -move);
}

/** equity = M + PnL. */
export function perpEquity(position: PerpPosition, price: number): number {
  return position.margin + perpPnl(position, price);
}

/** P_liq = P_e·(1 − 1/L + mmr) for longs, P_e·(1 + 1/L − mmr) for shorts. */
export function liquidationPrice(position: PerpPosition, mmr = maintenanceMarginRate(position.leverage)): number {
  assertPosition(position);
  if (!(mmr >= 0 && mmr < 1 / position.leverage)) throw new RangeError(`mmr must be in [0, 1/L) (got ${mmr})`);
  const { entryPrice: pe, leverage: l } = position;
  return position.side === "long" ? pe * (1 - 1 / l + mmr) : pe * (1 + 1 / l - mmr);
}

/** True once the mark has reached the liquidation price (⇔ equity ≤ N·mmr). */
export function isLiquidatable(position: PerpPosition, price: number, mmr = maintenanceMarginRate(position.leverage)): boolean {
  assertPrice(price);
  const liq = liquidationPrice(position, mmr);
  return position.side === "long" ? price <= liq : price >= liq;
}

/** Remaining adverse move before liquidation, as a fraction of the mark (0 once liquidatable). */
export function liquidationDistance(position: PerpPosition, price: number): number {
  assertPrice(price);
  const liq = liquidationPrice(position);
  return Math.max(0, (position.side === "long" ? price - liq : liq - price) / price);
}

/** Taker fee: 0.05% of notional, rounded up to whole Spark. */
export function perpFee(notional: number): number {
  assertStake(notional);
  return Math.floor((notional * PERP_TAKER_FEE_BPS + 9_999) / 10_000); // exact integer ceil-division
}

/** f = clamp(premium / 24 + interest, −0.0075, +0.0075). */
export function fundingRate(premiumIndex: number, interest: number): number {
  if (!Number.isFinite(premiumIndex) || !Number.isFinite(interest)) throw new RangeError("funding inputs must be finite");
  return Math.min(PERP_FUNDING_CAP, Math.max(-PERP_FUNDING_CAP, premiumIndex / 24 + interest));
}

/**
 * Funding transfer to the holder (negative = the holder pays). Longs pay shorts when f > 0.
 * Payers are charged ceil(N·|f|), receivers credited floor(N·|f|).
 */
export function fundingTransfer(position: PerpPosition, rate: number): number {
  assertPosition(position);
  if (!Number.isFinite(rate) || Math.abs(rate) > PERP_FUNDING_CAP) throw new RangeError(`funding rate out of range: ${rate}`);
  const amount = snap(perpNotional(position.margin, position.leverage) * Math.abs(rate));
  const pays = (position.side === "long") === (rate > 0);
  if (amount === 0) return 0;
  return pays ? -Math.ceil(amount) : Math.floor(amount);
}

/** Opens a position at the oracle mark: notional, quantity, tiered mmr, liquidation price, fee. */
export function openPerp(position: PerpPosition): PerpOpen {
  assertPosition(position);
  const notional = perpNotional(position.margin, position.leverage);
  const mmr = maintenanceMarginRate(position.leverage);
  return {
    ...position,
    notional,
    quantity: notional / position.entryPrice,
    mmr,
    liquidationPrice: liquidationPrice(position, mmr),
    openFee: perpFee(notional),
  };
}

/** Closes at `exitPrice`: realised PnL, equity, floored credit and the close fee. */
export function closePerp(position: PerpPosition, exitPrice: number): PerpClose {
  const pnl = perpPnl(position, exitPrice);
  const equity = position.margin + pnl;
  return {
    pnl,
    equity,
    credit: Math.max(0, Math.floor(snap(equity))),
    closeFee: perpFee(perpNotional(position.margin, position.leverage)),
  };
}

/** Take-profit / stop-loss check at a mark; a stop-loss wins if both are crossed. */
export function perpTrigger(
  position: PerpPosition,
  price: number,
  orders: { takeProfit?: number | null; stopLoss?: number | null },
): PerpTrigger | null {
  assertPrice(price);
  const long = position.side === "long";
  const { takeProfit, stopLoss } = orders;
  if (stopLoss != null && (long ? price <= stopLoss : price >= stopLoss)) return "stop_loss";
  if (takeProfit != null && (long ? price >= takeProfit : price <= takeProfit)) return "take_profit";
  return null;
}

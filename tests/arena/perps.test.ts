import { describe, expect, it } from "vitest";
import {
  PERP_MMR_TIERS,
  closePerp,
  fundingRate,
  fundingTransfer,
  isLiquidatable,
  liquidationDistance,
  liquidationPrice,
  maintenanceMarginRate,
  openPerp,
  perpEquity,
  perpFee,
  perpNotional,
  perpPnl,
  perpQuantity,
  perpTrigger,
  type PerpPosition,
} from "@/lib/arena/perps";

const long10: PerpPosition = { side: "long", margin: 100, leverage: 10, entryPrice: 100 };
const short10: PerpPosition = { ...long10, side: "short" };

describe("notional, quantity, PnL, equity", () => {
  it("N = M × L and q = N / P_e", () => {
    expect(perpNotional(100, 10)).toBe(1_000);
    expect(perpQuantity(long10)).toBe(10);
    expect(perpQuantity({ ...long10, entryPrice: 250 })).toBe(4);
  });

  it("PnL is N·ΔP/P_e with the side's sign; equity = M + PnL", () => {
    expect(perpPnl(long10, 110)).toBeCloseTo(100, 10);
    expect(perpPnl(long10, 95)).toBeCloseTo(-50, 10);
    expect(perpPnl(short10, 95)).toBeCloseTo(50, 10);
    expect(perpPnl(short10, 110)).toBeCloseTo(-100, 10);
    expect(perpEquity(long10, 110)).toBeCloseTo(200, 10);
    expect(perpEquity(short10, 110)).toBeCloseTo(0, 10);
    // PnL equals quantity × price move for longs.
    expect(perpPnl({ ...long10, entryPrice: 37.5 }, 41.25)).toBeCloseTo(perpQuantity({ ...long10, entryPrice: 37.5 }) * 3.75, 9);
  });

  it("validates inputs", () => {
    for (const leverage of [0, 26, 2.5]) expect(() => perpNotional(100, leverage)).toThrow(RangeError);
    expect(() => perpPnl({ ...long10, margin: 10.5 }, 100)).toThrow(RangeError);
    expect(() => perpPnl({ ...long10, margin: 0 }, 100)).toThrow(RangeError);
    expect(() => perpPnl({ ...long10, entryPrice: 0 }, 100)).toThrow(RangeError);
    expect(() => perpPnl(long10, -1)).toThrow(RangeError);
    expect(() => perpPnl({ ...long10, side: "flat" as PerpPosition["side"] }, 100)).toThrow(RangeError);
  });
});

describe("maintenance margin and liquidation", () => {
  it("passes the spec check: P_e = 100, L = 10, mmr = 0.005 → long liquidates at 90.50", () => {
    expect(liquidationPrice(long10, 0.005)).toBeCloseTo(90.5, 10);
    expect(maintenanceMarginRate(10)).toBe(0.005); // the tier table agrees with the spec example
    expect(liquidationPrice(long10)).toBeCloseTo(90.5, 10);
    expect(liquidationPrice(short10)).toBeCloseTo(109.5, 10);
  });

  it("tiers run from 0.5% at low leverage to 2.5% at 25×, never reaching 1/L", () => {
    expect(maintenanceMarginRate(1)).toBe(0.005);
    expect(maintenanceMarginRate(25)).toBe(0.025);
    let previous = 0;
    for (let l = 1; l <= 25; l++) {
      const mmr = maintenanceMarginRate(l);
      expect(mmr).toBeGreaterThanOrEqual(previous);
      expect(mmr).toBeLessThan(1 / l);
      previous = mmr;
    }
    expect(PERP_MMR_TIERS.at(-1)).toEqual({ maxLeverage: 25, rate: 0.025 });
  });

  it("liquidation price ⇔ equity = N·mmr, for every leverage and side", () => {
    for (let l = 1; l <= 25; l++) {
      for (const side of ["long", "short"] as const) {
        const position: PerpPosition = { side, margin: 1_000, leverage: l, entryPrice: 73.21 };
        const mmr = maintenanceMarginRate(l);
        const liq = liquidationPrice(position);
        expect(perpEquity(position, liq)).toBeCloseTo(perpNotional(1_000, l) * mmr, 6);
        const worse = side === "long" ? liq * (1 - 1e-9) : liq * (1 + 1e-9);
        const better = side === "long" ? liq * (1 + 1e-9) : liq * (1 - 1e-9);
        expect(isLiquidatable(position, liq)).toBe(true);
        expect(isLiquidatable(position, worse)).toBe(true);
        expect(isLiquidatable(position, better)).toBe(false);
        expect(perpEquity(position, worse)).toBeLessThan(perpNotional(1_000, l) * mmr);
        expect(perpEquity(position, better)).toBeGreaterThan(perpNotional(1_000, l) * mmr);
      }
    }
  });

  it("a 9.5% adverse move wipes a 10× long; distance-to-liquidation shrinks to 0", () => {
    expect(isLiquidatable(long10, 90.6)).toBe(false);
    expect(isLiquidatable(long10, 90.5)).toBe(true);
    expect(liquidationDistance(long10, 100)).toBeCloseTo(0.095, 12);
    expect(liquidationDistance(long10, 95)).toBeCloseTo(4.5 / 95, 12);
    expect(liquidationDistance(long10, 80)).toBe(0);
    expect(() => liquidationPrice(long10, 0.1)).toThrow(RangeError); // mmr ≥ 1/L
  });
});

describe("fees and funding", () => {
  it("taker fee is 0.05% of notional, rounded up", () => {
    expect(perpFee(1_000)).toBe(1); // 0.5 → 1
    expect(perpFee(2_000)).toBe(1);
    expect(perpFee(2_001)).toBe(2);
    expect(perpFee(1_000_000)).toBe(500);
    expect(perpFee(0)).toBe(0);
    expect(() => perpFee(1.5)).toThrow(RangeError);
  });

  it("funding rate is premium/24 + interest, clamped to ±0.0075", () => {
    expect(fundingRate(0.012, 0.0001)).toBeCloseTo(0.0006, 15);
    expect(fundingRate(0.24, 0)).toBe(0.0075);
    expect(fundingRate(-1, 0)).toBe(-0.0075);
    expect(fundingRate(0, 0.01)).toBe(0.0075);
  });

  it("longs pay shorts when f > 0 and vice versa; payers round up, receivers down", () => {
    const big: PerpPosition = { side: "long", margin: 1_000, leverage: 10, entryPrice: 50 };
    expect(fundingTransfer(big, 0.0006)).toBe(-6);
    expect(fundingTransfer({ ...big, side: "short" }, 0.0006)).toBe(6);
    expect(fundingTransfer(big, -0.0006)).toBe(6);
    expect(fundingTransfer({ ...big, side: "short" }, -0.0006)).toBe(-6);
    const odd: PerpPosition = { side: "long", margin: 1_001, leverage: 1, entryPrice: 50 };
    expect(fundingTransfer(odd, 0.001)).toBe(-2); // 1.001 charged as 2
    expect(fundingTransfer({ ...odd, side: "short" }, 0.001)).toBe(1); // credited as 1
    expect(fundingTransfer(big, 0)).toBe(0);
    expect(() => fundingTransfer(big, 0.01)).toThrow(RangeError);
  });
});

describe("open, close, triggers", () => {
  it("openPerp reports everything the position card needs", () => {
    expect(openPerp({ side: "short", margin: 500, leverage: 20, entryPrice: 200 })).toMatchObject({
      notional: 10_000,
      quantity: 50,
      mmr: 0.015,
      openFee: 5,
    });
    expect(openPerp({ side: "short", margin: 500, leverage: 20, entryPrice: 200 }).liquidationPrice).toBeCloseTo(207, 10);
  });

  it("closePerp floors the credit and never goes below zero", () => {
    expect(closePerp(long10, 110)).toEqual({ pnl: expect.closeTo(100, 9), equity: expect.closeTo(200, 9), credit: 200, closeFee: 1 });
    expect(closePerp(long10, 100.37).credit).toBe(103); // equity 103.7
    expect(closePerp(long10, 80).credit).toBe(0);
  });

  it("take-profit and stop-loss triggers (stop-loss wins ties)", () => {
    const orders = { takeProfit: 120, stopLoss: 95 };
    expect(perpTrigger(long10, 121, orders)).toBe("take_profit");
    expect(perpTrigger(long10, 94, orders)).toBe("stop_loss");
    expect(perpTrigger(long10, 100, orders)).toBeNull();
    expect(perpTrigger(short10, 80, { takeProfit: 85, stopLoss: 105 })).toBe("take_profit");
    expect(perpTrigger(short10, 106, { takeProfit: 85, stopLoss: 105 })).toBe("stop_loss");
    expect(perpTrigger(long10, 100, { takeProfit: 90, stopLoss: 110 })).toBe("stop_loss");
    expect(perpTrigger(long10, 100, {})).toBeNull();
  });
});

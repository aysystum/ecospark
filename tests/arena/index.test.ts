import { describe, expect, it } from "vitest";
import * as arena from "@/lib/arena";

describe("@/lib/arena barrel", () => {
  it("exposes every module", () => {
    for (const name of [
      "fairBytes", "fisherYates", "payoutFor", "playDice", "playLimbo", "playCrash", "startMines", "startTower",
      "startHilo", "playPlinko", "playKeno", "playWheel", "deal", "applyAction", "legalActions", "settle",
      "handValue", "openPerp", "liquidationPrice", "settleMarket", "oracleStep", "aggregateCandles",
    ]) {
      expect(typeof (arena as Record<string, unknown>)[name]).toBe("function");
    }
  });

  it("supports the full commit → bet → reveal → verify flow from the README", () => {
    let counter = 7;
    const randomBytes = (n: number) => Uint8Array.from({ length: n }, () => (counter = (counter * 73 + 41) % 256));
    const pair = arena.createSeedPair(randomBytes);
    const committed = pair.serverSeedHash; // shown before any bet

    // Server side: three bets on consecutive nonces.
    const bets = [0, 1, 2].map((nonce) =>
      arena.playDice({ target: 49.5, direction: "over" }, arena.fairFloatSource({ ...pair, nonce }), 1_000),
    );
    const mines = arena.minesLayout(3, arena.fairFloatSource({ ...pair, nonce: 3 }));

    // After rotation the seed is revealed; anyone can recompute every outcome.
    expect(arena.verifyServerSeed(pair.serverSeed, committed)).toBe(true);
    const floats = (nonce: number) => arena.fairFloatSource({ serverSeed: pair.serverSeed, clientSeed: pair.clientSeed, nonce });
    [0, 1, 2].forEach((nonce) => {
      expect(arena.playDice({ target: 49.5, direction: "over" }, floats(nonce), 1_000)).toEqual(bets[nonce]);
    });
    expect(arena.minesLayout(3, floats(3))).toEqual(mines);
    expect(arena.verifyServerSeed(arena.generateServerSeed(randomBytes), committed)).toBe(false);
  });
});

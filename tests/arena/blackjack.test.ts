import { describe, expect, it } from "vitest";
import { fairFloatSource, type FloatSource } from "@/lib/arena/fair";
import {
  applyAction,
  blackjackShoe,
  cardValue,
  deal,
  dealFromShoe,
  handValue,
  isBlackjack,
  legalActions,
  settle,
  type BlackjackAction,
  type BlackjackState,
} from "@/lib/arena/games/blackjack";

const SEED = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
/** Card id for a rank (1 = A … 13 = K) and suit. */
const c = (rank: number, suit = 0) => (rank - 1) * 4 + suit;
const [A, K, Q, T] = [c(1), c(13), c(12), c(10)];
/** A valid six-deck shoe starting with the given cards (order: p1, d-up, p2, d-hole, then draws). */
function shoeOf(...first: number[]): number[] {
  const rest = Array.from({ length: 312 }, (_, i) => i % 52).sort((a, b) => a - b);
  for (const card of first) rest.splice(rest.indexOf(card), 1);
  return [...first, ...rest];
}
const play = (state: BlackjackState, ...actions: BlackjackAction[]) => actions.reduce(applyAction, state);

describe("hand values", () => {
  it("counts aces as 11 when that does not bust", () => {
    expect(handValue([A, K])).toEqual({ total: 21, soft: true });
    expect(handValue([A, c(1, 1)])).toEqual({ total: 12, soft: true });
    expect(handValue([A, c(1, 1), c(9)])).toEqual({ total: 21, soft: true });
    expect(handValue([A, c(6)])).toEqual({ total: 17, soft: true });
    expect(handValue([A, c(6), T])).toEqual({ total: 17, soft: false });
    expect(handValue([T, Q, c(2)])).toEqual({ total: 22, soft: false });
    expect([cardValue(A), cardValue(c(7)), cardValue(K)]).toEqual([1, 7, 10]);
    expect(isBlackjack([A, Q])).toBe(true);
    expect(isBlackjack([A, c(5), c(5)])).toBe(false);
  });
});

describe("shoe and deal", () => {
  it("shuffles six full decks with Fisher–Yates", () => {
    const shoe = blackjackShoe(fairFloatSource({ serverSeed: SEED, clientSeed: "bj", nonce: 0 }));
    expect(shoe).toHaveLength(312);
    const counts = new Array<number>(52).fill(0);
    shoe.forEach((card) => counts[card]++);
    expect(counts.every((n) => n === 6)).toBe(true);
    expect(blackjackShoe(fairFloatSource({ serverSeed: SEED, clientSeed: "bj", nonce: 0 }))).toEqual(shoe);
    const state = deal(10, fairFloatSource({ serverSeed: SEED, clientSeed: "bj", nonce: 0 }));
    expect(state.shoe).toEqual(shoe);
  });

  it("deals player, dealer up, player, dealer hole", () => {
    const state = dealFromShoe(shoeOf(c(5), c(9), c(6), c(7)), 10);
    expect(state.hands[0].cards).toEqual([c(5), c(6)]);
    expect(state.dealer).toEqual([c(9), c(7)]);
    expect(legalActions(state)).toEqual(["hit", "stand", "double"]);
  });

  it("rejects bad shoes and stakes", () => {
    expect(() => dealFromShoe(shoeOf().slice(1), 10)).toThrow(RangeError);
    expect(() => dealFromShoe(shoeOf().map((x, i) => (i === 0 ? 51 : x)), 10)).toThrow(RangeError);
    expect(() => dealFromShoe(shoeOf(), -5)).toThrow(RangeError);
  });
});

describe("naturals and dealer peek", () => {
  it("player blackjack pays 3:2 (floored) without the dealer drawing", () => {
    const state = dealFromShoe(shoeOf(A, c(9), K, c(7)), 15);
    expect(state).toMatchObject({ phase: "settled", payout: 37, dealer: [c(9), c(7)] });
    expect(state.hands[0].outcome).toBe("blackjack");
  });

  it("dealer blackjack ends the round at the deal; both blackjack push", () => {
    const lost = dealFromShoe(shoeOf(T, A, c(9), K), 10);
    expect(lost).toMatchObject({ phase: "settled", payout: 0, totalStake: 10 });
    expect(legalActions(lost)).toEqual([]);
    const pushed = dealFromShoe(shoeOf(A, c(1, 1), K, Q), 10);
    expect(pushed.hands[0].outcome).toBe("push");
    expect(pushed.payout).toBe(10);
  });
});

describe("dealer play and settlement", () => {
  it("stands on soft 17", () => {
    const state = play(dealFromShoe(shoeOf(T, A, c(8), c(6), c(5)), 10), "stand");
    expect(state.dealer).toEqual([A, c(6)]);
    expect(state).toMatchObject({ phase: "settled", payout: 20 });
  });

  it("hits 16 and can bust", () => {
    const beaten = play(dealFromShoe(shoeOf(T, T, c(7), c(6), c(5)), 10), "stand");
    expect(beaten.dealer).toEqual([T, c(6), c(5)]);
    expect(beaten.payout).toBe(0);
    const bust = play(dealFromShoe(shoeOf(T, T, c(8), c(6), Q), 10), "stand");
    expect(bust.hands[0].outcome).toBe("win");
    expect(bust.payout).toBe(20);
  });

  it("pushes on equal totals and loses on a player bust without dealer draws", () => {
    expect(play(dealFromShoe(shoeOf(T, T, c(8), c(8)), 10), "stand").payout).toBe(10);
    const bust = play(dealFromShoe(shoeOf(T, T, c(6), c(5), c(9), c(9)), 10), "hit");
    expect(bust).toMatchObject({ phase: "settled", payout: 0, dealer: [T, c(5)] });
  });

  it("auto-stands on 21", () => {
    const state = play(dealFromShoe(shoeOf(c(5), T, c(6), c(7), K), 10), "hit");
    expect(state).toMatchObject({ phase: "settled", payout: 20 });
  });

  it("settle refuses an unfinished round and is idempotent once settled", () => {
    const open = dealFromShoe(shoeOf(c(5), c(9), c(6), c(7)), 10);
    expect(() => settle(open)).toThrow();
    const done = play(open, "stand");
    expect(settle(done)).toBe(done);
    expect(() => applyAction(done, "hit")).toThrow();
  });
});

describe("doubling and splitting", () => {
  it("double takes exactly one card on twice the stake", () => {
    const state = play(dealFromShoe(shoeOf(c(5), T, c(6), c(7), T, T), 10), "double");
    expect(state.hands[0]).toMatchObject({ cards: [c(5), c(6), T], stake: 20, doubled: true, outcome: "win", payout: 40 });
    expect(state.totalStake).toBe(20);
    expect(() => play(dealFromShoe(shoeOf(c(2), T, c(3), c(7), c(2)), 10), "hit", "double")).toThrow();
  });

  it("split, then double after split", () => {
    let state = play(dealFromShoe(shoeOf(c(8), T, c(8, 1), c(7), c(3), T, c(9)), 10), "split");
    expect(state.hands.map((h) => h.cards)).toEqual([[c(8), c(3)], [c(8, 1)]]);
    state = play(state, "double", "stand");
    expect(state.hands.map((h) => [h.cards.length, h.outcome, h.payout])).toEqual([
      [3, "win", 40], // 8,3,T = 21 vs 17 on a doubled stake
      [2, "push", 10], // 8,9 = 17 vs 17
    ]);
    expect(state).toMatchObject({ totalStake: 30, payout: 50 });
  });

  it("splits to at most three hands; equal values (K, Q) split", () => {
    const eights = [c(8), c(8, 1), c(8, 2), c(8, 3)];
    let state = play(dealFromShoe(shoeOf(eights[0], T, eights[1], c(7), eights[2], eights[3]), 10), "split");
    expect(legalActions(state)).toContain("split");
    state = play(state, "split");
    expect(state.hands).toHaveLength(3);
    expect(state.hands[0].cards).toEqual([eights[0], eights[3]]);
    expect(legalActions(state)).toEqual(["hit", "stand", "double"]);
    expect(legalActions(dealFromShoe(shoeOf(K, c(9), Q, c(7)), 10))).toContain("split");
    expect(legalActions(dealFromShoe(shoeOf(K, c(9), c(9, 1), c(7)), 10))).not.toContain("split");
  });

  it("split aces take one card each, and A + ten after a split is 21, not blackjack", () => {
    const state = play(dealFromShoe(shoeOf(A, T, c(1, 1), c(7), K, c(9)), 10), "split");
    expect(state.phase).toBe("settled");
    expect(state.hands.map((h) => [h.cards, h.outcome, h.payout])).toEqual([
      [[A, K], "win", 20],
      [[c(1, 1), c(9)], "win", 20],
    ]);
    expect(state.totalStake).toBe(20);
  });
});

/** Basic strategy for six decks, S17, DAS, no surrender (dealer up: 2…10, 11 = ace). */
function basic(state: BlackjackState): BlackjackAction {
  const legal = legalActions(state);
  const hand = state.hands[state.active].cards;
  const up = cardValue(state.dealer[0]) === 1 ? 11 : cardValue(state.dealer[0]);
  const { total, soft } = handValue(hand);
  const can = (a: BlackjackAction) => legal.includes(a);
  const dbl = (cond: boolean, otherwise: BlackjackAction): BlackjackAction => (cond && can("double") ? "double" : otherwise);
  if (can("split")) {
    const v = cardValue(hand[0]);
    const split =
      v === 1 || v === 8 || (v === 9 && up !== 7 && up < 10) || ((v === 7 || v === 2 || v === 3) && up <= 7) ||
      (v === 6 && up <= 6) || (v === 4 && (up === 5 || up === 6));
    if (split) return "split";
  }
  if (soft) {
    if (total >= 19) return "stand";
    if (total === 18) return up >= 3 && up <= 6 ? dbl(true, "stand") : up <= 8 ? "stand" : "hit";
    return dbl(up >= (total >= 17 ? 3 : total >= 15 ? 4 : 5) && up <= 6, "hit");
  }
  if (total >= 17) return "stand";
  if (total >= 13) return up <= 6 ? "stand" : "hit";
  if (total === 12) return up >= 4 && up <= 6 ? "stand" : "hit";
  if (total === 11) return dbl(up <= 10, "hit");
  if (total === 10) return dbl(up <= 9, "hit");
  if (total === 9) return dbl(up >= 3 && up <= 6, "hit");
  return "hit";
}

function mulberry32(seed: number): FloatSource {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("blackjack Monte-Carlo sanity (50k basic-strategy rounds)", () => {
  it("naturals occur at the six-deck rate and the edge is small", () => {
    const rounds = 50_000;
    const source = mulberry32(20261202);
    let naturals = 0;
    let net = 0;
    for (let i = 0; i < rounds; i++) {
      let state = deal(100, source);
      if (state.hands[0].outcome === "blackjack" || (state.phase === "settled" && isBlackjack(state.hands[0].cards))) naturals++;
      while (state.phase === "player") state = applyAction(state, basic(state));
      net += (state.payout - state.totalStake) / 100;
    }
    const pNatural = 2 * (24 / 312) * (96 / 311);
    expect(Math.abs(naturals / rounds - pNatural)).toBeLessThan(4 * Math.sqrt((pNatural * (1 - pNatural)) / rounds));
    const edge = -net / rounds; // ≈ +0.5% expected; SE ≈ 0.5% at this sample size
    expect(edge).toBeGreaterThan(-0.015);
    expect(edge).toBeLessThan(0.025);
  });
});

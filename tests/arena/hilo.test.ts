import { describe, expect, it } from "vitest";
import { fairFloats, fairFloatSource, fisherYates, floatSourceFrom } from "@/lib/arena/fair";
import { ratioToNumber } from "@/lib/arena/math";
import { cardLabel, cardRank } from "@/lib/arena/games/cards";
import {
  cashOutHilo,
  createHiloRound,
  guessHilo,
  hiloCurrentCard,
  hiloDeck,
  hiloOdds,
  hiloWinChance,
  startHilo,
  type HiloGuess,
  type HiloState,
  type HiloTieRule,
} from "@/lib/arena/games/hilo";

const SEED = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
/** A deck that starts with the given cards, the rest ascending. */
const deckOf = (...first: number[]) => [...first, ...Array.from({ length: 52 }, (_, i) => i).filter((c) => !first.includes(c))];
const SEVEN = 24; // 7♠
const factorOf = (s: HiloState) => (s.status === "busted" ? 0 : ratioToNumber(s.factor));

describe("hi-lo cards and deck", () => {
  it("maps card indices to ranks (Ace low) and suits", () => {
    expect([cardLabel(0), cardLabel(SEVEN), cardLabel(36), cardLabel(51)]).toEqual(["A♠", "7♠", "10♠", "K♣"]);
    expect(cardRank(4)).toBe(2);
    expect(() => cardRank(52)).toThrow(RangeError);
  });

  it("shuffles all 52 cards with Fisher–Yates", () => {
    const floats = fairFloats({ serverSeed: SEED, clientSeed: "hilo", nonce: 0 }, 51);
    expect(hiloDeck(floatSourceFrom(floats))).toEqual(fisherYates(52, floatSourceFrom(floats)));
    const state = startHilo(10, fairFloatSource({ serverSeed: SEED, clientSeed: "hilo", nonce: 0 }));
    expect(hiloCurrentCard(state)).toBe(fisherYates(52, floatSourceFrom(floats))[0]);
  });
});

describe("hi-lo odds", () => {
  it("counts only cards not yet dealt; ties push by default", () => {
    const fresh = createHiloRound(deckOf(SEVEN), 100);
    const odds = hiloOdds(fresh);
    expect(odds.higher).toEqual({ legal: true, winChance: 0.5, multiplier: 1.94 }); // 24 / (24 + 24)
    expect(odds.lower.winChance).toBe(0.5);
    const strict = hiloOdds(createHiloRound(deckOf(SEVEN), 100, "lose"));
    expect(strict.higher.winChance).toBeCloseTo(24 / 51, 15);
    expect(strict.higher.multiplier).toBeCloseTo((0.97 * 51) / 24, 12);
  });

  it("the literal p = beating/51 with pushing ties would favour the player", () => {
    // From a 7: P(win) · 51/24 + P(tie) · 1 = 1 + 3/51 > 1, i.e. RTP ≈ 0.97 · 51/48 ≈ 103%.
    expect((24 / 51) * (51 / 24) + 3 / 51).toBeGreaterThan(1.05);
    const unseen = deckOf(SEVEN).slice(1);
    expect(hiloWinChance(SEVEN, unseen, "higher", "push")).toBe(0.5);
  });

  it("forbids guesses that cannot win", () => {
    expect(hiloOdds(createHiloRound(deckOf(0), 10)).lower.legal).toBe(false); // nothing below an Ace
    expect(() => guessHilo(createHiloRound(deckOf(0), 10), "lower")).toThrow();
    expect(() => guessHilo(createHiloRound(deckOf(51), 10), "higher")).toThrow();
    expect(hiloOdds(createHiloRound(deckOf(0), 10)).higher.winChance).toBe(1); // L = 0 ⇒ p = 1
  });
});

describe("hi-lo is fair at every step (exact martingale through the state machine)", () => {
  // For any reachable state and legal guess, averaging the next state's factor over every
  // card that could come next must give back the current factor. With the 0.97 applied once,
  // optional stopping then gives RTP = 97% for every strategy and cash-out point.
  const strategies: Array<(s: HiloState) => HiloGuess> = [
    (s) => (hiloOdds(s).higher.winChance >= hiloOdds(s).lower.winChance ? "higher" : "lower"),
    (s) => (hiloOdds(s).higher.legal && hiloOdds(s).higher.winChance < 0.5 ? "higher" : hiloOdds(s).lower.legal ? "lower" : "higher"),
  ];

  it.each(["push", "lose"] as HiloTieRule[])("ties %s", (tieRule) => {
    let checked = 0;
    for (let nonce = 0; nonce < 40; nonce++) {
      let state = startHilo(1, fairFloatSource({ serverSeed: SEED, clientSeed: "mart", nonce }), tieRule);
      const pick = strategies[nonce % 2];
      for (let step = 0; step < 6 && state.status === "active"; step++) {
        for (const guess of ["higher", "lower"] as HiloGuess[]) {
          if (!hiloOdds(state)[guess].legal) continue;
          let sum = 0;
          const unseen = state.deck.length - state.position - 1;
          for (let j = state.position + 1; j < state.deck.length; j++) {
            const deck = [...state.deck];
            [deck[state.position + 1], deck[j]] = [deck[j], deck[state.position + 1]];
            sum += factorOf(guessHilo({ ...state, deck }, guess));
          }
          expect(sum / unseen).toBeCloseTo(factorOf(state), 10);
          checked++;
        }
        state = guessHilo(state, pick(state));
      }
    }
    expect(checked).toBeGreaterThan(100);
  });
});

describe("hi-lo round", () => {
  it("wins, pushes, busts and cashes out", () => {
    const won = guessHilo(createHiloRound(deckOf(SEVEN, 28), 100), "higher"); // 7♠ → 8♠
    expect(won).toMatchObject({ status: "active", wins: 1, position: 1 });
    expect(cashOutHilo(won)).toMatchObject({ status: "cashed_out", multiplier: 1.94, payout: 194 });

    const pushed = guessHilo(createHiloRound(deckOf(SEVEN, 25), 100), "higher"); // 7♠ → 7♥
    expect(pushed).toMatchObject({ status: "active", wins: 0 });
    expect(pushed.history[0].outcome).toBe("push");
    expect(() => cashOutHilo(pushed)).toThrow();

    const lostOnTie = guessHilo(createHiloRound(deckOf(SEVEN, 25), 100, "lose"), "higher");
    expect(lostOnTie).toMatchObject({ status: "busted", payout: 0 });
    const busted = guessHilo(createHiloRound(deckOf(SEVEN, 0), 100), "higher"); // 7♠ → A♠
    expect(busted).toMatchObject({ status: "busted", payout: 0, multiplier: 0 });
    expect(() => guessHilo(busted, "lower")).toThrow();
  });

  it("compounds 1/p and applies 0.97 once", () => {
    // 7♠ → 8♠ (p = 24/48) → 9♠ from 8: higher W = 20, L = 27 (7♥7♦7♣ + 24 below 7) → p = 20/47.
    let state = createHiloRound(deckOf(SEVEN, 28, 32), 1_000);
    state = guessHilo(state, "higher");
    expect(hiloOdds(state).higher.winChance).toBeCloseTo(20 / 47, 15);
    state = guessHilo(state, "higher");
    const expected = 0.97 * 2 * (47 / 20);
    expect(cashOutHilo(state).multiplier).toBeCloseTo(expected, 12);
    expect(cashOutHilo(state).payout).toBe(Math.floor((1_000 * 97 * 2 * 47) / (100 * 20))); // 4559
  });

  it("settles automatically at the end of the deck", () => {
    // Sorted deck, always "higher": every step is a push or a certain win (p = 1), so M stays 0.97.
    let state = createHiloRound(deckOf(), 100);
    while (state.status === "active") state = guessHilo(state, "higher");
    expect(state).toMatchObject({ status: "cashed_out", wins: 12, multiplier: 0.97, payout: 97 });
  });

  it("validates decks and tie rules", () => {
    expect(() => createHiloRound(deckOf().slice(1), 10)).toThrow(RangeError);
    expect(() => createHiloRound(deckOf().map((c) => (c === 1 ? 0 : c)), 10)).toThrow(RangeError); // duplicate 0
    expect(() => createHiloRound(deckOf(), 10, "draw" as HiloTieRule)).toThrow(RangeError);
  });
});

describe("hi-lo Monte-Carlo (seeded, 20k rounds)", () => {
  it("best-odds guessing, cash out after 3 wins → ≈ 97%", () => {
    const rounds = 20_000;
    const results: number[] = [];
    for (let nonce = 0; nonce < rounds; nonce++) {
      let state = startHilo(1_000_000, fairFloatSource({ serverSeed: SEED, clientSeed: "mc-hilo", nonce }));
      while (state.status === "active" && state.wins < 3) {
        const odds = hiloOdds(state);
        state = guessHilo(state, odds.higher.winChance >= odds.lower.winChance ? "higher" : "lower");
      }
      if (state.status === "active") state = cashOutHilo(state);
      results.push(state.payout / 1_000_000);
    }
    const mean = results.reduce((a, b) => a + b, 0) / rounds;
    const variance = results.reduce((a, b) => a + (b - mean) ** 2, 0) / (rounds - 1);
    expect(Math.abs(mean - 0.97)).toBeLessThan(4 * Math.sqrt(variance / rounds));
  });
});

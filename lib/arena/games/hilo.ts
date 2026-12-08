/**
 * Hi-Lo — spec §20.2.
 *
 *   Cards 0…51 as in ./cards (rank = ⌊i/4⌋ + 1, Ace low … King high).
 *   One Fisher–Yates shuffle of the 52 cards (51 floats), dealt in order; deck[0] starts.
 *   Guess "higher" / "lower" than the current rank. Among the cards NOT yet dealt let
 *   W = strictly beating, T = same rank, L = strictly losing:
 *     ties push (default):  p_i = W / (W + L)       a tie keeps the multiplier, play continues
 *     ties lose:            p_i = W / (W + T + L)
 *   M_k = 0.97 · Π_{i=1..k} 1/p_i                    ← edge applied once
 *
 * Each step is fair (E[next factor] = current factor), so cashing out after any number
 * of wins, with any guessing strategy, returns exactly 97%. A guess needs W > 0. The
 * round settles automatically when no further guess can win (end of the deck).
 */
import { type FloatSource, fisherYates } from "../fair";
import { RTP_DEN, RTP_NUM, type Ratio, assertStake, payoutForRatio, ratioToNumber } from "../math";
import { DECK_SIZE, cardLabel, cardRank } from "./cards";

export const HILO_DECK_SIZE = DECK_SIZE;

export type HiloGuess = "higher" | "lower";
export type HiloTieRule = "push" | "lose";
export type HiloOutcome = "win" | "push" | "lose";
export type HiloStatus = "active" | "busted" | "cashed_out";

export interface HiloStep {
  guess: HiloGuess;
  /** The card revealed by this guess. */
  card: number;
  outcome: HiloOutcome;
  winChance: number;
}

export interface HiloState {
  stake: number;
  tieRule: HiloTieRule;
  /** The shuffled deck. Secret except for cards already dealt. */
  deck: readonly number[];
  /** Index in `deck` of the face-up card. */
  position: number;
  wins: number;
  /** Π 1/p_i as an exact reduced ratio, before the 0.97 edge. */
  factor: Ratio;
  history: readonly HiloStep[];
  status: HiloStatus;
  /** Realised multiplier: M_k once cashed out, otherwise 0. */
  multiplier: number;
  payout: number;
}

export interface HiloGuessOdds {
  legal: boolean;
  winChance: number;
  /** Cumulative multiplier M_{k+1} if this guess wins. */
  multiplier: number;
}

const ZERO = BigInt(0);
const ONE = BigInt(1);

function tally(current: number, unseen: readonly number[], guess: HiloGuess) {
  const rank = cardRank(current);
  let win = 0;
  let tie = 0;
  let lose = 0;
  for (const card of unseen) {
    const r = cardRank(card);
    if (r === rank) tie++;
    else if (guess === "higher" ? r > rank : r < rank) win++;
    else lose++;
  }
  return { win, tie, lose };
}

function assertGuess(guess: HiloGuess): void {
  if (guess !== "higher" && guess !== "lower") throw new RangeError(`unknown guess: ${guess}`);
}

/** p for a guess given the cards not yet dealt; 0 when the guess cannot win. */
export function hiloWinChance(current: number, unseen: readonly number[], guess: HiloGuess, tieRule: HiloTieRule = "push"): number {
  assertGuess(guess);
  const { win, tie, lose } = tally(current, unseen, guess);
  if (win === 0) return 0;
  return win / (tieRule === "push" ? win + lose : win + tie + lose);
}

function gcd(a: bigint, b: bigint): bigint {
  while (b !== ZERO) [a, b] = [b, a % b];
  return a;
}

function times(ratio: Ratio, num: number, den: number): Ratio {
  const n = ratio.num * BigInt(num);
  const d = ratio.den * BigInt(den);
  const g = gcd(n, d);
  return { num: n / g, den: d / g };
}

/** The deck for a round: a Fisher–Yates shuffle of cards 0…51. */
export function hiloDeck(source: FloatSource): number[] {
  return fisherYates(HILO_DECK_SIZE, source);
}

/** A round from a given deck (replays, tests). The deck must be a permutation of 0…51. */
export function createHiloRound(deck: readonly number[], stake: number, tieRule: HiloTieRule = "push"): HiloState {
  assertStake(stake);
  if (tieRule !== "push" && tieRule !== "lose") throw new RangeError(`unknown tie rule: ${tieRule}`);
  const sorted = [...deck].sort((a, b) => a - b);
  if (deck.length !== HILO_DECK_SIZE || sorted.some((c, i) => c !== i)) throw new RangeError("deck must be a permutation of 0–51");
  return { stake, tieRule, deck: [...deck], position: 0, wins: 0, factor: { num: ONE, den: ONE }, history: [], status: "active", multiplier: 0, payout: 0 };
}

/** Opens a round: shuffles the deck (51 floats) and deals the first card. */
export function startHilo(stake: number, source: FloatSource, tieRule: HiloTieRule = "push"): HiloState {
  return createHiloRound(hiloDeck(source), stake, tieRule);
}

export function hiloCurrentCard(state: HiloState): number {
  return state.deck[state.position];
}

/** The cumulative multiplier M_k = 0.97 · Π 1/p_i as an exact ratio. */
export function hiloMultiplierRatio(state: HiloState): Ratio {
  return times(state.factor, RTP_NUM, RTP_DEN);
}

/** Win chance and resulting multiplier for both guesses from the current position. */
export function hiloOdds(state: HiloState): Record<HiloGuess, HiloGuessOdds> {
  const current = hiloCurrentCard(state);
  const unseen = state.deck.slice(state.position + 1);
  const odds = (guess: HiloGuess): HiloGuessOdds => {
    const p = hiloWinChance(current, unseen, guess, state.tieRule);
    if (state.status !== "active" || p === 0) return { legal: false, winChance: p, multiplier: 0 };
    const { win, tie, lose } = tally(current, unseen, guess);
    const next = times(hiloMultiplierRatio(state), state.tieRule === "push" ? win + lose : win + tie + lose, win);
    return { legal: true, winChance: p, multiplier: ratioToNumber(next) };
  };
  return { higher: odds("higher"), lower: odds("lower") };
}

function settle(state: HiloState): HiloState {
  const ratio = hiloMultiplierRatio(state);
  return { ...state, status: "cashed_out", multiplier: ratioToNumber(ratio), payout: payoutForRatio(state.stake, ratio) };
}

/** Reveals the next card against a guess. */
export function guessHilo(state: HiloState, guess: HiloGuess): HiloState {
  if (state.status !== "active") throw new Error("round is not active");
  assertGuess(guess);
  const current = hiloCurrentCard(state);
  const unseen = state.deck.slice(state.position + 1);
  const { win, tie, lose } = tally(current, unseen, guess);
  if (win === 0) throw new Error(`"${guess}" cannot win from ${cardLabel(current)}`);
  const total = state.tieRule === "push" ? win + lose : win + tie + lose;
  const card = unseen[0];
  const rank = cardRank(card);
  const base = cardRank(current);
  const outcome: HiloOutcome =
    rank === base ? (state.tieRule === "push" ? "push" : "lose") : (guess === "higher") === (rank > base) ? "win" : "lose";
  const history = [...state.history, { guess, card, outcome, winChance: win / total }];
  const position = state.position + 1;
  if (outcome === "lose") return { ...state, position, history, status: "busted", multiplier: 0, payout: 0 };
  const next: HiloState = {
    ...state,
    position,
    history,
    wins: outcome === "win" ? state.wins + 1 : state.wins,
    factor: outcome === "win" ? times(state.factor, total, win) : state.factor,
  };
  const remaining = state.deck.slice(position + 1);
  const canContinue = remaining.some((c) => cardRank(c) !== rank);
  return canContinue ? next : settle(next);
}

/** Cashes out at M_k (needs at least one winning guess). */
export function cashOutHilo(state: HiloState): HiloState {
  if (state.status !== "active") throw new Error("round is not active");
  if (state.wins === 0) throw new Error("win at least one guess before cashing out");
  return settle(state);
}

/**
 * Blackjack — spec §20.2. A pure state machine: deal → applyAction* → settled.
 *
 * Rules: six decks, freshly shuffled every round (Fisher–Yates of 312 cards, 311 floats;
 * shoe index i holds card i mod 52); dealer stands on soft 17; blackjack pays 3:2; double
 * on any first two cards, including after a split; split equal-value pairs up to three
 * hands; split aces take one card each and stand; no surrender, no insurance. The dealer
 * peeks: a dealer blackjack ends the round at the deal (a player blackjack pushes). A hand
 * reaching 21 stands automatically. The edge vs basic strategy is ≈0.5%, not 3% (spec note).
 *
 * Deal order: player, dealer up-card, player, dealer hole card; every later card comes off
 * the shoe in order. A one-card split hand draws its second card when it becomes active.
 * Per-hand totals returned: blackjack floor(2.5·stake), win 2·stake, push stake, loss 0.
 */
import { type FloatSource, fisherYates } from "../fair";
import { assertStake, floorMulDiv } from "../math";
import { DECK_SIZE, cardRank } from "./cards";

export const BLACKJACK_DECKS = 6;
export const BLACKJACK_SHOE_SIZE = BLACKJACK_DECKS * DECK_SIZE;
export const BLACKJACK_MAX_HANDS = 3;

export type BlackjackAction = "hit" | "stand" | "double" | "split";
export type BlackjackOutcome = "blackjack" | "win" | "push" | "lose";
export type BlackjackPhase = "player" | "settled";

export interface BlackjackHand {
  cards: readonly number[];
  /** Wager on this hand (twice the base after a double). */
  stake: number;
  doubled: boolean;
  fromSplit: boolean;
  /** No further player action on this hand. */
  done: boolean;
  outcome: BlackjackOutcome | null;
  payout: number;
}

export interface BlackjackState {
  /** The shuffled shoe. Secret except for cards already dealt. */
  shoe: readonly number[];
  /** Index of the next card to deal. */
  cursor: number;
  baseStake: number;
  hands: readonly BlackjackHand[];
  /** Hand to act on, or −1 once the player's turn is over. */
  active: number;
  dealer: readonly number[];
  phase: BlackjackPhase;
  /** Total wagered, including doubles and splits. */
  totalStake: number;
  /** Total returned at settlement. */
  payout: number;
}

export interface HandValue {
  total: number;
  /** An ace is being counted as 11. */
  soft: boolean;
}

/** Ace 1, two … ten face value, J/Q/K 10. */
export function cardValue(card: number): number {
  return Math.min(cardRank(card), 10);
}

/** Best total ≤ 21 if one exists, counting one ace as 11 when it fits. */
export function handValue(cards: readonly number[]): HandValue {
  let total = 0;
  let aces = 0;
  for (const card of cards) {
    const v = cardValue(card);
    total += v;
    if (v === 1) aces++;
  }
  return aces > 0 && total + 10 <= 21 ? { total: total + 10, soft: true } : { total, soft: false };
}

/** Two cards totalling 21. (A split hand reaching 21 is not a blackjack.) */
export function isBlackjack(cards: readonly number[]): boolean {
  return cards.length === 2 && handValue(cards).total === 21;
}

/** A fresh six-deck shoe: Fisher–Yates of [0 … 311], index i ↦ card i mod 52. */
export function blackjackShoe(source: FloatSource): number[] {
  return fisherYates(BLACKJACK_SHOE_SIZE, source).map((i) => i % DECK_SIZE);
}

function assertShoe(shoe: readonly number[]): void {
  const counts = new Array<number>(DECK_SIZE).fill(0);
  for (const card of shoe) {
    if (!Number.isInteger(card) || card < 0 || card >= DECK_SIZE) throw new RangeError(`invalid card ${card} in shoe`);
    counts[card]++;
  }
  if (shoe.length !== BLACKJACK_SHOE_SIZE || counts.some((c) => c !== BLACKJACK_DECKS)) {
    throw new RangeError("shoe must hold exactly six of each card");
  }
}

const natural = (hand: BlackjackHand) => !hand.fromSplit && isBlackjack(hand.cards);

function newHand(cards: number[], stake: number, fromSplit: boolean): BlackjackHand {
  return { cards, stake, doubled: false, fromSplit, done: false, outcome: null, payout: 0 };
}

/** Plays the dealer (if needed) and scores every hand. Requires the player's turn to be over. */
export function settle(state: BlackjackState): BlackjackState {
  if (state.phase === "settled") return state;
  if (state.active !== -1) throw new Error("the player still has hands to play");
  const dealerBlackjack = isBlackjack(state.dealer);
  const dealer = [...state.dealer];
  let cursor = state.cursor;
  const roundOverAtDeal = dealerBlackjack || natural(state.hands[0]);
  if (!roundOverAtDeal && state.hands.some((h) => handValue(h.cards).total <= 21)) {
    while (handValue(dealer).total < 17) dealer.push(state.shoe[cursor++]); // stands on all 17s
  }
  const dealerTotal = handValue(dealer).total;
  const hands = state.hands.map((hand): BlackjackHand => {
    const total = handValue(hand.cards).total;
    let outcome: BlackjackOutcome;
    if (dealerBlackjack) outcome = natural(hand) ? "push" : "lose";
    else if (natural(hand)) outcome = "blackjack";
    else if (total > 21) outcome = "lose";
    else if (dealerTotal > 21 || total > dealerTotal) outcome = "win";
    else outcome = total === dealerTotal ? "push" : "lose";
    const payout =
      outcome === "blackjack" ? floorMulDiv(hand.stake, 5, 2) : outcome === "win" ? 2 * hand.stake : outcome === "push" ? hand.stake : 0;
    return { ...hand, done: true, outcome, payout };
  });
  const payout = hands.reduce((sum, h) => sum + h.payout, 0);
  return { ...state, dealer, cursor, hands, phase: "settled", payout };
}

/** Moves to the next hand needing action, drawing for one-card split hands; settles when none remain. */
function advance(state: BlackjackState, from: number): BlackjackState {
  const hands = [...state.hands];
  let cursor = state.cursor;
  for (let i = from; i < hands.length; i++) {
    let hand = hands[i];
    if (hand.cards.length === 1) {
      const cards = [hand.cards[0], state.shoe[cursor++]];
      const splitAces = cardValue(hand.cards[0]) === 1;
      hand = { ...hand, cards, done: splitAces || handValue(cards).total >= 21 };
      hands[i] = hand;
    }
    if (!hand.done) return { ...state, hands, cursor, active: i };
  }
  return settle({ ...state, hands, cursor, active: -1 });
}

/** Starts a round from a given shoe (replays, tests). */
export function dealFromShoe(shoe: readonly number[], stake: number): BlackjackState {
  assertStake(stake);
  assertShoe(shoe);
  const state: BlackjackState = {
    shoe: [...shoe],
    cursor: 4,
    baseStake: stake,
    hands: [newHand([shoe[0], shoe[2]], stake, false)],
    active: 0,
    dealer: [shoe[1], shoe[3]],
    phase: "player",
    totalStake: stake,
    payout: 0,
  };
  if (isBlackjack(state.dealer) || natural(state.hands[0])) return settle({ ...state, active: -1 });
  return advance(state, 0);
}

/** Shuffles a fresh shoe (311 floats) and deals. */
export function deal(stake: number, source: FloatSource): BlackjackState {
  return dealFromShoe(blackjackShoe(source), stake);
}

/** Actions available on the active hand. */
export function legalActions(state: BlackjackState): BlackjackAction[] {
  if (state.phase !== "player" || state.active < 0) return [];
  const hand = state.hands[state.active];
  const actions: BlackjackAction[] = ["hit", "stand"];
  if (hand.cards.length === 2) {
    actions.push("double");
    const pair = cardValue(hand.cards[0]) === cardValue(hand.cards[1]);
    if (pair && state.hands.length < BLACKJACK_MAX_HANDS) actions.push("split");
  }
  return actions;
}

/** Applies one player action and auto-advances (dealer play and settlement included). */
export function applyAction(state: BlackjackState, action: BlackjackAction): BlackjackState {
  if (!legalActions(state).includes(action)) throw new Error(`illegal action "${action}"`);
  const i = state.active;
  const hand = state.hands[i];
  const hands = [...state.hands];
  let cursor = state.cursor;
  let totalStake = state.totalStake;
  if (action === "hit") {
    const cards = [...hand.cards, state.shoe[cursor++]];
    hands[i] = { ...hand, cards, done: handValue(cards).total >= 21 };
  } else if (action === "stand") {
    hands[i] = { ...hand, done: true };
  } else if (action === "double") {
    hands[i] = { ...hand, cards: [...hand.cards, state.shoe[cursor++]], stake: hand.stake * 2, doubled: true, done: true };
    totalStake += hand.stake;
  } else {
    const [first, second] = hand.cards;
    const cards = [first, state.shoe[cursor++]];
    const done = cardValue(first) === 1 || handValue(cards).total >= 21;
    hands.splice(i, 1, { ...newHand(cards, hand.stake, true), done }, newHand([second], hand.stake, true));
    totalStake += hand.stake;
  }
  return advance({ ...state, hands, cursor, totalStake }, i);
}

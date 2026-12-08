/**
 * Playing cards shared by Hi-Lo and Blackjack.
 *
 *   card id c ∈ [0, 52): rank = ⌊c/4⌋ + 1 (1 = Ace … 11 = J, 12 = Q, 13 = K),
 *                        suit = c mod 4 (0 ♠, 1 ♥, 2 ♦, 3 ♣)
 *
 * The ordered deck [0 … 51] is the input to every Fisher–Yates shuffle, so this mapping
 * is part of the public verification algorithm.
 */

export const DECK_SIZE = 52;
export const CARD_SUITS = ["♠", "♥", "♦", "♣"] as const;
export const CARD_RANK_LABELS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"] as const;

export function assertCard(card: number): void {
  if (!Number.isInteger(card) || card < 0 || card >= DECK_SIZE) throw new RangeError(`card must be 0–51 (got ${card})`);
}

/** 1 (Ace) … 13 (King). */
export function cardRank(card: number): number {
  assertCard(card);
  return Math.floor(card / 4) + 1;
}

/** 0 ♠, 1 ♥, 2 ♦, 3 ♣. */
export function cardSuit(card: number): number {
  assertCard(card);
  return card % 4;
}

/** E.g. "A♠", "10♥", "K♣". */
export function cardLabel(card: number): string {
  return CARD_RANK_LABELS[cardRank(card) - 1] + CARD_SUITS[cardSuit(card)];
}

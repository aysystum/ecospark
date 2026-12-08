/**
 * Rarity presentation (§14, §23.13). Rarity is never shown by colour alone:
 * every surface pairs the `--rarity-*` colour with a glyph and a label.
 * The order matches the Postgres `rarity` enum, so comparisons agree with
 * the pity rules in migration 1400.
 */
import type { Rarity } from "@/lib/economy/constants";

export const RARITY_ORDER: readonly Rarity[] = ["common", "uncommon", "rare", "epic", "legendary", "mythic"];

export const RARITY_GLYPH: Record<Rarity, string> = {
  common: "●",
  uncommon: "◆",
  rare: "▲",
  epic: "✦",
  legendary: "★",
  mythic: "✺",
};

export const RARITY_LABEL: Record<Rarity, string> = {
  common: "Common",
  uncommon: "Uncommon",
  rare: "Rare",
  epic: "Epic",
  legendary: "Legendary",
  mythic: "Mythic",
};

export function rarityRank(r: Rarity): number {
  return RARITY_ORDER.indexOf(r);
}

export function isRarity(v: unknown): v is Rarity {
  return typeof v === "string" && (RARITY_ORDER as readonly string[]).includes(v);
}

/** CSS colour token for a rarity. */
export function rarityColor(r: Rarity): string {
  return `var(--rarity-${r})`;
}

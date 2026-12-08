import "server-only";

import { demoSlice, peekDemoSlice, postDemoLedger, type DemoSession } from "@/lib/demo/session";
import { arenaSlice, nextStream } from "@/lib/arena/demo";
import { CRAFT_COST, CASE_BY_SLUG, ITEM_BY_SLUG, RARITY_META, RARITY_ORDER, type Rarity } from "@/lib/rewards/catalog";
import { DUPLICATE_SPARK } from "@/lib/rewards/art";

/**
 * Rewards engine (§14) — demo-mode stand-in for the reward RPCs. Cosmetics
 * are the primary sink: purchases debit through the ledger, cases resolve
 * through the same committed seed pair the Arena bets on (§14.2), duplicates
 * convert to shards, and pity timers force an epic within 20 and a legendary
 * within 60 openings.
 */

export interface OwnedItem {
  slug: string;
  acquiredVia: "purchase" | "case" | "craft" | "welcome";
  at: string;
}

export interface CaseOpening {
  id: string;
  box: string;
  /** The item that dropped. */
  slug: string;
  /** True when a duplicate converted to shards instead. */
  duplicate: boolean;
  /** Shards granted for a duplicate. */
  shards: number;
  nonce: number;
  at: string;
}

export interface RewardsSlice {
  inventory: OwnedItem[];
  shards: Record<Rarity, number>;
  pity: { epic: number; legendary: number };
  openings: CaseOpening[];
}

const SLICE = "rewards";
const MAX_OPENINGS = 30;

export function initialRewardsSlice(): RewardsSlice {
  return {
    inventory: [
      { slug: "frame-moss", acquiredVia: "welcome", at: new Date(Date.now() - 21 * 864e5).toISOString() },
      { slug: "title-sprout", acquiredVia: "welcome", at: new Date(Date.now() - 21 * 864e5).toISOString() },
    ],
    shards: { common: 6, uncommon: 3, rare: 1, epic: 0, legendary: 0, mythic: 0 },
    pity: { epic: 7, legendary: 41 },
    openings: [],
  };
}

/** The caller's rewards slice, created on first use. */
export function rewardsSlice(s: DemoSession): RewardsSlice {
  return demoSlice(s, SLICE, initialRewardsSlice);
}

/** Read-only peek for pages (never creates in a live session... except demo, where fixtures are the point). */
export function peekRewards(s: DemoSession): RewardsSlice {
  return peekDemoSlice(s, SLICE, initialRewardsSlice);
}

/* ── Direct purchase (§14.1) ──────────────────────────────────────────── */

export function buyItem(s: DemoSession, slug: string): { item: OwnedItem } {
  const item = ITEM_BY_SLUG.get(slug);
  if (!item) throw new Error("unknown_item");
  const slice = rewardsSlice(s);
  if (slice.inventory.some((o) => o.slug === slug)) throw new Error("already_owned");
  postDemoLedger(s, {
    amount: -item.price,
    reason: "reward_purchase",
    memo: `${item.name} — ${item.rarity} ${item.type}`,
    refType: "reward",
    refHref: "/rewards",
  });
  const owned: OwnedItem = { slug, acquiredVia: "purchase", at: new Date().toISOString() };
  slice.inventory.unshift(owned);
  return { item: owned };
}

/* ── Loot boxes (§14.2) — provably fair, same seed pair as the Arena ──── */

export interface CaseResult {
  opening: CaseOpening;
  pityEpic: number;
  pityLegendary: number;
}

function pickWeighted(table: { slug: string; weight: number }[], roll: number): string {
  const total = table.reduce((a, t) => a + t.weight, 0);
  let acc = roll * total;
  for (const t of table) {
    acc -= t.weight;
    if (acc < 0) return t.slug;
  }
  return table[table.length - 1].slug;
}

export function openCase(s: DemoSession, boxSlug: string): CaseResult {
  const box = CASE_BY_SLUG.get(boxSlug);
  if (!box) throw new Error("unknown_case");
  const slice = rewardsSlice(s);
  postDemoLedger(s, { amount: -box.price, reason: "case_purchase", memo: `${box.name} opened`, refType: "case", refHref: "/rewards" });

  // The roll shares the Arena's committed seed pair and its nonce discipline,
  // so an opening verifies exactly like a bet does.
  const arena = arenaSlice(s);
  const { nonce, source } = nextStream(arena);
  const roll = source();

  // Pity (§14.2): the counters are visible in the UI, and the forced drop
  // consumes the guarantee — the roll only decides which epic/legendary it is.
  slice.pity.epic += 1;
  slice.pity.legendary += 1;
  let forced: Rarity | null = null;
  if (slice.pity.legendary >= 60) forced = "legendary";
  else if (slice.pity.epic >= 20) forced = "epic";

  let slug: string;
  if (forced) {
    const pool = box.table.filter((t) => ITEM_BY_SLUG.get(t.slug)?.rarity === forced);
    slug = pickWeighted(pool.length > 0 ? pool : box.table, roll);
  } else {
    slug = pickWeighted(box.table, roll);
  }

  const item = ITEM_BY_SLUG.get(slug)!;
  if (item.rarity === "epic") slice.pity.epic = 0;
  if (item.rarity === "legendary" || item.rarity === "mythic") slice.pity.legendary = 0;

  const owned = slice.inventory.find((o) => o.slug === slug);
  let duplicate = false;
  let shards = 0;
  if (owned) {
    // A second copy converts to Spark — roughly 40% of the item's own price,
    // never below its rarity floor (§14.2). Nothing is awarded twice.
    duplicate = true;
    shards = duplicateSpark(item.price, item.rarity);
    postDemoLedger(s, {
      amount: shards,
      reason: "correction",
      memo: `Duplicate ${item.name} converted to ${shards} Spark`,
      refType: "reward",
      refHref: "/rewards",
      metadata: { kind: "case_duplicate", item: slug, rarity: item.rarity },
    });
  } else {
    slice.inventory.unshift({ slug, acquiredVia: "case", at: new Date().toISOString() });
  }

  const opening: CaseOpening = {
    id: `cx${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`,
    box: boxSlug,
    slug,
    duplicate,
    shards,
    nonce,
    at: new Date().toISOString(),
  };
  slice.openings.unshift(opening);
  slice.openings.length = Math.min(slice.openings.length, MAX_OPENINGS);
  return { opening, pityEpic: slice.pity.epic, pityLegendary: slice.pity.legendary };
}

/* ── Shards → crafting (§23.4) ────────────────────────────────────────── */

export function craftUp(s: DemoSession, rarity: Rarity): { from: Rarity; to: Rarity } {
  const idx = RARITY_ORDER.indexOf(rarity);
  if (idx < 0 || idx >= RARITY_ORDER.length - 1) throw new Error("cannot_craft");
  const to = RARITY_ORDER[idx + 1];
  const slice = rewardsSlice(s);
  if (slice.shards[rarity] < CRAFT_COST) throw new Error("not_enough_shards");
  // The Spark co-pay keeps crafting a sink too (§7.2 craft_cost).
  const copay = Math.round(250 * (idx + 1));
  postDemoLedger(s, { amount: -copay, reason: "craft_cost", memo: `Crafted ${RARITY_META[to].label} from ${CRAFT_COST}× ${RARITY_META[rarity].label} shards`, refType: "craft", refHref: "/rewards" });
  slice.shards[rarity] -= CRAFT_COST;
  slice.shards[to] += 1;
  return { from: rarity, to };
}

/* ── Equipping ────────────────────────────────────────────────────────── */

function duplicateSpark(price: number, rarity: Rarity): number {
  return Math.max(Math.floor(price * 0.4), DUPLICATE_SPARK[rarity] ?? 200);
}

export function equipItem(s: DemoSession, slug: string | null, slot?: string): void {
  const slice = rewardsSlice(s);
  // Unequip: clear every item in that slot.
  if (slug === null) {
    for (const other of slice.inventory) {
      if (ITEM_BY_SLUG.get(other.slug)?.type === slot) (other as { equipped?: boolean }).equipped = false;
    }
    return;
  }
  if (!slice.inventory.some((o) => o.slug === slug)) throw new Error("not_owned");
  const item = ITEM_BY_SLUG.get(slug);
  if (!item) throw new Error("unknown_item");
  // One equipped item per type: unequip siblings first.
  for (const other of slice.inventory) {
    if (other.slug === slug) continue;
    if (ITEM_BY_SLUG.get(other.slug)?.type === item.type) (other as { equipped?: boolean }).equipped = false;
  }
  (slice.inventory.find((o) => o.slug === slug) as { equipped?: boolean }).equipped = true;
}

/* ── Views ────────────────────────────────────────────────────────────── */

export interface RewardsPageData {
  balance: number;
  owned: { slug: string; via: string; at: string; equipped: boolean }[];
  shards: Record<Rarity, number>;
  pity: { epic: number; legendary: number };
  /** One row per case opened; `spark` is the duplicate conversion. */
  openings: { id: string; box: string; slug: string; duplicate: boolean; spark: number; at: string }[];
}

export function rewardsView(s: DemoSession): RewardsPageData {
  const slice = peekRewards(s);
  return {
    balance: s.wallet.balance,
    owned: slice.inventory.map((o) => ({ slug: o.slug, via: o.acquiredVia, at: o.at, equipped: (o as { equipped?: boolean }).equipped ?? false })),
    shards: slice.shards,
    pity: slice.pity,
    openings: slice.openings.map((o) => ({ id: o.id, box: o.box, slug: o.slug, duplicate: o.duplicate, spark: o.shards, at: o.at })),
  };
}

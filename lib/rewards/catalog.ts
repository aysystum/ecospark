/**
 * The rewards catalog (§14) — pure data, safe for the client bundle.
 * Prices and rarities follow §7.2 (cosmetics 500 → 50,000) and §14.2
 * (cases at 750 / 2,500 / 7,500 with EV deliberately ≈ 85% of price).
 */

export type RewardType = "frame" | "banner" | "theme" | "title" | "nameplate";
export type Rarity = "common" | "uncommon" | "rare" | "epic" | "legendary" | "mythic";

export interface RewardItem {
  slug: string;
  name: string;
  type: RewardType;
  rarity: Rarity;
  price: number;
  blurb: string;
  /** Two-stop gradient that stands in for the animated cosmetic. */
  colors: [string, string];
}

export const RARITY_ORDER: readonly Rarity[] = ["common", "uncommon", "rare", "epic", "legendary", "mythic"];

export const RARITY_META: Record<Rarity, { label: string; color: string; /** Duplicate converts to this many shards. */ shards: number }> = {
  common: { label: "Common", color: "#9aa6b0", shards: 1 },
  uncommon: { label: "Uncommon", color: "#52d98a", shards: 2 },
  rare: { label: "Rare", color: "#4f9dff", shards: 5 },
  epic: { label: "Epic", color: "#b27dff", shards: 12 },
  legendary: { label: "Legendary", color: "#ffb03a", shards: 30 },
  mythic: { label: "Mythic", color: "#ff4f8b", shards: 80 },
};

/** 10 shards of a rarity craft one of the next (§23.4). */
export const CRAFT_COST = 10;

export const ITEMS: RewardItem[] = [
  { slug: "frame-moss", name: "Moss Ring", type: "frame", rarity: "common", price: 500, blurb: "A quiet ring of living green.", colors: ["#2f6b4a", "#52d98a"] },
  { slug: "frame-tide", name: "Tideline", type: "frame", rarity: "common", price: 500, blurb: "Foam that never quite recedes.", colors: ["#1e4a66", "#4fc3f7"] },
  { slug: "title-sprout", name: "Sprout", type: "title", rarity: "common", price: 300, blurb: "Everyone starts somewhere.", colors: ["#52d98a", "#a3e635"] },
  { slug: "frame-dew", name: "Dewlight", type: "frame", rarity: "uncommon", price: 1_200, blurb: "Morning caught mid-evaporate.", colors: ["#2c7a5b", "#8ef0c0"] },
  { slug: "banner-canopy", name: "Canopy Drift", type: "banner", rarity: "uncommon", price: 1_500, blurb: "Light through leaves, in parallax.", colors: ["#17402e", "#46f0a0"] },
  { slug: "nameplate-vine", name: "Vinegrowth", type: "nameplate", rarity: "uncommon", price: 1_800, blurb: "Your name, root to tip.", colors: ["#234d36", "#b8f56a"] },
  { slug: "frame-aurora", name: "Aurora", type: "frame", rarity: "rare", price: 4_000, blurb: "Polar light, pinned to your avatar.", colors: ["#123a4f", "#4f9dff"] },
  { slug: "theme-tidal", name: "Tidal", type: "theme", rarity: "rare", price: 5_000, blurb: "The whole app, low tide.", colors: ["#0e2030", "#4fd8ff"] },
  { slug: "title-pathfinder", name: "Pathfinder", type: "title", rarity: "rare", price: 3_000, blurb: "For the ones who go first.", colors: ["#4f9dff", "#a78bfa"] },
  { slug: "frame-ember", name: "Emberveil", type: "frame", rarity: "epic", price: 12_000, blurb: "Slow fire that never burns out.", colors: ["#4a2412", "#ff9a3d"] },
  { slug: "banner-storm", name: "Monsoon", type: "banner", rarity: "epic", price: 14_000, blurb: "The first rain, on loop.", colors: ["#1d2340", "#7aa7ff"] },
  { slug: "nameplate-shimmer", name: "Shimmer", type: "nameplate", rarity: "epic", price: 12_000, blurb: "A sweep of light across your name.", colors: ["#3a2a52", "#b27dff"] },
  { slug: "frame-solar", name: "Corona", type: "frame", rarity: "legendary", price: 30_000, blurb: "The sun, politely cropped.", colors: ["#4f2d0a", "#ffcb5c"] },
  { slug: "theme-biolume", name: "Bioluminescence", type: "theme", rarity: "legendary", price: 35_000, blurb: "The deep ocean after dark.", colors: ["#0a1626", "#67e8f9"] },
  { slug: "title-oldgrowth", name: "Old Growth", type: "title", rarity: "legendary", price: 40_000, blurb: "Two hundred years, minimum.", colors: ["#20301c", "#b8f56a"] },
  { slug: "frame-eclipse", name: "Eclipse", type: "frame", rarity: "mythic", price: 50_000, blurb: "Totality, worn daily.", colors: ["#0a0a12", "#ff4f8b"] },
];

export const ITEM_BY_SLUG = new Map(ITEMS.map((i) => [i.slug, i]));

/* ── Loot boxes (§14.2) ────────────────────────────────────────────────── */

export interface LootBox {
  slug: string;
  name: string;
  price: number;
  colors: [string, string];
  /** itemSlug → weight. Pity overrides at epic/20 and legendary/60. */
  table: { slug: string; weight: number }[];
  /** Precomputed EV/price share; live boxes compute it from the DB table. */
  ev?: number;
  /** The row id the live RPC expects. */
  id?: string;
}

export const CASES: LootBox[] = [
  {
    slug: "bronze",
    name: "Bronze Case",
    price: 750,
    colors: ["#5c3a1e", "#c9855c"],
    table: [
      { slug: "frame-moss", weight: 22 },
      { slug: "frame-tide", weight: 22 },
      { slug: "title-sprout", weight: 20 },
      { slug: "frame-dew", weight: 14 },
      { slug: "banner-canopy", weight: 10 },
      { slug: "nameplate-vine", weight: 8 },
      { slug: "frame-aurora", weight: 3 },
      { slug: "theme-tidal", weight: 1 },
    ],
  },
  {
    slug: "silver",
    name: "Silver Case",
    price: 2_500,
    colors: ["#3f4752", "#c9d3de"],
    table: [
      { slug: "frame-dew", weight: 20 },
      { slug: "banner-canopy", weight: 18 },
      { slug: "nameplate-vine", weight: 16 },
      { slug: "frame-aurora", weight: 16 },
      { slug: "theme-tidal", weight: 10 },
      { slug: "title-pathfinder", weight: 9 },
      { slug: "frame-ember", weight: 8 },
      { slug: "banner-storm", weight: 2 },
      { slug: "frame-solar", weight: 1 },
    ],
  },
  {
    slug: "gold",
    name: "Gold Case",
    price: 7_500,
    colors: ["#4f3a0a", "#ffcb5c"],
    table: [
      { slug: "frame-aurora", weight: 22 },
      { slug: "theme-tidal", weight: 18 },
      { slug: "title-pathfinder", weight: 16 },
      { slug: "frame-ember", weight: 16 },
      { slug: "banner-storm", weight: 10 },
      { slug: "nameplate-shimmer", weight: 8 },
      { slug: "frame-solar", weight: 6 },
      { slug: "theme-biolume", weight: 2.5 },
      { slug: "title-oldgrowth", weight: 1 },
      { slug: "frame-eclipse", weight: 0.5 },
    ],
  },
];

export const CASE_BY_SLUG = new Map(CASES.map((c) => [c.slug, c]));

/**
 * The box's expected value against price — §14.2 wants it deliberately near
 * 85%, and the admin panel recomputes it whenever weights change. Exposed
 * here so the UI can show the honest number.
 */
export function caseEv(box: LootBox): number {
  const total = box.table.reduce((a, t) => a + t.weight, 0);
  return box.table.reduce((a, t) => a + (t.weight / total) * (ITEM_BY_SLUG.get(t.slug)?.price ?? 0), 0) / box.price;
}

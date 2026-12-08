import "server-only";

import { getServerSupabase } from "@/lib/supabase/server";
import type { Rarity } from "@/lib/rewards/catalog";

/**
 * Live rewards data (§14) — the catalogue is the database's own seeded one,
 * read under the caller's JWT. Shapes map onto what RewardsView renders, so
 * the UI never branches on mode.
 *
 * Ownership and the equipped loadout both come from the profile: `equipped`
 * is a slot → item-id map, which is what the leaderboard and public profile
 * read, so equipments made here show up everywhere.
 */

export interface LiveItem {
  slug: string;
  name: string;
  type: string;
  rarity: Rarity;
  price: number | null;
  blurb: string;
  colors: [string, string];
  purchasable: boolean;
  requiresTier: number;
  /** How the item can be obtained when it is not for sale. */
  source: string | null;
}

export interface LiveBox {
  slug: string;
  name: string;
  price: number;
  colors: [string, string];
  table: { slug: string; weight: number }[];
  ev: number;
  id: string;
}

export interface LiveOpening {
  id: string;
  box: string;
  slug: string;
  duplicate: boolean;
  spark: number;
  at: string;
}

export interface LiveRewardsPage {
  items: LiveItem[];
  boxes: LiveBox[];
  owned: { slug: string; via: string; at: string; equipped: boolean }[];
  shards: Record<Rarity, number>;
  pity: { epic: number; legendary: number };
  openings: LiveOpening[];
  /** item id lookup for the actions */
  ids: Record<string, string>;
  /** The slot each type equips into, resolved from the profile map. */
  equippedBySlot: Record<string, string>;
  clientSeed: string | null;
}

const RARITIES: Rarity[] = ["common", "uncommon", "rare", "epic", "legendary", "mythic"];

function colorsFor(tint: unknown, rarity: string): [string, string] {
  const c = typeof tint === "string" && /^#[0-9a-f]{6}$/i.test(tint) ? tint : "#46f0a0";
  const n = parseInt(c.slice(1), 16);
  const dark = `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255]
    .map((v) => Math.max(8, Math.round(v * 0.28)).toString(16).padStart(2, "0"))
    .join("")}`;
  void rarity;
  return [dark, c];
}

/** Where a non-sold item comes from — shown on locked collection cards. */
function sourceFor(slug: string, type: string): string | null {
  if (slug.startsWith("title-course-")) return "Course completion";
  if (slug.startsWith("title-path-")) return "Finishing a learning path";
  if (slug === "title-weekly-champion") return "Weekly leaderboard";
  if (slug === "frame-laurel") return "Achievement";
  if (type === "frame" && slug.startsWith("frame-path-")) return "Path mastery";
  return null;
}

interface ItemRow {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  type: string;
  rarity: Rarity;
  price: number | null;
  purchasable: boolean;
  requires_tier: number;
  data: { tint?: string } | null;
}

export async function liveRewardsPage(): Promise<LiveRewardsPage | null> {
  const supabase = await getServerSupabase();
  if (!supabase) return null;

  const [itemsRes, tablesRes, invRes, shardsRes, pityRes, profileRes, seedRes, openRes] = await Promise.all([
    supabase.from("reward_items").select("id, slug, name, description, type, rarity, price, purchasable, requires_tier, data").order("price", { ascending: true, nullsFirst: false }),
    supabase.from("loot_box_tables").select("box_item_id, entries"),
    supabase.from("user_inventory").select("acquired_via, acquired_at, reward_items(slug)"),
    supabase.from("user_shards").select("rarity, quantity"),
    supabase.from("user_pity").select("box_item_id, since_epic, since_legendary"),
    supabase.rpc("get_my_profile"),
    supabase.rpc("arena_get_seed"),
    supabase
      .from("loot_box_openings")
      .select("id, duplicate, spark_refund, opened_at, box_item_id, reward_items!loot_box_openings_result_item_id_fkey(slug)")
      .order("opened_at", { ascending: false })
      .limit(24),
  ]);
  if (itemsRes.error || !itemsRes.data) return null;

  const rows = itemsRes.data as ItemRow[];
  const ids: Record<string, string> = {};
  const byId = new Map<string, ItemRow>();
  const items: LiveItem[] = [];
  const boxes: LiveBox[] = [];

  for (const r of rows) {
    ids[r.slug] = r.id;
    byId.set(r.id, r);
    const colors = colorsFor(r.data?.tint, r.rarity);
    if (r.type === "loot_box") {
      boxes.push({ slug: r.slug, name: r.name, price: r.price ?? 0, colors, table: [], ev: 0, id: r.id });
    } else {
      items.push({
        slug: r.slug,
        name: r.name,
        type: r.type,
        rarity: r.rarity,
        price: r.price,
        blurb: r.description ?? "",
        colors,
        purchasable: r.purchasable,
        requiresTier: r.requires_tier,
        source: r.purchasable && r.price != null ? null : sourceFor(r.slug, r.type),
      });
    }
  }
  const priceBySlug = new Map(items.map((i) => [i.slug, i.price ?? 0]));

  for (const t of (tablesRes.data ?? []) as { box_item_id: string; entries: { item_id: string; weight: number }[] }[]) {
    const box = boxes.find((b) => b.id === t.box_item_id);
    if (!box) continue;
    let evSum = 0;
    let evTotal = 0;
    for (const e of t.entries) {
      const item = byId.get(e.item_id);
      if (!item) continue;
      box.table.push({ slug: item.slug, weight: e.weight });
      evSum += e.weight * (priceBySlug.get(item.slug) ?? 0);
      evTotal += e.weight;
    }
    box.ev = box.price > 0 && evTotal > 0 ? evSum / evTotal / box.price : 0;
  }
  boxes.sort((a, b) => a.price - b.price);

  const profile = (profileRes.data ?? null) as { equipped?: Record<string, string> } | null;
  const equippedBySlot: Record<string, string> = {};
  const equippedSlugs = new Set<string>();
  for (const [slot, id] of Object.entries(profile?.equipped ?? {})) {
    const row = byId.get(id);
    if (!row) continue;
    equippedBySlot[slot] = row.slug;
    equippedSlugs.add(row.slug);
  }

  const owned = ((invRes.data ?? []) as {
    acquired_via: string;
    acquired_at: string;
    reward_items: { slug: string } | { slug: string }[] | null;
  }[])
    .map((inv) => {
      const item = Array.isArray(inv.reward_items) ? inv.reward_items[0] : inv.reward_items;
      return { slug: item?.slug ?? "", via: inv.acquired_via, at: inv.acquired_at, equipped: false };
    })
    .filter((o) => o.slug);
  for (const o of owned) o.equipped = equippedSlugs.has(o.slug);

  const shards: Record<Rarity, number> = { common: 0, uncommon: 0, rare: 0, epic: 0, legendary: 0, mythic: 0 };
  for (const r of (shardsRes.data ?? []) as { rarity: string; count?: number; quantity?: number }[]) {
    if ((RARITIES as string[]).includes(r.rarity)) shards[r.rarity as Rarity] = Number(r.quantity ?? r.count ?? 0);
  }

  const pityRows = (pityRes.data ?? []) as { box_item_id: string; since_epic: number; since_legendary: number }[];
  const pity = {
    epic: Math.max(0, ...pityRows.map((p) => Number(p.since_epic ?? 0))),
    legendary: Math.max(0, ...pityRows.map((p) => Number(p.since_legendary ?? 0))),
  };

  const openings: LiveOpening[] = ((openRes.data ?? []) as {
    id: string;
    duplicate: boolean;
    spark_refund: number;
    opened_at: string;
    box_item_id: string;
    reward_items: { slug: string } | { slug: string }[] | null;
  }[]).map((o) => {
    const item = Array.isArray(o.reward_items) ? o.reward_items[0] : o.reward_items;
    return {
      id: o.id,
      box: byId.get(o.box_item_id)?.slug ?? "",
      slug: item?.slug ?? "",
      duplicate: !!o.duplicate,
      spark: Number(o.spark_refund ?? 0),
      at: o.opened_at,
    };
  });

  const seed = (seedRes.data ?? null) as { client_seed?: string } | null;

  return {
    items,
    boxes,
    owned,
    shards,
    pity,
    openings,
    ids,
    equippedBySlot,
    clientSeed: seed?.client_seed ?? null,
  };
}

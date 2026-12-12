"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { DemoLedgerError, demoLedgerMessage, mutateDemoSession } from "@/lib/demo/session";
import { isDemoMode } from "@/lib/env";
import { buyItem, craftUp, equipItem, openCase, rewardsView, type RewardsPageData } from "@/lib/rewards/demo";
import { ITEM_BY_SLUG, RARITY_META, type Rarity } from "@/lib/rewards/catalog";
import { DUPLICATE_SPARK, slotFor } from "@/lib/rewards/art";
import { getServerSupabase } from "@/lib/supabase/server";
import { liveRewardsPage, type LiveRewardsPage } from "@/lib/rewards/live";

/** The item a case produced, independent of which catalogue built the page. */
export interface DropPayload {
  slug: string;
  name: string;
  type: string;
  rarity: Rarity;
  blurb: string;
  /** True when the account already owned it and Spark was paid instead. */
  duplicate: boolean;
  /** Spark granted in place of a second copy. */
  spark: number;
  box: string;
  boxName: string;
}

export interface RewardsResult {
  ok: boolean;
  error?: string;
  data?: RewardsPageData;
  drop?: DropPayload;
  /**
   * The authoritative loadout after an equip/unequip: slot → item slug.
   * Equip answers with just this instead of a full page refetch, which is
   * what made the button feel like it took five seconds.
   */
  equipped?: Record<string, string>;
}

const FRIENDLY: Record<string, string> = {
  insufficient_funds: "Not enough Spark for that.",
  insufficient_locked: "Not enough locked Spark for that.",
  already_owned: "You already own this.",
  item_not_found: "That item doesn't exist.",
  case_not_found: "That case doesn't exist.",
  not_for_sale: "That isn't for sale right now.",
  tier_too_low: "Your tier isn't high enough for that yet.",
  self_excluded: "You've paused the Arena on this account — cases count as play.",
  account_restricted: "This account can't do that right now.",
  seed_unavailable: "The fairness seed isn't ready — try again in a moment.",
  empty_drop_table: "This case has no drop table yet.",
  not_owned: "You don't own that item.",
  not_enough_shards: "You need 10 shards of that rarity to craft.",
  cannot_craft: "That rarity can't be crafted.",
  open_cases_instead: "Open that from the Cases tab.",
};

function friendly(message: string, fallback: string): string {
  return FRIENDLY[message] ?? fallback;
}

/* ── Live helpers ──────────────────────────────────────────────────────── */

async function balanceOf(supabase: Awaited<ReturnType<typeof getServerSupabase>>): Promise<number> {
  if (!supabase) return 0;
  const uid = (await supabase.auth.getUser()).data.user?.id;
  if (!uid) return 0;
  const { data } = await supabase.from("wallets").select("balance").eq("user_id", uid).maybeSingle();
  return Number((data as { balance: number } | null)?.balance ?? 0);
}

function viewOf(live: LiveRewardsPage, balance: number): RewardsPageData {
  return {
    balance,
    owned: live.owned,
    shards: live.shards,
    pity: live.pity,
    openings: live.openings.map((o) => ({
      id: o.id,
      box: o.box,
      slug: o.slug,
      duplicate: o.duplicate,
      spark: o.spark,
      at: o.at,
    })),
  };
}

async function refreshLive(supabase: NonNullable<Awaited<ReturnType<typeof getServerSupabase>>>): Promise<RewardsPageData | undefined> {
  const [live, balance] = await Promise.all([liveRewardsPage(), balanceOf(supabase)]);
  return live ? viewOf(live, balance) : undefined;
}

/* ── Direct purchase (§14.1) ───────────────────────────────────────────── */

export async function buyItemAction(input: { slug: string }): Promise<RewardsResult> {
  const parsed = z.object({ slug: z.string().min(1).max(80) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "That item doesn't exist." };

  if (!isDemoMode) {
    const supabase = await getServerSupabase();
    if (!supabase) return { ok: false, error: "The shop activates once the Supabase project is connected." };
    const { data: item, error: lookup } = await supabase.from("reward_items").select("id, purchasable").eq("slug", parsed.data.slug).maybeSingle();
    if (lookup) return { ok: false, error: "The shop couldn't be reached." };
    if (!item) return { ok: false, error: "That item doesn't exist." };
    if (!(item as { purchasable: boolean }).purchasable) return { ok: false, error: "That item is earned, not bought." };
    const key = `reward-${parsed.data.slug.replaceAll(/[^A-Za-z0-9_-]/g, "-")}`;
    const { error } = await supabase.rpc("purchase_reward", { p_item: (item as { id: string }).id, p_idempotency_key: key });
    if (error) {
      if (process.env.NODE_ENV !== "production") console.error("[reward] purchase_reward refused:", error.message);
      return { ok: false, error: friendly(error.message, "That purchase couldn't go through.") };
    }
    revalidatePath("/rewards");
    return { ok: true, data: await refreshLive(supabase) };
  }

  return mutateDemoSession((s): RewardsResult => {
    try {
      buyItem(s, parsed.data.slug);
    } catch (e) {
      if (e instanceof DemoLedgerError) return { ok: false, error: demoLedgerMessage(e) ?? "Not enough Spark for that." };
      if (e instanceof Error && e.message === "already_owned") return { ok: false, error: "You already own this." };
      return { ok: false, error: "That purchase couldn't go through." };
    }
    return { ok: true, data: rewardsView(s) };
  });
}

/* ── Cases (§14.2) ─────────────────────────────────────────────────────── */

export async function openCaseAction(input: { box: string; requestKey?: string }): Promise<RewardsResult> {
  const parsed = z.object({ box: z.string().min(1).max(80), requestKey: z.string().min(8).max(80).optional() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "That case doesn't exist." };

  if (!isDemoMode) {
    const supabase = await getServerSupabase();
    if (!supabase) return { ok: false, error: "Cases activate once the Supabase project is connected." };
    const { data: box } = await supabase.from("reward_items").select("id, name").eq("slug", parsed.data.box).maybeSingle();
    if (!box) return { ok: false, error: "That case doesn't exist." };
    const { data: seed } = await supabase.rpc("arena_get_seed");
    const clientSeed = (seed as { client_seed?: string } | null)?.client_seed ?? "";
    const key = parsed.data.requestKey?.replaceAll(/[^A-Za-z0-9_-]/g, "-") ?? `case-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
    const { data, error } = await supabase.rpc("open_loot_box", {
      p_box: (box as { id: string }).id,
      p_client_seed: clientSeed,
      p_idempotency_key: key,
    });
    if (error) {
      if (process.env.NODE_ENV !== "production") console.error("[case] open_loot_box refused:", error.message, error.details ?? "", error.hint ?? "");
      return { ok: false, error: friendly(error.message, "The case jammed. Try again.") };
    }

    const r = (data ?? {}) as {
      item?: { slug?: string; name?: string; type?: string; rarity?: string; description?: string | null; price?: number | null } | null;
      duplicate?: boolean;
      spark_refund?: number;
      shards?: { quantity?: number } | number | null;
      box_id?: string;
    };
    const item = r.item ?? null;
    if (!item?.slug) return { ok: false, error: "The case opened but returned no item — check the ledger before retrying." };

    const rarity = (item.rarity ?? "common") as Rarity;
    const spark = Number(r.spark_refund ?? 0) || (r.duplicate ? (DUPLICATE_SPARK[rarity] ?? 200) : 0);

    revalidatePath("/rewards");
    return {
      ok: true,
      data: await refreshLive(supabase),
      drop: {
        slug: item.slug,
        name: item.name ?? item.slug,
        type: item.type ?? "frame",
        rarity,
        blurb: item.description ?? "",
        duplicate: !!r.duplicate,
        spark,
        box: parsed.data.box,
        boxName: (box as { name: string }).name,
      },
    };
  }

  return mutateDemoSession((s): RewardsResult => {
    try {
      const r = openCase(s, parsed.data.box);
      const item = ITEM_BY_SLUG.get(r.opening.slug);
      return {
        ok: true,
        data: rewardsView(s),
        drop: {
          slug: r.opening.slug,
          name: item?.name ?? r.opening.slug,
          type: item?.type ?? "frame",
          rarity: item?.rarity ?? "common",
          blurb: item?.blurb ?? "",
          duplicate: r.opening.duplicate,
          spark: r.opening.shards,
          box: r.opening.box,
          boxName: r.opening.box,
        },
      };
    } catch (e) {
      if (e instanceof DemoLedgerError) return { ok: false, error: demoLedgerMessage(e) ?? "Not enough Spark for that case." };
      return { ok: false, error: "The case jammed. Try again." };
    }
  });
}

/* ── Equip / unequip (§14) ─────────────────────────────────────────────── */

export async function equipItemAction(input: { slug: string | null; slot?: string }): Promise<RewardsResult> {
  const parsed = z
    .object({ slug: z.string().min(1).max(80).nullable(), slot: z.string().min(1).max(40).optional() })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "That item doesn't exist." };

  if (!isDemoMode) {
    const supabase = await getServerSupabase();
    if (!supabase) return { ok: false, error: "Equipping activates once the Supabase project is connected." };

    let slot = parsed.data.slot ?? null;
    let itemId: string | null = null;
    if (parsed.data.slug) {
      const { data: item } = await supabase.from("reward_items").select("id, type").eq("slug", parsed.data.slug).maybeSingle();
      if (!item) return { ok: false, error: "You don't own that item." };
      slot = slotFor((item as { type: string }).type);
      if (!slot) return { ok: false, error: "That item can't be equipped." };
      itemId = (item as { id: string }).id;
    }
    if (!slot) return { ok: false, error: "Nothing to unequip." };

    // equip_item() writes profiles.equipped — the one map the leaderboard and
    // public profile read, so cosmetics show up everywhere.
    const { error } = await supabase.rpc("equip_item", { p_slot: slot, p_item: itemId });
    if (error) {
      if (process.env.NODE_ENV !== "production") console.error("[reward] equip_item refused:", error.message);
      return { ok: false, error: friendly(error.message, "That couldn't be equipped.") };
    }

    // Read back the loadout in one cheap row and translate ids → slugs. This is
    // the whole response: no catalogue, no loot tables, no openings.
    const uid = (await supabase.auth.getUser()).data.user?.id ?? null;
    const equipped: Record<string, string> = {};
    if (uid) {
      const [{ data: prof }, { data: items }] = await Promise.all([
        supabase.from("profiles").select("equipped").eq("id", uid).maybeSingle(),
        supabase.from("reward_items").select("id, slug"),
      ]);
      const slugById = new Map(((items ?? []) as { id: string; slug: string }[]).map((i) => [i.id, i.slug]));
      for (const [slt, id] of Object.entries(((prof as { equipped?: Record<string, string> } | null)?.equipped) ?? {})) {
        const slug = slugById.get(id);
        if (slug) equipped[slt] = slug;
      }
    }

    // Only the two surfaces that render the loadout need invalidating. The
    // public profile is dynamic, so it re-reads on its next visit anyway.
    revalidatePath("/rewards");
    revalidatePath("/leaderboard");
    return { ok: true, equipped };
  }

  return mutateDemoSession((s): RewardsResult => {
    try {
      equipItem(s, parsed.data.slug, parsed.data.slot);
    } catch {
      return { ok: false, error: "You don't own that item." };
    }
    return { ok: true, data: rewardsView(s) };
  });
}

/* ── Craft bench (§23.4) ───────────────────────────────────────────────── */

export async function craftAction(input: { rarity: Rarity }): Promise<RewardsResult> {
  const parsed = z.object({ rarity: z.enum(["common", "uncommon", "rare", "epic", "legendary", "mythic"] as const) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Unknown rarity." };

  if (!isDemoMode) {
    const supabase = await getServerSupabase();
    if (!supabase) return { ok: false, error: "The craft bench activates once the Supabase project is connected." };
    const key = `craft-${parsed.data.rarity}-${Date.now().toString(36)}`;
    const { error } = await supabase.rpc("craft_reward", { p_rarity: parsed.data.rarity, p_idempotency_key: key });
    if (error) {
      if (process.env.NODE_ENV !== "production") console.error("[reward] craft_reward refused:", error.message);
      return { ok: false, error: friendly(error.message, "The craft couldn't be completed.") };
    }
    revalidatePath("/rewards");
    return { ok: true, data: await refreshLive(supabase) };
  }

  return mutateDemoSession((s): RewardsResult => {
    try {
      craftUp(s, parsed.data.rarity);
    } catch (e) {
      if (e instanceof DemoLedgerError) return { ok: false, error: demoLedgerMessage(e) ?? "Not enough Spark for the craft." };
      return { ok: false, error: `Not enough ${RARITY_META[parsed.data.rarity].label.toLowerCase()} shards.` };
    }
    return { ok: true, data: rewardsView(s) };
  });
}

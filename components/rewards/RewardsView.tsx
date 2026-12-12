"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { Check, Frame, Gem, Gift, Hammer, History, Loader2, Lock, Package, ShieldCheck, Sparkles, X } from "lucide-react";
import { buyItemAction, craftAction, equipItemAction, openCaseAction, type DropPayload, type RewardsResult } from "@/app/(app)/rewards/actions";
import { CRAFT_COST, RARITY_META, RARITY_ORDER, caseEv, type LootBox, type Rarity } from "@/lib/rewards/catalog";
import { DUPLICATE_SPARK, SLOT_LABEL, TYPE_LABEL, slotFor } from "@/lib/rewards/art";
import { useViewerStore } from "@/components/shell/viewerStore";
import { Button } from "@/components/ui/Button";
import { CaseArt, type CaseTier } from "@/components/rewards/CaseArt";
import { CaseReveal, EquippedBadge, type RevealItem, type ReelSeed } from "@/components/rewards/CaseReveal";
import { CosmeticArt } from "@/components/rewards/CosmeticArt";
import { SparkIcon } from "@/components/ui/SparkIcon";
import { formatSpark } from "@/lib/economy/format";
import { cn } from "@/lib/cn";

/** View-level item: both the demo catalogue and the DB catalogue satisfy it. */
export interface ViewItem {
  slug: string;
  name: string;
  type: string;
  rarity: Rarity;
  price: number | null;
  blurb: string;
  colors: [string, string];
  purchasable?: boolean;
  source?: string | null;
}

export interface ViewState {
  balance: number;
  owned: { slug: string; via: string; at: string; equipped: boolean }[];
  shards: Record<Rarity, number>;
  pity: { epic: number; legendary: number };
  openings: { id: string; box: string; slug: string; duplicate: boolean; spark: number; at: string }[];
}

export interface RewardsCatalog {
  items: ViewItem[];
  cases: LootBox[];
}

type Tab = "shop" | "cases" | "collection" | "studio";

/**
 * Rewards (§14): Shop · Cases · Collection · Studio.
 *
 * Cases resolve on the server through the same committed seed pair as the
 * Arena; the reel is a replay of a decided drop. Duplicates pay Spark, never
 * a second copy. Equipping writes the profile's slot map, so a frame shows on
 * the leaderboard, the public profile and every comment at once.
 */
export function RewardsView({
  mode,
  catalog,
  initial,
  equippedBySlot,
}: {
  mode: "live" | "demo";
  catalog: RewardsCatalog;
  initial: ViewState;
  equippedBySlot?: Record<string, string>;
}) {
  const [tab, setTab] = useState<Tab>("shop");
  const [data, setData] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [seed, setSeed] = useState<ReelSeed | null>(null);
  const [drop, setDrop] = useState<DropPayload | null>(null);
  const applyWallet = useViewerStore((s) => s.applyWallet);
  const viewer = useViewerStore((s) => s.viewer);
  const router = useRouter();

  const bySlug = useMemo(() => new Map(catalog.items.map((i) => [i.slug, i])), [catalog.items]);
  const owned = useMemo(() => new Set(data.owned.map((o) => o.slug)), [data.owned]);
  // The server's snapshot seeds the map; every action's fresh `data.owned`
  // takes over from there. Reading the prop unconditionally was the bug that
  // made Equip look like a dead button — the prop never changes after mount,
  // so the UI kept rendering the loadout from page load.
  // The server snapshot seeds the map; every action's fresh `data.owned` then
  // takes over, because `run()` replaces `data` with the action's own view.
  // Deriving beats mirroring in state: there is nothing to go stale, and no
  // prop/state race to reconcile.
  /**
   * An explicit optimistic overlay on top of the server snapshot. Equip writes
   * here the instant the button is pressed (so the ring appears at once, with
   * no server round-trip), and the overlay is cleared or corrected once the
   * action answers. `null` means "no local opinion" — fall through to `data`.
   */
  const [loadout, setLoadout] = useState<Record<string, string> | null>(null);

  const equipped = useMemo(() => {
    const map = new Map<string, string>();
    if (loadout) {
      for (const [slot, slug] of Object.entries(loadout)) map.set(slot, slug);
      return map;
    }
    for (const [slot, slug] of Object.entries(equippedBySlot ?? {})) map.set(slot, slug);
    for (const o of data.owned) {
      const slot = slotFor(bySlug.get(o.slug)?.type ?? "");
      if (!slot) continue;
      if (o.equipped) map.set(slot, o.slug);
      else if (map.get(slot) === o.slug) map.delete(slot);
    }
    return map;
  }, [loadout, equippedBySlot, data.owned, bySlug]);

  async function run(fn: () => Promise<RewardsResult>): Promise<RewardsResult> {
    setError(null);
    const r = await fn();
    if (!r.ok) {
      setError(r.error ?? "Something went wrong.");
      return r;
    }
    if (r.equipped) {
      // Authoritative loadout from the action: replace the optimistic guess.
      setLoadout(r.equipped);
    } else if (r.data) {
      setData(r.data);
      setLoadout(null);
      applyWallet({ balance: r.data.balance, locked: 0 });
      router.refresh();
    } else if (mode === "live") {
      router.refresh();
    }
    return r;
  }

  /**
   * Equip/unequip with an instant, optimistic paint. The ring appears on the
   * item the moment it is clicked — the previous version waited on a full
   * page refetch (eight queries plus four revalidations), which is what made
   * it feel like five seconds. If the server refuses, the overlay rolls back
   * and the error surfaces.
   */
  async function equip(slug: string | null, slot?: string) {
    const type = slug ? bySlug.get(slug)?.type : undefined;
    const targetSlot = slug ? slotFor(type ?? "") : slot;
    if (!targetSlot) return;

    const before: Record<string, string> = {};
    for (const [k, v] of equipped) before[k] = v;
    const next = { ...before };
    if (slug) next[targetSlot] = slug;
    else delete next[targetSlot];
    setLoadout(next);
    setError(null);

    const r = await equipItemAction(slug ? { slug } : { slug: null, slot: targetSlot });
    if (!r.ok) {
      setLoadout(before); // roll back to what the user saw
      setError(r.error ?? "That couldn't be equipped.");
      return;
    }
    if (r.equipped) setLoadout(r.equipped);
  }

  async function open(box: LootBox) {
    if (busy) return;
    setBusy(box.slug);
    setError(null);
    setDrop(null);
    const pool: RevealItem[] = box.table
      .map((t) => bySlug.get(t.slug))
      .filter((i): i is ViewItem => !!i)
      .map((i) => ({ slug: i.slug, name: i.name, type: i.type, rarity: i.rarity }));
    setSeed({ id: `${box.slug}-${Date.now().toString(36)}`, tier: tierOf(box.slug), boxName: box.name, pool, count: 40 });
    const r = await run(() => openCaseAction({ box: box.slug, requestKey: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}` }));
    setBusy(null);
    if (!r.ok) {
      setSeed(null);
      return;
    }
    if (r.drop) setDrop(r.drop);
  }

  return (
    <div className="mx-auto max-w-6xl px-4 pb-20 pt-6">
      <header className="glass grain relative overflow-hidden rounded-3xl p-6">
        <div aria-hidden className="absolute -right-24 -top-28 size-80 rounded-full opacity-25 blur-3xl" style={{ background: "radial-gradient(circle, var(--spark-glow), transparent 70%)" }} />
        <div aria-hidden className="absolute -left-16 bottom-0 size-48 rounded-full bg-info/10 blur-3xl" />
        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="grid size-12 place-items-center rounded-2xl border border-line-strong bg-ink-2 text-[var(--spark)] shadow-[0_0_36px_-10px_var(--spark-glow)]">
              <Gift className="size-6" aria-hidden />
            </span>
            <div>
              <h1 className="font-display text-2xl font-semibold tracking-tight">Rewards</h1>
              <p className="max-w-md text-xs leading-relaxed text-text-3">
                Everything here was paid for with earned Spark. Cosmetics equip to your profile the moment you claim them.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="tabular flex items-center gap-2 rounded-xl border border-line-strong bg-ink-2 px-4 py-2 font-display text-lg font-semibold text-[var(--spark)]">
              <SparkIcon className="size-4" aria-hidden /> {formatSpark(data.balance)}
            </span>
            <span className="hidden items-center gap-1.5 rounded-xl border border-line bg-ink-2 px-3 py-2 text-[0.625rem] font-semibold uppercase tracking-[0.12em] text-text-3 sm:flex">
              <ShieldCheck className="size-3.5" aria-hidden /> Provably fair
            </span>
          </div>
        </div>

        <nav aria-label="Rewards sections" className="relative mt-5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {(
            [
              { id: "shop", label: "Shop", icon: Sparkles },
              { id: "cases", label: "Cases", icon: Package },
              { id: "collection", label: "Collection", icon: Gem },
              { id: "studio", label: "Studio", icon: Frame },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              aria-current={tab === t.id}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-semibold transition-colors",
                tab === t.id ? "border-accent/50 bg-accent/15 text-accent" : "border-line bg-ink-2 text-text-2 hover:text-text-1",
              )}
            >
              <t.icon className="size-3.5" aria-hidden /> {t.label}
            </button>
          ))}
        </nav>

        <AnimatePresence>
          {error && (
            <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="relative mt-3 flex items-center gap-2 text-xs text-danger" role="alert">
              <X className="size-3.5" aria-hidden /> {error}
            </motion.p>
          )}
        </AnimatePresence>
      </header>

      <AnimatePresence mode="wait">
        <motion.div key={tab} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} className="mt-5">
          {tab === "shop" && (
            <Shop
              catalog={catalog}
              owned={owned}
              equipped={equipped}
              balance={data.balance}
              busy={busy}
              onBuy={(slug) => run(() => buyItemAction({ slug })).then((r) => { if (r.ok) setBusy(null); })}
            />
          )}
          {tab === "cases" && <Cases catalog={catalog} pity={data.pity} busy={busy} onOpen={open} openings={data.openings} />}
          {tab === "collection" && (
            <Collection
              catalog={catalog}
              data={data}
              owned={owned}
              equipped={equipped}
              onEquip={(slug) => void equip(slug)}
              onUnequip={(slot) => void equip(null, slot)}
              onCraft={(rarity) => run(() => craftAction({ rarity }))}
            />
          )}
          {tab === "studio" && (
            <Studio
              catalog={catalog}
              owned={owned}
              equipped={equipped}
              viewerName={viewer?.displayName ?? viewer?.username ?? "EcoSpark"}
              avatarUrl={viewer?.avatarUrl ?? null}
              onEquip={(slug) => void equip(slug)}
            />
          )}
        </motion.div>
      </AnimatePresence>

      <CaseReveal
        seed={seed}
        drop={drop}
        onClose={() => {
          setSeed(null);
          setDrop(null);
        }}
        onEquip={(slug) => {
          void equip(slug);
        }}
      />
    </div>
  );
}

function tierOf(slug: string): CaseTier {
  if (slug.includes("gold")) return "gold";
  if (slug.includes("silver")) return "silver";
  return "bronze";
}

/* ── Shop ──────────────────────────────────────────────────────────────── */

function Shop({
  catalog,
  owned,
  equipped,
  balance,
  busy,
  onBuy,
}: {
  catalog: RewardsCatalog;
  owned: Set<string>;
  equipped: Map<string, string>;
  balance: number;
  busy: string | null;
  onBuy: (slug: string) => void;
}) {
  const [rarity, setRarity] = useState<"all" | Rarity>("all");
  const [type, setType] = useState<"all" | string>("all");
  const types = useMemo(() => Array.from(new Set(catalog.items.filter((i) => i.price != null && i.purchasable !== false).map((i) => i.type))), [catalog.items]);
  const list = catalog.items
    .filter((i) => i.price != null && i.purchasable !== false)
    .filter((i) => rarity === "all" || i.rarity === rarity)
    .filter((i) => type === "all" || i.type === type)
    .sort((a, b) => (a.price ?? 0) - (b.price ?? 0));

  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        <Chip active={rarity === "all"} onClick={() => setRarity("all")}>
          All rarities
        </Chip>
        {RARITY_ORDER.map((r) => (
          <Chip key={r} active={rarity === r} onClick={() => setRarity(r)} color={RARITY_META[r].color}>
            {RARITY_META[r].label}
          </Chip>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Chip active={type === "all"} onClick={() => setType("all")}>
          Every kind
        </Chip>
        {types.map((t) => (
          <Chip key={t} active={type === t} onClick={() => setType(t)}>
            {TYPE_LABEL[t] ?? t}
          </Chip>
        ))}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((item) => (
          <ItemCard
            key={item.slug}
            item={item}
            owned={owned.has(item.slug)}
            equipped={equipped.get(slotFor(item.type) ?? "") === item.slug}
            affordable={balance >= (item.price ?? 0)}
            busy={busy === item.slug}
            onBuy={() => onBuy(item.slug)}
          />
        ))}
        {list.length === 0 && <Empty text="Nothing in the shop matches that filter yet." />}
      </div>
    </>
  );
}

function Chip({ active, onClick, children, color }: { active: boolean; onClick: () => void; children: React.ReactNode; color?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn("rounded-lg border px-2.5 py-1.5 text-[0.6875rem] font-semibold transition-colors", active ? "border-accent/50 bg-accent/15 text-accent" : "border-line bg-ink-2 text-text-2 hover:text-text-1")}
      style={color && active ? { borderColor: `${color}66`, color } : undefined}
    >
      {children}
    </button>
  );
}

function ItemCard({
  item,
  owned,
  equipped,
  affordable = true,
  busy,
  onBuy,
  footer,
}: {
  item: ViewItem;
  owned: boolean;
  equipped?: boolean;
  affordable?: boolean;
  busy?: boolean;
  onBuy?: () => void;
  footer?: React.ReactNode;
}) {
  const meta = RARITY_META[item.rarity];
  return (
    <motion.div
      layout
      className="group relative overflow-hidden rounded-3xl border bg-ink-2/50"
      style={{ borderColor: `${meta.color}2e` }}
    >
      <div aria-hidden className="pointer-events-none absolute inset-0 opacity-40" style={{ background: `radial-gradient(120% 80% at 50% -10%, ${meta.color}33, transparent 62%)` }} />
      {equipped && <div aria-hidden className="absolute inset-x-0 top-0 h-px" style={{ background: `linear-gradient(90deg, transparent, ${meta.color}, transparent)` }} />}

      <div className="relative flex h-[170px] items-center justify-center px-4 pt-4">
        <div className={cn("grid w-full place-items-center", item.type === "banner" || item.type === "theme" ? "max-w-[250px]" : item.type === "frame" ? "max-w-[176px]" : "max-w-[160px]")}>
          <CosmeticArt slug={item.slug} type={item.type} rarity={item.rarity} name={item.name} className="w-full drop-shadow-[0_10px_24px_rgba(0,0,0,0.55)]" />
        </div>
      </div>

      <div className="relative px-4 pb-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-text-1">{item.name}</p>
            <p className="text-[0.5625rem] font-bold uppercase tracking-[0.14em]" style={{ color: meta.color }}>
              {meta.label} · {TYPE_LABEL[item.type] ?? item.type}
            </p>
          </div>
          {equipped && <EquippedBadge />}
        </div>
        <p className="mt-2 min-h-8 line-clamp-2 text-[0.6875rem] leading-relaxed text-text-3">{item.blurb || "\u00a0"}</p>

        <div className="mt-3 flex items-center justify-between gap-2">
          <span className="tabular flex items-center gap-1 text-sm font-bold text-[var(--spark)]">
            {owned ? null : item.price != null ? (
              <>
                <SparkIcon className="size-3.5" aria-hidden /> {formatSpark(item.price)}
              </>
            ) : (
              <span className="text-[0.6875rem] font-medium text-text-3">{item.source ?? "Not sold"}</span>
            )}
          </span>
          {footer ??
            (owned ? (
              <span className="flex items-center gap-1 text-xs font-semibold text-accent">
                <Check className="size-3.5" aria-hidden /> Owned
              </span>
            ) : item.price != null ? (
              <Button onClick={onBuy} disabled={!affordable || busy} className="px-3 py-1.5 text-xs font-semibold">
                {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : affordable ? "Buy" : "Too pricey"}
              </Button>
            ) : null)}
        </div>
      </div>
    </motion.div>
  );
}

/* ── Cases ─────────────────────────────────────────────────────────────── */

function Cases({
  catalog,
  pity,
  busy,
  onOpen,
  openings,
}: {
  catalog: RewardsCatalog;
  pity: ViewState["pity"];
  busy: string | null;
  onOpen: (box: LootBox) => void;
  openings: ViewState["openings"];
}) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <p className="max-w-xl text-xs leading-relaxed text-text-3">
          Every opening is verifiable — the reel replays the committed drop. Duplicates convert to Spark at roughly 40% of the item&apos;s price, never a second copy.
        </p>
        <Link href="/arena/fair" className="flex items-center gap-1 text-xs font-semibold text-accent hover:underline">
          <ShieldCheck className="size-3.5" aria-hidden /> Verify a drop
        </Link>
      </div>

      <div className="mt-4 grid gap-4 md:grid-cols-3">
        {catalog.cases.map((box) => (
          <CaseCard key={box.slug} box={box} catalog={catalog} pity={pity} busy={busy === box.slug} disabled={busy != null} onOpen={() => onOpen(box)} />
        ))}
      </div>

      {openings.length > 0 && (
        <section className="glass mt-6 rounded-3xl p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-text-1">
            <History className="size-4 text-accent" aria-hidden /> Recent openings
          </h2>
          <ul className="mt-3 divide-y divide-line/60">
            {openings.slice(0, 8).map((o) => {
              const item = catalog.items.find((i) => i.slug === o.slug);
              const meta = item ? RARITY_META[item.rarity] : RARITY_META.common;
              return (
                <li key={o.id} className="flex items-center gap-3 py-2">
                  <div className="size-9 shrink-0">
                    <CosmeticArt slug={o.slug} type={item?.type ?? "frame"} rarity={item?.rarity ?? "common"} name={item?.name ?? o.slug} still className="size-9" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-text-1">{item?.name ?? o.slug}</p>
                    <p className="text-[0.5625rem] uppercase tracking-[0.12em]" style={{ color: meta.color }}>
                      {meta.label}
                      {o.duplicate ? " · duplicate" : ""}
                    </p>
                  </div>
                  {o.duplicate && (
                    <span className="tabular flex items-center gap-1 text-[0.6875rem] font-semibold text-[var(--spark)]">
                      <SparkIcon className="size-3" aria-hidden /> +{formatSpark(o.spark)}
                    </span>
                  )}
                  <span className="text-[0.5625rem] text-text-3">{new Date(o.at).toLocaleDateString()}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}

function CaseCard({ box, catalog, pity, busy, disabled, onOpen }: { box: LootBox; catalog: RewardsCatalog; pity: ViewState["pity"]; busy: boolean; disabled: boolean; onOpen: () => void }) {
  const [showAll, setShowAll] = useState(false);
  const ev = box.ev ?? caseEv(box);
  const legendaryIn = Math.max(0, 60 - pity.legendary);
  const epicIn = Math.max(0, 20 - pity.epic);
  const tier = tierOf(box.slug);
  const rows = box.table
    .map((t) => ({ item: catalog.items.find((i) => i.slug === t.slug), weight: t.weight }))
    .filter((e): e is { item: ViewItem; weight: number } => e.item != null)
    .sort((a, b) => b.weight - a.weight);

  return (
    <div className="glass relative overflow-hidden rounded-3xl p-5">
      <div aria-hidden className="absolute inset-x-0 top-0 h-32 opacity-30" style={{ background: `linear-gradient(180deg, ${box.colors[1]}55, transparent)` }} />
      <div className="relative mx-auto w-36">
        <CaseArt tier={tier} still={disabled} className="w-full" />
      </div>
      <p className="relative mt-8 text-center font-display text-lg font-semibold">{box.name}</p>
      <p className="relative mt-1 text-center text-[0.5625rem] uppercase tracking-[0.16em] text-text-3">
        EV ≈ {(ev * 100).toFixed(0)}% · epic in ≤ {epicIn} · legendary in ≤ {legendaryIn}
      </p>

      <div className="relative mt-4">
        <Button onClick={onOpen} disabled={busy || disabled} className="w-full py-2.5 font-semibold">
          {busy ? <Loader2 className="mx-auto size-4 animate-spin" aria-hidden /> : <>Open — {formatSpark(box.price)}</>}
        </Button>
      </div>

      <ul className="relative mt-4 space-y-1">
        {(showAll ? rows : rows.slice(0, 4)).map(({ item, weight }) => (
          <li key={item.slug} className="flex items-center justify-between gap-2 text-[0.625rem]">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="size-4 shrink-0">
                <CosmeticArt slug={item.slug} type={item.type} rarity={item.rarity} name={item.name} still className="size-4" />
              </span>
              <span className="truncate" style={{ color: RARITY_META[item.rarity].color }}>
                {item.name}
              </span>
            </span>
            <span className="tabular shrink-0 text-text-3">{odds(weight, box)}</span>
          </li>
        ))}
      </ul>
      {rows.length > 4 && (
        <button type="button" onClick={() => setShowAll((v) => !v)} className="relative mt-2 text-[0.5625rem] font-semibold text-text-3 hover:text-accent">
          {showAll ? "Show less" : `+${rows.length - 4} more possible drops`}
        </button>
      )}
      <p className="relative mt-3 text-[0.5625rem] leading-relaxed text-text-3">
        Duplicates pay {formatSpark(duplicateFloor(rows.map((r) => r.item)))}–{formatSpark(duplicateCeiling(rows.map((r) => r.item)))} Spark instead of a second copy.
      </p>
    </div>
  );
}

function duplicateValue(item: ViewItem): number {
  return Math.max(Math.floor((item.price ?? 0) * 0.4), DUPLICATE_SPARK[item.rarity] ?? 200);
}

function duplicateFloor(items: ViewItem[]): number {
  return items.length === 0 ? 0 : Math.min(...items.map(duplicateValue));
}

function duplicateCeiling(items: ViewItem[]): number {
  return items.length === 0 ? 0 : Math.max(...items.map(duplicateValue));
}

function odds(weight: number, box: LootBox): string {
  const total = box.table.reduce((a, t) => a + t.weight, 0);
  const pct = (weight / total) * 100;
  return pct >= 10 ? `${pct.toFixed(0)}%` : pct >= 1 ? `${pct.toFixed(1)}%` : `${pct.toFixed(2)}%`;
}

/* ── Collection ────────────────────────────────────────────────────────── */

function Collection({
  catalog,
  data,
  owned,
  equipped,
  onEquip,
  onUnequip,
  onCraft,
}: {
  catalog: RewardsCatalog;
  data: ViewState;
  owned: Set<string>;
  equipped: Map<string, string>;
  onEquip: (slug: string) => void;
  onUnequip: (slot: string) => void;
  onCraft: (r: Rarity) => void;
}) {
  const [filter, setFilter] = useState<"owned" | "all" | string>("owned");
  const items = catalog.items
    .filter((i) => (filter === "owned" ? owned.has(i.slug) : filter === "all" ? true : i.type === filter))
    .sort((a, b) => (owned.has(a.slug) === owned.has(b.slug) ? 0 : owned.has(a.slug) ? -1 : 1));

  return (
    <>
      <ShardBench shards={data.shards} onCraft={onCraft} />

      <div className="mt-5 flex flex-wrap items-center gap-1.5">
        <Chip active={filter === "owned"} onClick={() => setFilter("owned")}>
          Owned ({data.owned.length})
        </Chip>
        <Chip active={filter === "all"} onClick={() => setFilter("all")}>
          Whole catalogue
        </Chip>
        {Array.from(new Set(catalog.items.map((i) => i.type))).map((t) => (
          <Chip key={t} active={filter === t} onClick={() => setFilter(t)}>
            {TYPE_LABEL[t] ?? t}
          </Chip>
        ))}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((item) => {
          const isOwned = owned.has(item.slug);
          const slot = slotFor(item.type);
          const isEquipped = slot != null && equipped.get(slot) === item.slug;
          return (
            <ItemCard
              key={item.slug}
              item={item}
              owned={isOwned}
              equipped={isEquipped}
              footer={
                isOwned ? (
                  slot == null ? (
                    <span className="text-[0.6875rem] font-medium text-text-3">Display only</span>
                  ) : isEquipped ? (
                    <Button variant="secondary" onClick={() => onUnequip(slot)} className="px-3 py-1.5 text-xs font-semibold">
                      Unequip
                    </Button>
                  ) : (
                    <Button onClick={() => onEquip(item.slug)} className="px-3 py-1.5 text-xs font-semibold">
                      Equip
                    </Button>
                  )
                ) : (
                  <span className="flex items-center gap-1 text-[0.6875rem] font-medium text-text-3">
                    <Lock className="size-3" aria-hidden /> {item.source ?? (item.price != null ? "In the shop" : "Locked")}
                  </span>
                )
              }
            />
          );
        })}
        {items.length === 0 && <Empty text="Nothing here yet — open a case or buy a piece from the shop." />}
      </div>
    </>
  );
}

function ShardBench({ shards, onCraft }: { shards: Record<Rarity, number>; onCraft: (r: Rarity) => void }) {
  return (
    <div className="glass rounded-3xl p-5">
      <div className="flex items-center gap-2 text-sm font-semibold text-text-1">
        <Hammer className="size-4 text-accent" aria-hidden /> Shard bench
      </div>
      <p className="mt-1 text-xs leading-relaxed text-text-3">
        Achievement grants pay rarity shards. {CRAFT_COST} shards of a rarity craft one of the next, plus a Spark co-pay.
      </p>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {RARITY_ORDER.slice(0, 5).map((r, idx) => {
          const next = RARITY_ORDER[idx + 1];
          return (
            <div key={r} className="rounded-2xl border border-line bg-ink-2/50 p-3 text-center">
              <p className="text-[0.5625rem] font-bold uppercase tracking-[0.14em]" style={{ color: RARITY_META[r].color }}>
                {RARITY_META[r].label}
              </p>
              <p className="tabular mt-1 font-display text-2xl font-bold" style={{ color: RARITY_META[r].color }}>
                {shards[r] ?? 0}
              </p>
              <button
                type="button"
                onClick={() => onCraft(r)}
                disabled={(shards[r] ?? 0) < CRAFT_COST}
                className="mt-2 w-full rounded-lg border border-line bg-ink-3 py-1 text-[0.625rem] font-semibold text-text-2 transition-colors hover:border-accent/40 hover:text-accent disabled:opacity-40"
              >
                Craft {RARITY_META[next].label}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ── Studio ────────────────────────────────────────────────────────────── */

function Studio({
  catalog,
  owned,
  equipped,
  viewerName,
  avatarUrl,
  onEquip,
}: {
  catalog: RewardsCatalog;
  owned: Set<string>;
  equipped: Map<string, string>;
  viewerName: string;
  avatarUrl: string | null;
  onEquip: (slug: string) => void;
}) {
  const bySlug = useMemo(() => new Map(catalog.items.map((i) => [i.slug, i])), [catalog.items]);
  const frame = bySlug.get(equipped.get("frame") ?? "");
  const banner = bySlug.get(equipped.get("banner") ?? "");
  const title = bySlug.get(equipped.get("title") ?? "");
  const plate = bySlug.get(equipped.get("nameplate") ?? "");
  const companion = bySlug.get(equipped.get("companion_skin") ?? "");
  const [slot, setSlot] = useState("frame");

  const slots = Array.from(new Set(catalog.items.filter((i) => owned.has(i.slug) && slotFor(i.type)).map((i) => slotFor(i.type)!)));
  const list = catalog.items.filter((i) => owned.has(i.slug) && slotFor(i.type) === slot);

  if (slots.length === 0) {
    return (
      <div className="rounded-3xl border border-dashed border-line px-6 py-14 text-center">
        <p className="text-sm font-medium text-text-2">Nothing equipable yet</p>
        <p className="mt-1 text-xs text-text-3">Own a frame, banner, title or nameplate and it appears here.</p>
      </div>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      {/* Stage */}
      <div className="glass relative overflow-hidden rounded-3xl">
        <div className="relative h-44 w-full overflow-hidden">
          {banner ? (
            <CosmeticArt slug={banner.slug} type="banner" rarity={banner.rarity} name={banner.name} className="absolute inset-0 size-full" />
          ) : (
            <div className="absolute inset-0" style={{ background: "radial-gradient(120% 100% at 50% 0%, var(--spark-glow), transparent 60%), linear-gradient(180deg, #0d1512, #060a09)" }} />
          )}
          <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-[#060a09] via-transparent to-transparent" />
        </div>

        <div className="relative px-6 pb-6">
          <div className="relative -mt-14 flex items-end gap-4">
            <div className="relative size-28 shrink-0">
              <div className="absolute inset-2 grid place-items-center overflow-hidden rounded-full border border-line-strong bg-ink-2 font-display text-3xl font-semibold text-[var(--spark)]">
                {avatarUrl ? <img src={avatarUrl} alt="" className="size-full object-cover" /> : viewerName.slice(0, 1).toUpperCase()}
              </div>
              {frame && <CosmeticArt slug={frame.slug} type="frame" rarity={frame.rarity} name={frame.name} className="absolute inset-0 size-28" />}
            </div>
            <div className="min-w-0 flex-1 pb-1">
              {plate ? (
                <div className="w-56 max-w-full">
                  <CosmeticArt slug={plate.slug} type="nameplate" rarity={plate.rarity} name={viewerName} className="w-full" />
                </div>
              ) : (
                <p className="truncate font-display text-xl font-semibold">{viewerName}</p>
              )}
              {title && (
                <div className="mt-1 w-48">
                  <CosmeticArt slug={title.slug} type="title" rarity={title.rarity} name={title.name} className="w-full" />
                </div>
              )}
            </div>
            {companion && (
              <div className="ml-auto hidden size-20 shrink-0 sm:block">
                <CosmeticArt slug={companion.slug} type="companion_skin" rarity={companion.rarity} name={companion.name} className="size-20" />
              </div>
            )}
          </div>

          <div className="mt-5 flex flex-wrap gap-2 text-[0.625rem]">
            {["frame", "banner", "title", "nameplate", "companion_skin", "theme", "globe_skin", "card_back"].map((s) => {
              const equippedSlug = equipped.get(s);
              const item = bySlug.get(equippedSlug ?? "");
              return (
                <span key={s} className="flex items-center gap-1.5 rounded-lg border border-line bg-ink-2 px-2 py-1 text-text-2">
                  <span className="font-semibold text-text-3">{SLOT_LABEL[s] ?? s}</span>
                  <span className={cn("truncate", item ? "text-accent" : "text-text-3")}>{item?.name ?? "—"}</span>
                </span>
              );
            })}
          </div>
        </div>
      </div>

      {/* Slot picker */}
      <div className="glass rounded-3xl p-4">
        <div className="flex flex-wrap gap-1">
          {slots.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSlot(s)}
              className={cn(
                "rounded-lg border px-2 py-1 text-[0.625rem] font-semibold transition-colors",
                slot === s ? "border-accent/50 bg-accent/15 text-accent" : "border-line bg-ink-2 text-text-2 hover:text-text-1",
              )}
            >
              {SLOT_LABEL[s] ?? s}
            </button>
          ))}
        </div>
        <ul className="mt-3 max-h-[26rem] space-y-1.5 overflow-y-auto pr-1">
          {list.map((item) => {
            const s = slotFor(item.type)!;
            const active = equipped.get(s) === item.slug;
            return (
              <li key={item.slug}>
                <button
                  type="button"
                  onClick={() => onEquip(item.slug)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-xl border px-2.5 py-2 text-left transition-colors",
                    active ? "border-accent/50 bg-accent/10" : "border-line bg-ink-2/60 hover:border-line-strong",
                  )}
                >
                  <span className="grid size-10 shrink-0 place-items-center">
                    <CosmeticArt slug={item.slug} type={item.type} rarity={item.rarity} name={item.name} className="size-10" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold text-text-1">{item.name}</span>
                    <span className="block text-[0.5625rem] font-bold uppercase tracking-[0.12em]" style={{ color: RARITY_META[item.rarity].color }}>
                      {RARITY_META[item.rarity].label}
                    </span>
                  </span>
                  {active ? <EquippedBadge /> : <span className="text-[0.5625rem] font-semibold text-text-3">Equip</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="col-span-full rounded-3xl border border-dashed border-line px-4 py-12 text-center">
      <p className="text-sm font-medium text-text-2">Your collection starts here</p>
      <p className="mt-1 text-xs text-text-3">{text}</p>
    </div>
  );
}

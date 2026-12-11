import { Suspense } from "react";
import { connection } from "next/server";
import type { Metadata } from "next";
import { isDemoMode } from "@/lib/env";
import { readDemoSession, walletView } from "@/lib/demo/session";
import { TIERS } from "@/lib/economy/tiers";
import { getServerSupabase } from "@/lib/supabase/server";
import { WalletView, type WalletEntry } from "@/components/wallet/WalletView";
import { Skeleton } from "@/components/ui/Skeleton";

/** Per-request route: render on demand rather than blocking the prerender. */
export const instant = false;

export const metadata: Metadata = {
  title: "Wallet",
  description: "Every Spark you've ever earned or spent, line by line, from an append-only ledger.",
};

export default function WalletPage() {
  return (
    <Suspense fallback={<WalletSkeleton />}>
      <Wallet />
    </Suspense>
  );
}

async function Wallet() {
  await connection();
  if (!isDemoMode) {
    const live = await loadLiveWallet();
    if (live) return <WalletView wallet={live} />;
  }
  const wallet = await loadDemoWallet();
  return <WalletView wallet={wallet} />;
}

/** Live: the append-only ledger under the caller's own RLS (§5.2). */
async function loadLiveWallet() {
  const supabase = await getServerSupabase();
  if (!supabase) return null;
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return null;
  const [{ data: ledger }, { data: profile }, { data: wallet }] = await Promise.all([
    supabase
      .from("ledger_entries")
      .select("id, amount, locked_delta, balance_after, locked_after, reason, ref_type, metadata, created_at")
      .eq("user_id", auth.user.id)
      .order("created_at", { ascending: false })
      .limit(200),
    supabase.rpc("get_my_profile"),
    supabase.from("wallets").select("balance, locked").eq("user_id", auth.user.id).maybeSingle(),
  ]);
  const p = (profile ?? null) as { tier?: number; lifetime_points?: number } | null;
  const w = (wallet ?? { balance: 0, locked: 0 }) as { balance: number; locked: number };
  const entries: WalletEntry[] = (ledger ?? []).map((row) => {
    const e = row as { id: number; amount: number; locked_delta: number; balance_after: number; locked_after: number; reason: string; ref_type: string | null; metadata: Record<string, unknown>; created_at: string };
    const meta = e.metadata ?? {};
    // Staff adjustments read as a person, not a machine: "by <admin>: <reason>".
    const base =
      typeof meta.memo === "string" ? meta.memo : typeof meta.note === "string" ? meta.note : typeof meta.game === "string" ? String(meta.game) : "";
    const admin = typeof meta.admin_username === "string" ? meta.admin_username : "";
    const memo = admin ? (base ? `by ${admin}: ${base}` : `by ${admin}`) : base;
    return {
      id: String(e.id),
      amount: Number(e.amount),
      lockedDelta: Number(e.locked_delta),
      balanceAfter: Number(e.balance_after),
      lockedAfter: Number(e.locked_after),
      reason: e.reason,
      refType: e.ref_type,
      refHref: null,
      memo,
      createdAt: e.created_at,
    };
  });
  return {
    balance: Number(w.balance),
    locked: Number(w.locked),
    lifetime: Number(p?.lifetime_points ?? 0),
    tier: TIERS[Math.min(5, Math.max(0, Number(p?.tier ?? 0)))].name,
    entries,
  };
}

async function loadDemoWallet() {
  const s = await readDemoSession();
  const w = walletView(s);
  return {
    balance: w.balance,
    locked: w.locked,
    lifetime: w.lifetime,
    tier: TIERS[w.tier].name,
    entries: s.wallet.ledger.map((e) => ({
      id: e.id,
      amount: e.amount,
      lockedDelta: e.lockedDelta,
      balanceAfter: e.balanceAfter,
      lockedAfter: e.lockedAfter,
      reason: e.reason,
      refType: e.refType,
      refHref: e.refHref,
      memo: e.memo,
      createdAt: e.createdAt,
    })) as WalletEntry[],
  };
}

function WalletSkeleton() {
  return (
    <div className="mx-auto max-w-4xl px-4 pb-16 pt-6" aria-busy="true" aria-label="Loading the wallet">
      <Skeleton className="h-48 w-full rounded-[32px]" />
      <Skeleton className="mt-6 h-10 w-full rounded-3xl" />
      <div className="mt-4 space-y-2">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-12 w-full rounded-2xl" />
        ))}
      </div>
    </div>
  );
}

import { Suspense } from "react";
import { connection } from "next/server";
import type { Metadata } from "next";
import { readDemoSession } from "@/lib/demo/session";
import { isDemoMode } from "@/lib/env";
import { rewardsView } from "@/lib/rewards/demo";
import { CASES, ITEMS } from "@/lib/rewards/catalog";
import { liveRewardsPage } from "@/lib/rewards/live";
import { getServerSupabase } from "@/lib/supabase/server";
import { RewardsView, type RewardsCatalog } from "@/components/rewards/RewardsView";
import { Skeleton } from "@/components/ui/Skeleton";

/** Per-request route: render on demand rather than blocking the prerender. */
export const instant = false;

export const metadata: Metadata = {
  title: "Rewards",
  description: "Animated cosmetics, provably fair loot cases, and the craft bench.",
};

export default function RewardsPage() {
  return (
    <Suspense fallback={<RewardsSkeleton />}>
      <Rewards />
    </Suspense>
  );
}

async function Rewards() {
  // Per-request: the demo fallback's fixture clock can't run in the prerender pass.
  await connection();
  if (!isDemoMode) {
    const supabase = await getServerSupabase();
    // Staff can read every wallet, so the balance must be pinned to the viewer.
    const uid = (await supabase?.auth.getUser())?.data.user?.id ?? null;
    const [live, walletRes] = await Promise.all([
      liveRewardsPage(),
      uid ? supabase?.from("wallets").select("balance").eq("user_id", uid).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    if (live) {
      const catalog: RewardsCatalog = {
        items: live.items,
        cases: live.boxes,
      };
      return (
        <RewardsView
          mode="live"
          catalog={catalog}
          equippedBySlot={live.equippedBySlot}
          initial={{
            balance: Number((walletRes?.data as { balance: number } | null)?.balance ?? 0),
            owned: live.owned,
            shards: live.shards,
            pity: live.pity,
            openings: live.openings,
          }}
        />
      );
    }
  }

  const s = await readDemoSession();
  const data = rewardsView(s);
  return (
    <RewardsView
      mode="demo"
      catalog={{ items: ITEMS, cases: CASES }}
      initial={data}
    />
  );
}

function RewardsSkeleton() {
  return (
    <div className="mx-auto max-w-5xl px-4 pb-16 pt-6" aria-busy="true" aria-label="Loading rewards">
      <Skeleton className="h-36 w-full rounded-3xl" />
      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-52 rounded-3xl" />
        ))}
      </div>
    </div>
  );
}

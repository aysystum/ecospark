import { Suspense } from "react";
import type { Metadata } from "next";
import { loadDuels } from "./actions";
import { DuelsView } from "@/components/duels/DuelsView";
import { Skeleton } from "@/components/ui/Skeleton";

/** Member route: session-scoped, so render on demand. */
export const instant = false;

export const metadata: Metadata = {
  title: "Duels",
  description: "One-on-one task challenges. Both sides stake Spark; the highest verified-action score takes the pot.",
};

export default function DuelsPage() {
  return (
    <Suspense fallback={<DuelsSkeleton />}>
      <Duels />
    </Suspense>
  );
}

async function Duels() {
  const data = await loadDuels();
  return <DuelsView initial={data} />;
}

function DuelsSkeleton() {
  return (
    <div className="mx-auto max-w-5xl px-4 pb-16 pt-6" aria-busy="true" aria-label="Loading duels">
      <Skeleton className="h-28 w-full rounded-3xl" />
      <Skeleton className="mt-5 h-56 w-full rounded-3xl" />
      <div className="mt-6 space-y-3">
        <Skeleton className="h-24 w-full rounded-3xl" />
        <Skeleton className="h-24 w-full rounded-3xl" />
      </div>
    </div>
  );
}

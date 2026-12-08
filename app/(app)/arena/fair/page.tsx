import { Suspense } from "react";
import type { Metadata } from "next";
import { readDemoSession } from "@/lib/demo/session";
import { arenaSlice } from "@/lib/arena/demo";
import { FairnessVerifier } from "@/components/arena/FairnessVerifier";
import { Skeleton } from "@/components/ui/Skeleton";

/** Member route: session-scoped, so render on demand. */
export const instant = false;

export const metadata: Metadata = {
  title: "Fairness · Arena",
  description: "Recompute any EcoSpark Arena bet in your browser, from the revealed seed. No trust required.",
};

/**
 * The verification page (§20.1): the revealed seeds of this session arrive
 * server-side; the calculator itself is pure client maths.
 */
export default function FairPage() {
  return (
    <Suspense fallback={<FairSkeleton />}>
      <Fair />
    </Suspense>
  );
}

async function Fair() {
  const s = await readDemoSession();
  const revealed = arenaSlice(s).revealed.map((r) => ({ ...r }));
  return <FairnessVerifier revealed={revealed} />;
}

function FairSkeleton() {
  return (
    <div className="mx-auto max-w-4xl px-4 pb-20 pt-6" aria-busy="true" aria-label="Loading the verifier">
      <Skeleton className="h-96 w-full rounded-[32px]" />
      <div className="mt-6 space-y-2">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-16 w-full rounded-2xl" />
        ))}
      </div>
    </div>
  );
}

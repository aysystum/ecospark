import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import Link from "next/link";
import { Link2 } from "lucide-react";
import { getPerpData } from "../perps-actions";
import { PerpsDesk } from "@/components/arena/PerpsDesk";

/** Member route: session-scoped, so render on demand. */
export const instant = false;

export const metadata: Metadata = {
  title: "Perps",
  description: "Perpetual futures on eco-indices — up to 25×, liquidations swept server-side on every oracle tick.",
};

export default function PerpsPage() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 pb-16 pt-6 md:px-6">
      <header className="glass grain relative mb-5 overflow-hidden rounded-3xl p-5 md:p-6">
        <div aria-hidden className="absolute -right-24 -top-24 size-64 rounded-full bg-accent/10 blur-3xl" />
        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight">Perpetual futures</h1>
            <p className="mt-0.5 text-xs text-text-3">Eco-indices · up to 25× · funding, MMR tiers and taker fees exactly as specced (§20.5)</p>
          </div>
          <Link href="/arena" className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-ink-2 px-3.5 py-2 text-xs font-semibold text-text-2 transition-colors hover:text-text-1">
            <Link2 className="size-3.5" aria-hidden /> Back to the Arena
          </Link>
        </div>
      </header>
      <Suspense fallback={<div className="h-96 animate-pulse rounded-3xl bg-ink-2/60" />}>
        <DeskLoader />
      </Suspense>
    </div>
  );
}

async function DeskLoader() {
  // Marks and funding are read off the clock: never prerendered.
  await connection();
  const data = await getPerpData();
  return <PerpsDesk initial={data} />;
}

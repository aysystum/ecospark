"use client";

import { LineChart } from "lucide-react";
import type { CSSProperties } from "react";
import type { PerpData } from "@/app/(app)/arena/perps-actions";
import type { TradingClassView } from "@/lib/arena/trading";
import { PerpsDesk } from "./PerpsDesk";
import { TradingArt } from "./TradingArt";

/**
 * One asset class's terminal: the class's own accent, art and market list in
 * front of the shared order engine. Order flow, marks and liquidation are the
 * same server path the eco-index desk uses — only the surface changes.
 */
export function TradingTerminal({ meta, initial }: { meta: TradingClassView; initial: PerpData }) {
  return (
    <div style={{ "--accent": meta.accent, "--accent-ink": meta.ink } as CSSProperties} className="space-y-4">
      <div className="glass grain relative overflow-hidden rounded-3xl p-4 md:p-5">
        <div aria-hidden className="absolute -left-16 -top-20 size-56 rounded-full opacity-20 blur-3xl" style={{ background: meta.accent }} />
        <div className="relative flex flex-wrap items-center gap-4">
          <span className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-2xl border border-line-strong bg-ink-2">
            <TradingArt kind={meta.id} className="size-full" />
          </span>
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[0.625rem] font-semibold uppercase tracking-[0.2em]" style={{ color: meta.accent }}>
              <LineChart className="size-3" aria-hidden /> Trading floor
            </p>
            <h2 className="mt-0.5 font-display text-xl font-semibold tracking-tight text-text-1 md:text-2xl">{meta.label}</h2>
            <p className="mt-0.5 text-xs text-text-3">{meta.blurb}</p>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            {meta.markets.map((m) => (
              <span key={m.symbol} className="rounded-lg border border-line bg-ink-2/70 px-2 py-1 text-[0.625rem] font-semibold text-text-2">
                {m.symbol}
              </span>
            ))}
          </div>
        </div>
      </div>

      <PerpsDesk initial={initial} symbols={meta.markets.map((m) => m.symbol)} />
    </div>
  );
}

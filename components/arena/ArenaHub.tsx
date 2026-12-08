"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Flame, LineChart, Sparkles, TrendingDown, TrendingUp } from "lucide-react";
import type { ArenaGameId } from "@/lib/arena/views";
import { GAME_META } from "@/lib/arena/views";
import { formatPrice, type TradingClassId, type TradingClassView } from "@/lib/arena/trading";
import { cn } from "@/lib/cn";
import { GameArt } from "./GameArt";
import { TradingArt } from "./TradingArt";

/**
 * The Arena lobby, Stake-style: one wall of painted game cards, then the
 * trading floor — five asset classes, each its own card and terminal. Every
 * tile is the same size, so the grid reads as one catalogue rather than two
 * pages glued together. Prices on the trading cards tick from the oracle
 * keeper route; the hero bar of the old Arena (RTP, session net) is gone.
 */

const GAMES: ArenaGameId[] = ["crash", "dice", "mines", "limbo", "plinko", "hilo", "tower", "keno", "wheel", "blackjack"];

export function ArenaHub({
  trading,
  onPlay,
  onTrade,
}: {
  trading: TradingClassView[];
  onPlay: (game: ArenaGameId) => void;
  onTrade: (id: TradingClassId) => void;
}) {
  const { prices, base } = useLivePrices(trading.length > 0);

  return (
    <div className="space-y-10">
      <section aria-labelledby="arena-games">
        <SectionHead
          id="arena-games"
          eyebrow="Casino"
          title="Pick a table"
          body="Ten provably fair games, played with earned Spark. Every bet verifiable, every seed revealed."
          aside={
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-ink-2/70 px-3 py-1 text-[0.6875rem] font-medium text-text-3">
              <Flame className="size-3 text-accent" aria-hidden /> 10 games
            </span>
          }
        />
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {GAMES.map((game) => {
            const meta = GAME_META[game];
            return (
              <button
                key={game}
                type="button"
                onClick={() => onPlay(game)}
                className="group relative flex flex-col overflow-hidden rounded-2xl border border-line bg-ink-2/60 text-left transition-[transform,border-color,box-shadow] duration-300 ease-[var(--ease-spring)] hover:-translate-y-1 hover:border-accent/40 hover:shadow-[0_18px_40px_-24px_var(--accent-glow)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span className="relative block aspect-[3/2] w-full overflow-hidden">
                  <GameArt game={game} still className="size-full transition-transform duration-500 ease-[var(--ease-spring)] group-hover:scale-[1.06]" />
                  <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-ink-0/80 via-ink-0/5 to-transparent" />
                  <span className="absolute inset-x-0 bottom-0 flex justify-end p-2.5">
                    <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[0.5625rem] font-bold uppercase tracking-wider text-white opacity-0 backdrop-blur transition-opacity duration-300 group-hover:opacity-100">
                      Play <ArrowUpRight className="size-2.5" aria-hidden />
                    </span>
                  </span>
                </span>
                <span className="flex min-h-[58px] flex-1 flex-col gap-0.5 border-t border-line/70 p-3">
                  <span className="text-sm font-semibold text-text-1">{meta.label}</span>
                  <span className="line-clamp-2 text-[0.6875rem] leading-snug text-text-3">{meta.blurb}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="arena-trading">
        <SectionHead
          id="arena-trading"
          eyebrow="Trading floor"
          title="Trade the real world"
          body="Forex, bullion, Indian equities, the Nifty and crypto — up to 25× on the oracle's own marks."
          aside={
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-ink-2/70 px-3 py-1 text-[0.6875rem] font-medium text-text-3">
              <LineChart className="size-3 text-accent" aria-hidden /> 5 markets
            </span>
          }
        />
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {trading.map((cls) => {
            const lead = cls.markets[0];
            const live = lead ? (prices[lead.symbol] ?? lead.price) : 0;
            // The first mark this visit is the reference — the badge measures a
            // real move since the page opened, not the tick that just landed.
            const open = lead ? (base[lead.symbol] ?? lead.prevPrice ?? lead.price) : 0;
            const change = lead && open > 0 ? ((live - open) / open) * 100 : 0;
            return (
              <button
                key={cls.id}
                type="button"
                onClick={() => onTrade(cls.id)}
                className="group relative flex flex-col overflow-hidden rounded-2xl border border-line bg-ink-2/60 text-left transition-[transform,border-color,box-shadow] duration-300 ease-[var(--ease-spring)] hover:-translate-y-1 hover:border-accent/40 hover:shadow-[0_18px_40px_-24px_var(--accent-glow)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span className="relative block aspect-[3/2] w-full overflow-hidden">
                  <TradingArt kind={cls.id} still className="size-full transition-transform duration-500 ease-[var(--ease-spring)] group-hover:scale-[1.06]" />
                  <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-ink-0/85 via-ink-0/10 to-transparent" />
                  {lead && (
                    <span className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 p-2.5">
                      <span className="min-w-0">
                        <span className="block text-[0.5625rem] font-bold uppercase tracking-[0.14em] text-white/60">{lead.symbol}</span>
                        <span className="tabular block truncate font-display text-sm font-semibold text-white">{formatPrice(live)}</span>
                      </span>
                      <span
                        className={cn(
                          "tabular inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[0.5625rem] font-bold backdrop-blur",
                          change >= 0 ? "bg-[#46f0a0]/15 text-[#7dffbe]" : "bg-[#ff5d6c]/15 text-[#ff9aa3]",
                        )}
                      >
                        {change >= 0 ? <TrendingUp className="size-2.5" aria-hidden /> : <TrendingDown className="size-2.5" aria-hidden />}
                        {change >= 0 ? "+" : ""}
                        {change.toFixed(2)}%
                      </span>
                    </span>
                  )}
                </span>
                <span className="flex min-h-[58px] flex-1 flex-col gap-0.5 border-t border-line/70 p-3">
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-text-1">
                    {cls.label}
                    <Sparkles className="size-3 text-text-3 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
                  </span>
                  <span className="line-clamp-2 text-[0.6875rem] leading-snug text-text-3">{cls.blurb}</span>
                </span>
              </button>
            );
          })}

        </div>
        <Link
          href="/arena/perps"
          className="group mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-text-3 transition-colors hover:text-accent"
        >
          <LineChart className="size-3.5" aria-hidden /> Eco-index perps: renewable, carbon and biodiversity, the original desk
          <ArrowUpRight className="size-3 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" aria-hidden />
        </Link>
      </section>
    </div>
  );
}

function SectionHead({ id, eyebrow, title, body, aside }: { id: string; eyebrow: string; title: string; body: string; aside?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-[0.625rem] font-semibold uppercase tracking-[0.2em] text-accent">{eyebrow}</p>
        <h2 id={id} className="mt-1 font-display text-2xl font-semibold tracking-tight text-text-1">
          {title}
        </h2>
        <p className="mt-1 max-w-xl text-xs leading-relaxed text-text-3">{body}</p>
      </div>
      {aside}
    </div>
  );
}

/**
 * Live marks for the trading cards. One poll, shared by every card, plus the
 * first mark each symbol showed this visit — the change badge reads against
 * that baseline, so it is a real move since the page opened rather than a
 * seeded number dressed up as a daily percentage.
 */
function useLivePrices(enabled: boolean): { prices: Record<string, number>; base: Record<string, number> } {
  const [state, setState] = useState<{ prices: Record<string, number>; base: Record<string, number> }>({ prices: {}, base: {} });
  useEffect(() => {
    if (!enabled) return;
    let gone = false;
    const poll = async () => {
      try {
        const r = await fetch("/api/arena/price", { cache: "no-store" });
        if (!r.ok) return;
        const d = (await r.json()) as { prices?: Record<string, number> };
        if (gone || !d.prices) return;
        setState((s) => {
          const base = { ...s.base };
          for (const [symbol, price] of Object.entries(d.prices!)) if (base[symbol] == null) base[symbol] = price;
          return { prices: d.prices!, base };
        });
      } catch {
        // the next poll retries; cards keep their last marks
      }
    };
    void poll();
    const id = window.setInterval(() => void poll(), 5_000);
    return () => {
      gone = true;
      window.clearInterval(id);
    };
  }, [enabled]);
  return state;
}

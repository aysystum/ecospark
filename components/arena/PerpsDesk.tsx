"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, Crosshair, Loader2, Zap } from "lucide-react";
import { closePerpAction, getPerpData, openPerpAction, type PerpData, type PerpPositionView } from "@/app/(app)/arena/perps-actions";
import { liquidationPrice, perpPnl } from "@/lib/arena/perps";
import { formatSpark } from "@/lib/economy/format";
import { formatPrice } from "@/lib/arena/trading";
import { cn } from "@/lib/cn";
import { MarketChart } from "./MarketChart";
import { useSessionStore } from "./sessionStore";

/**
 * The perpetuals desk (§20.5, V1's PerpsDesk rebuilt on the server path).
 * The tape polls the oracle's keeper route (which also sweeps liquidations
 * server-side); every number the desk shows about a position is either the
 * server's stored row or a pure-function projection of it. Orders go through
 * RPCs — the entry and exit prices are always the server's marks.
 */

const MINT = "#46f0a0";
const RED = "#ff5d6c";

export function PerpsDesk({ initial, symbols }: { initial: PerpData; symbols?: string[] }) {
  const [data, setData] = useState(initial);
  // A scoped desk (one trading class) only ever shows its own symbols, even
  // after a refresh returns every market the server can see.
  const allowed = useMemo(() => (symbols && symbols.length ? new Set(symbols) : null), [symbols]);
  const markets = useMemo(() => (allowed ? data.markets.filter((m) => allowed.has(m.symbol)) : data.markets), [data.markets, allowed]);
  const openPositions = useMemo(() => (allowed ? data.open.filter((p) => allowed.has(p.symbol)) : data.open), [data.open, allowed]);
  const closedPositions = useMemo(() => (allowed ? data.closed.filter((p) => allowed.has(p.symbol)) : data.closed), [data.closed, allowed]);
  const [symbol, setSymbol] = useState(initial.markets[0]?.symbol ?? "");
  const [side, setSide] = useState<"long" | "short">("long");
  const [margin, setMargin] = useState(100);
  const [leverage, setLeverage] = useState(5);
  const [tpPct, setTpPct] = useState("");
  const [slPct, setSlPct] = useState("");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const market = markets.find((m) => m.symbol === symbol) ?? markets[0] ?? null;
  const [livePrice, setLivePrice] = useState<number | null>(market?.price ?? null);
  const [source, setSource] = useState<string>("seeded");

  // The keeper route moves the marks and sweeps positions; the chart reads the
  // same exchange feed directly. Both are real market data.
  useEffect(() => {
    let gone = false;
    const poll = async () => {
      try {
        const r = await fetch("/api/arena/price", { cache: "no-store" });
        if (!r.ok) return;
        const d = (await r.json()) as { prices?: Record<string, number>; sources?: Record<string, string> };
        if (gone || !d.prices) return;
        const p = market ? d.prices[market.symbol] : undefined;
        if (p != null) {
          setLivePrice(p);
          setSource(market ? (d.sources?.[market.symbol] ?? "live") : "live");
        }
      } catch {
        // the next poll retries; the desk keeps the last mark
      }
    };
    void poll();
    const id = window.setInterval(() => void poll(), 2_000);
    return () => {
      gone = true;
      window.clearInterval(id);
    };
  }, [market]);

  function refresh() {
    start(async () => {
      const d = await getPerpData();
      setData(d);
    });
  }

  function open() {
    if (!market) return;
    setError(null);
    start(async () => {
      const entry = livePrice ?? market.price;
      const tp = tpPct.trim() === "" ? null : side === "long" ? entry * (1 + Number(tpPct) / 100) : entry * (1 - Number(tpPct) / 100);
      const sl = slPct.trim() === "" ? null : side === "long" ? entry * (1 - Number(slPct) / 100) : entry * (1 + Number(slPct) / 100);
      const r = await openPerpAction({ marketId: market.id, side, margin, leverage, takeProfit: tp, stopLoss: sl });
      if (!r.ok) return setError(r.error);
      useSessionStore.getState().recordOpen(`${market.symbol} ${side}`, margin);
      setNotice(`${side === "long" ? "Longed" : "Shorted"} ${market.symbol} at ${formatPrice(entry)} · ${leverage}×`);
      window.setTimeout(() => setNotice(null), 2600);
      refresh();
    });
  }

  function close(pos: PerpPositionView) {
    setError(null);
    start(async () => {
      const r = await closePerpAction(pos.id);
      if (!r.ok) return setError(r.error);
      useSessionStore.getState().recordClose(`${pos.symbol} ${pos.side}`, Number(r.position?.realisedPnl ?? 0));
      setNotice(`Closed ${pos.symbol} ${pos.side} — ${r.position ? formatSpark(r.position.realisedPnl ?? 0) : ""}`);
      window.setTimeout(() => setNotice(null), 2600);
      refresh();
    });
  }

  if (!initial.eligible) {
    return (
      <div className="glass grain mx-auto max-w-xl rounded-3xl p-10 text-center">
        <Crosshair className="mx-auto size-8 text-accent" aria-hidden />
        <h2 className="mt-4 font-display text-xl font-semibold">The perps desk opens at Canopy</h2>
        <p className="mt-2 text-sm text-text-2">{initial.gateReason}</p>
        <Link href="/arena" className="mt-6 inline-block rounded-xl border border-line bg-ink-2 px-4 py-2 text-sm font-semibold text-text-2 hover:text-text-1">
          Back to the games
        </Link>
      </div>
    );
  }

  if (markets.length === 0) {
    return (
      <div className="glass grain mx-auto max-w-xl rounded-3xl p-10 text-center">
        <Crosshair className="mx-auto size-8 text-accent" aria-hidden />
        <h2 className="mt-4 font-display text-xl font-semibold">This desk is warming up</h2>
        <p className="mt-2 text-sm text-text-2">No {symbols?.length ? "markets in this class are" : "markets are"} trading right now. The oracle opens them on the next tick.</p>
        <Link href="/arena" className="mt-6 inline-block rounded-xl border border-line bg-ink-2 px-4 py-2 text-sm font-semibold text-text-2 hover:text-text-1">
          Back to the lobby
        </Link>
      </div>
    );
  }

  const change = market ? livePrice != null ? livePrice - market.prevPrice : 0 : 0;
  const changePct = market && market.prevPrice ? (change / market.prevPrice) * 100 : 0;
  const up = change >= 0;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      {/* ── Tape + positions ── */}
      <div className="space-y-5">
        <div className="glass grain overflow-hidden rounded-3xl">
          {/* Pair strip */}
          <div className="flex flex-wrap items-center gap-2 border-b border-line p-4">
            {markets.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setSymbol(m.symbol)}
                className={cn(
                  "rounded-xl border px-3 py-2 text-left transition-colors",
                  m.symbol === symbol ? "border-accent/50 bg-accent/10" : "border-line bg-ink-2/60 hover:border-accent/30",
                )}
              >
                <span className="block text-xs font-bold text-text-1">{m.symbol}</span>
                <span className="tabular block text-[0.625rem] text-text-3">{formatPrice(m.symbol === symbol ? (livePrice ?? m.price) : m.price)}</span>
              </button>
            ))}
            {market && (
              <div className="ml-auto text-right">
                <p className={cn("tabular font-display text-2xl font-bold", up ? "text-accent" : "text-danger")}>{formatPrice(livePrice ?? market.price)}</p>
                <p className={cn("tabular flex items-center justify-end gap-0.5 text-xs font-semibold", up ? "text-accent" : "text-danger")}>
                  {up ? <ArrowUpRight className="size-3.5" aria-hidden /> : <ArrowDownRight className="size-3.5" aria-hidden />}
                  {up ? "+" : "−"}
                  {Math.abs(change) < 0.01 ? Math.abs(change).toFixed(6) : Math.abs(change).toFixed(2)} ({changePct.toFixed(2)}%)
                </p>
              </div>
            )}
          </div>
          {market && (
            <div className="p-3">
              <MarketChart symbol={market.symbol} name={market.name} accent="var(--accent)" height={332} className="border-0 bg-transparent" />
            </div>
          )}
          <p className="border-t border-line px-4 py-2 text-[0.625rem] leading-relaxed text-text-3">
            Real exchange data — TradingView&apos;s streaming quotes for FX, metals, Indian equities and crypto, with Yahoo Finance supplying candle history and Coinbase a crypto spot fallback. Orders settle against the mark the
            keeper writes from this same tape, so the chart and your fill are the same price.{" "}
            <span className="uppercase tracking-wider text-text-3/70">tape: {source}</span>
          </p>
        </div>

        {/* Open positions */}
        <div className="glass grain rounded-3xl p-5">
          <h2 className="text-sm font-medium text-text-1">Open positions</h2>
          {openPositions.length === 0 ? (
            <p className="mt-3 text-sm text-text-3">No open positions. An order form lives to the right.</p>
          ) : (
            <div className="mt-3 space-y-2">
              {openPositions.map((pos) => (
                <PositionRow key={pos.id} pos={pos} price={markets.find((m) => m.symbol === pos.symbol)?.price ?? livePrice} onClose={() => close(pos)} pending={pending} />
              ))}
            </div>
          )}
        </div>

        {/* Closed history */}
        {closedPositions.length > 0 && (
          <div className="glass grain rounded-3xl p-5">
            <h2 className="text-sm font-medium text-text-1">Recent closes</h2>
            <ul className="mt-3 space-y-1.5">
              {closedPositions.slice(0, 6).map((pos) => (
                <li key={pos.id} className="flex items-center gap-3 rounded-xl border border-line bg-ink-2/50 px-3 py-2 text-xs">
                  <span className={cn("font-bold uppercase", pos.side === "long" ? "text-accent" : "text-[#7aa7ff]")}>{pos.side}</span>
                  <span className="font-semibold text-text-1">{pos.symbol}</span>
                  <span className="text-text-3">{pos.leverage}× · exit {formatPrice(pos.exitPrice ?? pos.markPrice)}</span>
                  <span className={cn("tabular ml-auto font-semibold", (pos.realisedPnl ?? 0) >= 0 ? "text-accent" : "text-danger")}>
                    {(pos.realisedPnl ?? 0) >= 0 ? "+" : ""}
                    {formatSpark(pos.realisedPnl ?? 0)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* ── Order ticket ── */}
      <div className="glass grain space-y-4 self-start rounded-3xl p-5">
        <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-ink-2/70 p-1">
          {(["long", "short"] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSide(s)}
              className={cn(
                "rounded-lg py-2.5 text-sm font-bold uppercase tracking-wide transition-colors",
                side === s
                  ? s === "long"
                    ? "bg-accent/20 text-accent"
                    : "bg-[#7aa7ff]/20 text-[#7aa7ff]"
                  : "text-text-3 hover:text-text-2",
              )}
            >
              {s}
            </button>
          ))}
        </div>

        <label className="block space-y-2">
          <span className="flex items-center justify-between text-xs font-medium uppercase tracking-[0.14em] text-text-3">
            Margin
            <span className="tabular normal-case tracking-normal text-text-3">balance {formatSpark(data.balance)}</span>
          </span>
          <input
            type="number"
            min={10}
            value={margin}
            onChange={(e) => setMargin(Math.max(10, Math.floor(Number(e.target.value) || 10)))}
            className="tabular w-full rounded-xl border border-line-strong bg-ink-1 px-4 py-2.5 font-display text-lg font-semibold text-text-1 outline-none focus:border-accent/50"
          />
        </label>

        <div className="space-y-2">
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-text-3">Leverage</p>
          <div className="grid grid-cols-5 gap-1.5">
            {[2, 5, 10, 15, 25].map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setLeverage(l)}
                className={cn("tabular rounded-lg border py-2 text-sm font-bold", leverage === l ? "border-accent/50 bg-accent/15 text-accent" : "border-line bg-ink-2 text-text-2 hover:text-text-1")}
              >
                {l}×
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-[0.625rem] uppercase tracking-wider text-text-3">Take profit %</span>
            <input value={tpPct} onChange={(e) => setTpPct(e.target.value)} inputMode="decimal" placeholder="e.g. 5" className="tabular w-full rounded-lg border border-line bg-ink-1 px-2.5 py-2 text-sm text-text-1 outline-none focus:border-accent/50" />
          </label>
          <label className="space-y-1">
            <span className="text-[0.625rem] uppercase tracking-wider text-text-3">Stop loss %</span>
            <input value={slPct} onChange={(e) => setSlPct(e.target.value)} inputMode="decimal" placeholder="e.g. 3" className="tabular w-full rounded-lg border border-line bg-ink-1 px-2.5 py-2 text-sm text-text-1 outline-none focus:border-accent/50" />
          </label>
        </div>

        {market && (
          <div className="space-y-1.5 rounded-xl border border-line bg-ink-2/60 p-3 text-xs">
            <Row label="Notional" value={`${formatSpark(margin * leverage)}`} />
            <Row
              label="Liquidation"
              value={liquidationPreview(margin, leverage, side, livePrice ?? market.price)}
              tone="danger"
            />
            {tpPct.trim() !== "" && <Row label="Take profit at" value={tpTarget(margin && (livePrice ?? market.price), side, Number(tpPct), livePrice ?? market.price)} tone="up" />}
            {slPct.trim() !== "" && <Row label="Stop loss at" value={slTarget(side, Number(slPct), livePrice ?? market.price)} tone="danger" />}
            <Row label="Taker fee" value={`${(margin * leverage * 0.0005).toFixed(2)} Spark`} />
          </div>
        )}

        <button
          type="button"
          onClick={open}
          disabled={pending || !market}
          className={cn(
            "flex w-full items-center justify-center gap-2 rounded-xl py-3.5 font-display text-lg font-bold transition-[filter] hover:brightness-110 disabled:opacity-40",
            side === "long" ? "bg-accent text-[var(--accent-ink)]" : "bg-[#7aa7ff] text-[#04101f]",
          )}
        >
          {pending ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Zap className="size-5" aria-hidden />}
          {side === "long" ? "Open long" : "Open short"} — {formatSpark(margin)}
        </button>

        {error && <p className="text-xs text-danger" role="alert">{error}</p>}
        {notice && <p className="text-xs text-accent" role="status">{notice}</p>}
        <p className="text-center text-[0.625rem] leading-relaxed text-text-3">
          Liquidations, stops and take-profits run server-side on every oracle tick — a wick through your level settles even if price recovers.
        </p>
      </div>
    </div>
  );
}

/* ── Pieces ─────────────────────────────────────────────────────────────── */

function Row({ label, value, tone }: { label: string; value: string; tone?: "up" | "danger" }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-text-3">{label}</span>
      <span className={cn("tabular font-semibold", tone === "up" && "text-accent", tone === "danger" && "text-danger", !tone && "text-text-1")}>{value}</span>
    </div>
  );
}

function liquidationPreview(margin: number, leverage: number, side: "long" | "short", price: number): string {
  const liq = liquidationPrice({ side, margin, leverage, entryPrice: price }, leverage <= 5 ? 0.01 : leverage <= 10 ? 0.025 : leverage <= 15 ? 0.05 : leverage <= 20 ? 0.1 : 0.125);
  return formatPrice(liq);
}

function tpTarget(_m: unknown, side: "long" | "short", pct: number, price: number): string {
  return formatPrice(side === "long" ? price * (1 + pct / 100) : price * (1 - pct / 100));
}
function slTarget(side: "long" | "short", pct: number, price: number): string {
  return formatPrice(side === "long" ? price * (1 - pct / 100) : price * (1 + pct / 100));
}

function PositionRow({ pos, price, onClose, pending }: { pos: PerpPositionView; price: number | null; onClose: () => void; pending: boolean }) {
  const mark = price ?? pos.markPrice;
  const pnl = perpPnl({ side: pos.side, margin: pos.margin, leverage: pos.leverage, entryPrice: pos.entryPrice }, mark);
  const win = pnl >= 0;
  const liqDist = Math.abs((mark - pos.liqPrice) / mark) * 100;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-ink-2/50 px-3.5 py-3">
      <span className={cn("rounded-lg px-2 py-1 text-xs font-bold uppercase", pos.side === "long" ? "bg-accent/15 text-accent" : "bg-[#7aa7ff]/15 text-[#7aa7ff]")}>
        {pos.side} {pos.leverage}×
      </span>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-text-1">
          {pos.symbol} <span className="text-xs font-normal text-text-3">· {formatSpark(pos.margin)} margin</span>
        </p>
        <p className="tabular text-[0.625rem] text-text-3">
          entry {formatPrice(pos.entryPrice)} · liq {formatPrice(pos.liqPrice)} · {liqDist.toFixed(1)}% away
        </p>
      </div>
      <span className={cn("tabular ml-auto font-display text-lg font-bold", win ? "text-accent" : "text-danger")}>
        {win ? "+" : ""}
        {formatSpark(Math.round(pnl))}
      </span>
      <button
        type="button"
        onClick={onClose}
        disabled={pending}
        className="rounded-xl border border-line-strong bg-ink-1 px-3.5 py-2 text-xs font-bold text-text-1 transition-colors hover:border-accent/40 disabled:opacity-40"
      >
        Close
      </button>
    </div>
  );
}

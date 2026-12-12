"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CandlestickSeries,
  CrosshairMode,
  HistogramSeries,
  createChart,
  type CandlestickData,
  type IChartApi,
  type ISeriesApi,
  type MouseEventParams,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { Loader2, Radio } from "lucide-react";
import { formatPrice, priceDecimals, type Timeframe } from "@/lib/arena/trading";
import { cn } from "@/lib/cn";

/**
 * A real candlestick terminal for one market.
 *
 * The tape is genuine exchange data from the arena market feed (TradingView
 * streaming quotes, Yahoo Finance candle history, Coinbase spot for crypto),
 * polled on a cadence that matches the timeframe, with
 * volume underneath. Nothing is fabricated: when the venue is unreachable the
 * last good tape stays on screen and the badge says "stale" instead of the
 * chart inventing bars.
 */

const TF: { id: Timeframe; label: string; poll: number }[] = [
  { id: "1m", label: "1m", poll: 5_000 },
  { id: "5m", label: "5m", poll: 20_000 },
  { id: "15m", label: "15m", poll: 45_000 },
  { id: "1h", label: "1h", poll: 90_000 },
  { id: "1d", label: "1D", poll: 240_000 },
];

const UP = "#46f0a0";
const DOWN = "#ff5d6c";

interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

interface Quote {
  symbol: string;
  price: number;
  prevClose: number;
  change: number;
  changePct: number;
  at: number;
  freshness: "live" | "delayed";
  venue: string;
}

export function MarketChart({
  symbol,
  name,
  accent = UP,
  height = 340,
  className,
}: {
  symbol: string;
  name?: string;
  accent?: string;
  height?: number;
  className?: string;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const candles = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volume = useRef<ISeriesApi<"Histogram"> | null>(null);
  const [tf, setTf] = useState<Timeframe>("1m");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [stale, setStale] = useState(false);
  const [hover, setHover] = useState<Candle | null>(null);
  const firstPaint = useRef(true);
  const precision = useMemo(() => priceDecimals(quote?.price ?? 1), [quote?.price]);

  // ── Chart lifecycle ──────────────────────────────────────────────────────
  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const c = createChart(el, {
      autoSize: true,
      layout: {
        background: { color: "transparent" },
        textColor: "#7d9489",
        fontSize: 10,
        fontFamily: "inherit",
        attributionLogo: false,
        panes: { separatorColor: "rgba(190,255,220,0.08)" },
      },
      grid: { vertLines: { color: "rgba(190,255,220,0.045)" }, horzLines: { color: "rgba(190,255,220,0.045)" } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.08, bottom: 0.26 } },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 4, barSpacing: 7 },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "rgba(70,240,160,0.35)", width: 1, style: 3, labelBackgroundColor: "#0b1a14" },
        horzLine: { color: "rgba(70,240,160,0.35)", width: 1, style: 3, labelBackgroundColor: "#0b1a14" },
      },
      handleScale: { axisPressedMouseMove: false },
      localization: { priceFormatter: (p: number) => formatPrice(p) },
    });
    const cd = c.addSeries(CandlestickSeries, {
      upColor: UP,
      downColor: DOWN,
      borderUpColor: UP,
      borderDownColor: DOWN,
      wickUpColor: "rgba(70,240,160,0.75)",
      wickDownColor: "rgba(255,93,108,0.75)",
      priceLineColor: "rgba(70,240,160,0.5)",
      priceFormat: { type: "price", precision, minMove: Number(`1e-${precision}`) },
    });
    const vol = c.addSeries(HistogramSeries, {
      priceScaleId: "vol",
      priceFormat: { type: "volume" },
      priceLineVisible: false,
      lastValueVisible: false,
    });
    c.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    chart.current = c;
    candles.current = cd;
    volume.current = vol;

    const onMove = (param: MouseEventParams<Time>) => {
      if (!param.time || !param.seriesData.size) {
        setHover(null);
        return;
      }
      const bar = param.seriesData.get(cd) as CandlestickData<Time> | undefined;
      if (!bar) return setHover(null);
      setHover({ t: Number(param.time), o: bar.open, h: bar.high, l: bar.low, c: bar.close, v: 0 });
    };
    c.subscribeCrosshairMove(onMove);

    return () => {
      c.unsubscribeCrosshairMove(onMove);
      c.remove();
      chart.current = null;
      candles.current = null;
      volume.current = null;
    };
    // Precision only matters at creation; later changes go through applyOptions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    candles.current?.applyOptions({ priceFormat: { type: "price", precision, minMove: Number(`1e-${precision}`) } });
  }, [precision]);

  // ── Tape ─────────────────────────────────────────────────────────────────
  const load = useCallback(async () => {
      try {
        const res = await fetch(`/api/arena/market?symbol=${encodeURIComponent(symbol)}&tf=${tf}`, { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const json = (await res.json()) as { candles: Candle[]; quote: Quote; stale?: boolean };
        if (!json.candles?.length) throw new Error("empty");
        setQuote(json.quote);
        setStale(Boolean(json.stale));
        const cd = candles.current;
        const vol = volume.current;
        if (cd && vol) {
          cd.setData(
            json.candles.map((c) => ({
              time: c.t as UTCTimestamp,
              open: c.o,
              high: c.h,
              low: c.l,
              close: c.c,
            })),
          );
          vol.setData(
            json.candles.map((c) => ({
              time: c.t as UTCTimestamp,
              value: c.v,
              color: c.c >= c.o ? "rgba(70,240,160,0.22)" : "rgba(255,93,108,0.22)",
            })),
          );
          if (firstPaint.current) {
            chart.current?.timeScale().fitContent();
            firstPaint.current = false;
          }
        }
        setState("ready");
      } catch {
        // Keep the last tape; the badge tells the truth.
        setState((s) => (s === "ready" ? s : "error"));
      }
  }, [symbol, tf]);

  useEffect(() => {
    firstPaint.current = true;
    // Deferred one frame so the effect never sets state during its own commit —
    // the first tape lands on the frame after paint instead of forcing a
    // second render of the whole desk.
    const kick = requestAnimationFrame(() => void load());
    const interval = TF.find((t) => t.id === tf)?.poll ?? 10_000;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, interval);
    return () => {
      cancelAnimationFrame(kick);
      window.clearInterval(id);
    };
  }, [load, tf]);

  const live = quote?.freshness === "live" && !stale;
  const up = (quote?.change ?? 0) >= 0;

  return (
    <div className={cn("flex flex-col overflow-hidden rounded-2xl border border-line bg-ink-0/40", className)}>
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[0.6875rem] font-semibold uppercase tracking-[0.16em] text-text-3">
            {symbol}
            {name && <span className="truncate font-normal normal-case tracking-normal text-text-3/80">· {name}</span>}
          </p>
          <div className="mt-0.5 flex items-baseline gap-2">
            <span className="tabular font-display text-2xl font-bold text-text-1">
              {quote ? formatPrice(hover?.c ?? quote.price) : "—"}
            </span>
            {quote && (
              <span className={cn("tabular flex items-center gap-1 text-xs font-semibold", up ? "text-accent" : "text-danger")}>
                {up ? "+" : "−"}
                {formatPrice(Math.abs(quote.change))} ({up ? "+" : "−"}
                {Math.abs(quote.changePct).toFixed(2)}%)
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[0.5625rem] font-bold uppercase tracking-[0.12em]",
              live ? "border-accent/40 bg-accent/10 text-accent" : "border-line bg-ink-2 text-text-3",
            )}
            title={quote?.venue}
          >
            <Radio className={cn("size-2.5", live && "animate-pulse")} aria-hidden />
            {live ? "Live" : stale ? "Stale" : "Delayed"}
          </span>
          <div className="flex overflow-hidden rounded-lg border border-line bg-ink-2/70 p-0.5">
            {TF.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTf(t.id)}
                aria-pressed={tf === t.id}
                className={cn(
                  "rounded-md px-2 py-1 text-[0.6875rem] font-bold transition-colors",
                  tf === t.id ? "bg-accent/15 text-accent" : "text-text-3 hover:text-text-1",
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Plot */}
      <div className="relative" style={{ height }}>
        <div ref={holder} className="absolute inset-0" />
        {state === "loading" && (
          <div className="absolute inset-0 grid place-items-center bg-ink-0/40">
            <span className="flex items-center gap-2 text-xs text-text-3">
              <Loader2 className="size-3.5 animate-spin text-accent" aria-hidden /> Loading the tape…
            </span>
          </div>
        )}
        {state === "error" && (
          <div className="absolute inset-0 grid place-items-center px-6 text-center">
            <p className="max-w-xs text-xs leading-relaxed text-text-3">
              This venue isn&apos;t answering right now. The desk keeps the last mark; the chart refills on the next tick.
            </p>
          </div>
        )}
      </div>

      {/* Footer: hovered OHLC + provenance */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-4 py-2 text-[0.625rem] text-text-3">
        {hover ? (
          <>
            <span className="tabular">
              O <span className="text-text-2">{formatPrice(hover.o)}</span>
            </span>
            <span className="tabular">
              H <span className="text-accent">{formatPrice(hover.h)}</span>
            </span>
            <span className="tabular">
              L <span className="text-danger">{formatPrice(hover.l)}</span>
            </span>
            <span className="tabular">
              C <span className="text-text-2">{formatPrice(hover.c)}</span>
            </span>
            <span className="tabular text-text-3/70">{new Date(hover.t * 1000).toUTCString().slice(5, 22)}</span>
          </>
        ) : (
          <span className="flex items-center gap-1.5">
            <span className="inline-block size-2 rounded-sm" style={{ background: accent }} aria-hidden />
            {quote?.venue ?? "Exchange tape"} · {tf} candles · drag to pan, scroll to zoom
          </span>
        )}
        {quote && (
          <span className="tabular ml-auto text-text-3/70">
            as of {new Date(quote.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
          </span>
        )}
      </div>
    </div>
  );
}

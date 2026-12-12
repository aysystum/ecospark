"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChevronDown } from "lucide-react";
import { plinkoAction } from "@/app/(app)/arena/actions";
import { PLINKO_ROWS, plinkoPaytable, type PlinkoRisk, type PlinkoRows, type PlinkoStep } from "@/lib/arena/games/plinko";
import { reportArenaError, useArenaStore } from "../arenaStore";
import { blip } from "../bits";
import { formatSpark } from "@/lib/economy/format";
import { cn } from "@/lib/cn";
import { SkBetAmount, SkField, SkPodium, SkStat, SkTabs } from "../stake/ui";

/**
 * Plinko — the Stake-original layout: a 320px betting rail on the left and the
 * board on the right, with the multiplier bins as a DOM row under the canvas
 * (so they can be read, hovered and highlighted when a ball lands). The
 * trajectory is never simulated randomly: every ball replays the exact
 * left/right path the server recorded for that bet.
 */

const MINT = "#46f0a0";

/* ── Bin palette: cool mint in the centre, warming to gold at the edges ── */
function binColors(t: number): { bg: string; shadow: string; ink: string } {
  if (t < 0.16) return { bg: "linear-gradient(180deg,#5cf7b6,#1ec98a)", shadow: "#0d6a45", ink: "#04160f" };
  if (t < 0.42) return { bg: "linear-gradient(180deg,#8cf79a,#3bd67a)", shadow: "#116b3f", ink: "#04160f" };
  if (t < 0.68) return { bg: "linear-gradient(180deg,#c8f56a,#8ad437)", shadow: "#4f6f14", ink: "#101a02" };
  if (t < 0.86) return { bg: "linear-gradient(180deg,#ffd98a,#ffb84a)", shadow: "#8a5a12", ink: "#2a1a00" };
  return { bg: "linear-gradient(180deg,#ffb27a,#ff8a4c)", shadow: "#8a3f12", ink: "#2a1200" };
}

const BOARD_W = 760;
const BOARD_H = 560;
const PAD_X = 0.07;
const PAD_TOP = 26;
const PAD_BOTTOM = 18;
const HOP_MS = 140;
const MAX_BALLS = 12;

interface Peg {
  x: number;
  y: number;
  flash: number;
}
interface Ball {
  path: PlinkoStep[];
  bucket: number;
  step: number;
  t: number;
  x: number;
  y: number;
  trail: { x: number; y: number }[];
  landedAt: number | null;
}

class PlinkoBoard {
  private ctx: CanvasRenderingContext2D;
  private raf = 0;
  private ro: ResizeObserver;
  private dpr = Math.min(window.devicePixelRatio || 1, 2);
  private w = BOARD_W;
  private h = BOARD_H;
  private rows: PlinkoRows;
  private gapW = 0;
  private pegs: Peg[][] = [];
  private balls: Ball[] = [];
  private onLand: (bucket: number) => void;
  private last = 0;

  constructor(canvas: HTMLCanvasElement, rows: PlinkoRows, onLand: (bucket: number) => void) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("plinko: no 2d context");
    this.ctx = ctx;
    this.rows = rows;
    this.onLand = onLand;
    this.build();

    this.ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        const r = e.contentRect;
        this.w = Math.max(200, r.width);
        this.h = (this.w * BOARD_H) / BOARD_W;
        canvas.width = Math.round(this.w * this.dpr);
        canvas.height = Math.round(this.h * this.dpr);
        this.build();
      }
    });
    this.ro.observe(canvas);
    this.last = performance.now();
    this.raf = requestAnimationFrame((t) => this.loop(t));
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
  }

  drop(path: PlinkoStep[], bucket: number) {
    if (this.balls.length >= MAX_BALLS) this.balls.shift();
    this.balls.push({ path, bucket, step: 0, t: 0, x: this.cx(), y: PAD_TOP, trail: [], landedAt: null });
  }

  private cx() {
    return this.w / 2;
  }
  private gap() {
    return (this.w * (1 - PAD_X * 2)) / this.rows;
  }
  private rowY(row: number) {
    return PAD_TOP + ((this.h - PAD_TOP - PAD_BOTTOM) / (this.rows - 1)) * row;
  }

  private build() {
    this.gapW = this.gap();
    this.pegs = [];
    for (let r = 0; r < this.rows; r++) {
      const rowPegs: Peg[] = [];
      const count = r + 3;
      for (let k = 0; k < count; k++) {
        rowPegs.push({ x: this.cx() + (k - (r + 2) / 2) * this.gapW, y: this.rowY(r), flash: 0 });
      }
      this.pegs.push(rowPegs);
    }
  }

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(48, now - this.last);
    this.last = now;
    this.update(dt);
    this.draw();
  };

  private update(dt: number) {
    for (const b of this.balls) {
      if (b.landedAt != null) continue;
      b.t += dt / HOP_MS;
      while (b.t >= 1 && b.step < b.path.length) {
        b.t -= 1;
        b.step += 1;
        this.flashAt(b, b.step);
      }
      if (b.step >= b.path.length) {
        if (b.landedAt == null) {
          b.landedAt = performance.now();
          this.onLand(b.bucket);
          window.setTimeout(() => {
            this.balls = this.balls.filter((x) => x !== b);
          }, 420);
        }
        continue;
      }
      const sumPrev = sum(b.path, b.step) - b.step / 2;
      const dir = b.path[b.step] ?? 0;
      const sumNext = sumPrev + dir - 0.5;
      const y0 = this.rowY(Math.min(b.step, this.rows - 1));
      const y1 = this.rowY(Math.min(b.step + 1, this.rows));
      const e = b.t * b.t * (3 - 2 * b.t);
      b.x = this.cx() + (sumPrev + (sumNext - sumPrev) * e) * this.gapW;
      b.y = y0 + (y1 - y0) * Math.pow(b.t, 1.6);
      b.trail.push({ x: b.x, y: b.y });
      if (b.trail.length > 9) b.trail.shift();
    }
    for (const row of this.pegs) for (const p of row) p.flash = Math.max(0, p.flash - dt / 320);
  }

  private flashAt(b: Ball, step: number) {
    const row = this.pegs[Math.min(step, this.rows - 1)];
    if (!row) return;
    const targetX = this.cx() + (sum(b.path, step) - step / 2 + 0.5) * this.gapW;
    let best: Peg | null = null;
    let bd = Infinity;
    for (const p of row) {
      const d = Math.abs(p.x - targetX);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    if (best && bd < this.gapW) best.flash = 1;
  }

  private draw() {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    const r = Math.max(3, Math.min(5.5, this.gapW * 0.13));

    // Pins
    for (const row of this.pegs) {
      for (const p of row) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(224, 255, 240, ${0.34 + p.flash * 0.4})`;
        ctx.fill();
        if (p.flash > 0) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, r + 2, 0, Math.PI * 2);
          ctx.shadowBlur = 16 * p.flash;
          ctx.shadowColor = MINT;
          ctx.fillStyle = MINT;
          ctx.globalAlpha = p.flash;
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.shadowBlur = 0;
        }
      }
    }

    // Balls with comet trails
    for (const b of this.balls) {
      b.trail.forEach((p, i) => {
        const a = (i + 1) / b.trail.length;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 0.85 * a, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(184, 245, 106, ${a * 0.16})`;
        ctx.fill();
      });
      const br = r * 1.7;
      const g = ctx.createRadialGradient(b.x - br * 0.3, b.y - br * 0.3, br * 0.2, b.x, b.y, br);
      g.addColorStop(0, "#f4ffeb");
      g.addColorStop(0.5, MINT);
      g.addColorStop(1, "#1db47d");
      ctx.beginPath();
      ctx.arc(b.x, b.y, br, 0, Math.PI * 2);
      ctx.fillStyle = g;
      ctx.shadowBlur = 14;
      ctx.shadowColor = "rgba(70, 240, 160, 0.6)";
      ctx.fill();
      ctx.shadowBlur = 0;
    }
  }
}

function sum(path: readonly PlinkoStep[], upto: number): number {
  let s = 0;
  for (let i = 0; i < upto; i++) s += path[i] ?? 0;
  return s;
}

export function PlinkoGame() {
  const [rows, setRows] = useState<PlinkoRows>(16);
  const [risk, setRisk] = useState<PlinkoRisk>("medium");
  const [stake, setStake] = useState(100);
  const [pending, setPending] = useState(false);
  const [history, setHistory] = useState<{ mult: number; bucket: number }[]>([]);
  const [autoLeft, setAutoLeft] = useState(0);
  const [hitBin, setHitBin] = useState<number | null>(null);
  const [tab, setTab] = useState("manual");
  const apply = useArenaStore((s) => s.applyResult);
  const balance = useArenaStore((s) => s.balance);
  const maxBet = useArenaStore((s) => s.maxBet);
  // The rail's ceiling: the tier cap and the spendable balance, whichever is lower.
  const cap = Math.min(maxBet, balance || maxBet);
  const boardRef = useRef<PlinkoBoard | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const table = useMemo(() => plinkoPaytable(rows, risk), [rows, risk]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const board = new PlinkoBoard(canvas, rows, (bucket) => {
      setHitBin(bucket);
      window.setTimeout(() => setHitBin(null), 520);
    });
    boardRef.current = board;
    return () => {
      board.destroy();
      boardRef.current = null;
    };
  }, [rows]);

  const autoTimer = useRef(0);
  /** Bumped on stop/restart so a tick already awaiting `drop` cannot fire again. */
  const autoRun = useRef(0);
  const autoStopped = useRef(true);
  useEffect(
    () => () => {
      autoStopped.current = true;
      autoRun.current += 1;
      window.clearInterval(autoTimer.current);
    },
    [],
  );
  const stopAuto = () => {
    autoStopped.current = true;
    autoRun.current += 1;
    window.clearInterval(autoTimer.current);
    setAutoLeft(0);
  };

  const drop = useCallback(
    async (auto = false) => {
      setPending(true);
      try {
        const r = await plinkoAction({ rows, risk, stake });
        if (!r.ok) {
          reportArenaError(r.error);
          stopAuto();
          return false;
        }
        apply(r);
        if (!r.bet) return false;
        const d = r.bet.detail as { path: PlinkoStep[]; bucket: number };
        const mult = r.bet.multiplier;
        boardRef.current?.drop(d.path, d.bucket);
        setHistory((h) => [{ mult, bucket: d.bucket }, ...h].slice(0, 10));
        if (!auto) window.setTimeout(() => blip(mult >= 5 ? "big" : mult >= 1 ? "win" : "lose"), rows * 140 + 150);
        return true;
      } finally {
        setPending(false);
      }
    },
    [apply, risk, rows, stake],
  );

  const runAuto = (count: number) => {
    stopAuto();
    autoStopped.current = false;
    const runId = autoRun.current;
    let left = Math.max(1, Math.min(500, Math.floor(count) || 1));
    setAutoLeft(left);
    const tick = async () => {
      // A manual stop, a tab change or a new run since this tick was queued:
      // no further bets, and no resurrecting the counter.
      if (autoStopped.current || autoRun.current !== runId) return;
      if (left <= 0) return stopAuto();
      left -= 1;
      setAutoLeft(left);
      const ok = await drop(true);
      if (autoStopped.current || autoRun.current !== runId) return;
      if (!ok) return stopAuto();
      if (left === 0) stopAuto();
    };
    void tick();
    autoTimer.current = window.setInterval(() => void tick(), 420);
  };

  const n = rows + 1;

  return (
    <div className="sk-game" data-game="plinko">
      <aside className="sk-sidebar">
        <SkTabs
          value={tab}
          onChange={(v) => {
            setTab(v);
            if (v === "manual") stopAuto();
          }}
          options={[
            { id: "manual", label: "Manual" },
            { id: "auto", label: "Auto" },
          ]}
        />

        <SkBetAmount value={stake} onChange={setStake} disabled={autoLeft > 0} cap={cap} />

        <SkField label="Risk">
          <select className="sk-select" value={risk} onChange={(e) => setRisk(e.target.value as PlinkoRisk)} disabled={autoLeft > 0} aria-label="Risk level">
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </select>
        </SkField>

        <SkField label="Rows" readout={`${n} bins`}>
          <select
            className="sk-select"
            value={rows}
            onChange={(e) => setRows(Number(e.target.value) as PlinkoRows)}
            disabled={autoLeft > 0}
            aria-label="Row count"
          >
            {PLINKO_ROWS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </SkField>

        {autoLeft > 0 ? (
          <SkPodium onClick={stopAuto} tone="gold">
            Stop auto ({autoLeft} left)
          </SkPodium>
        ) : (
          <SkPodium onClick={() => (tab === "auto" ? runAuto(10) : void drop())} disabled={pending || stake > cap}>
            <ChevronDown className="mr-1.5 inline size-4" aria-hidden />
            {pending ? "Dropping…" : tab === "auto" ? `Auto bet ×10` : `Drop ball — ${formatSpark(stake)}`}
          </SkPodium>
        )}

        {tab === "auto" && autoLeft === 0 && (
          <div className="grid grid-cols-2 gap-2">
            <SkPodium tone="ghost" onClick={() => runAuto(5)} disabled={pending}>
              Auto ×5
            </SkPodium>
            <SkPodium tone="ghost" onClick={() => runAuto(25)} disabled={pending}>
              Auto ×25
            </SkPodium>
          </div>
        )}

        <SkField label="Max win" readout={`${Math.max(...table).toFixed(table[Math.floor(n / 2)] >= 100 ? 0 : 2)}×`}>
          <div className="sk-input">
            <span className="sk-coin" aria-hidden>
              ✦
            </span>
            <input value={formatSpark(Math.floor(stake * Math.max(...table)))} readOnly aria-label="Max possible payout" />
          </div>
        </SkField>

        <div className="sk-sidebar-foot">
          <SkStat label="Last" value={history[0] ? `${history[0].mult.toFixed(2)}×` : "—"} />
          <SkStat label="Best" value={history.length ? `${Math.max(...history.map((h) => h.mult)).toFixed(2)}×` : "—"} />
        </div>
      </aside>

      <div className="sk-display">
        <div className="sk-history">
          <AnimatePresence initial={false}>
            {history.slice(0, 8).map((h, i) => (
              <motion.span
                key={`${i}-${h.bucket}-${h.mult}`}
                layout
                initial={{ opacity: 0, scale: 0.6 }}
                animate={{ opacity: i === 0 ? 1 : 0.6, scale: 1 }}
                exit={{ opacity: 0, scale: 0.6 }}
                className={cn("sk-chip tabular", h.mult >= 10 ? "mega" : h.mult >= 1 ? "mid" : "")}
              >
                {h.mult.toFixed(2)}×
              </motion.span>
            ))}
          </AnimatePresence>
          {!history.length && <span className="sk-pill">No drops yet</span>}
        </div>

        <div className="sk-stage">
          <div className="sk-plinko">
            <div className="relative">
              <canvas ref={canvasRef} className="block w-full" style={{ aspectRatio: `${BOARD_W} / ${BOARD_H}` }} aria-label="Plinko board" />
            </div>
            <div className="sk-bins" aria-hidden>
              {table.map((m, i) => {
                const t = Math.abs(i - (n - 1) / 2) / ((n - 1) / 2);
                const c = binColors(t);
                return (
                  <div
                    key={i}
                    className={cn("sk-bin", hitBin === i && "hit")}
                    style={{ background: c.bg, boxShadow: `0 3px 0 ${c.shadow}`, color: c.ink }}
                  >
                    {m >= 100 ? Math.round(m) : m.toFixed(m >= 10 ? 1 : 2)}
                    <span className="sk-bin-x">×</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="sk-controls">
          <span className="sk-pill">
            <span className="size-1.5 rounded-full bg-accent" aria-hidden />
            {rows} rows · {risk} risk
          </span>
          <span className="sk-pill tabular">P(bin) = C(n,i)/2ⁿ · RTP 97%</span>
        </div>
      </div>
    </div>
  );
}

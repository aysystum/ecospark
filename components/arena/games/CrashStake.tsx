"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Rocket } from "lucide-react";
import { crashCashOutAction, crashStartAction, crashSyncAction } from "@/app/(app)/arena/actions";
import { crashMultiplierAt } from "@/lib/arena/games/crash";
import type { OkResult } from "@/app/(app)/arena/actions";
import { reportArenaError, useArenaStore } from "../arenaStore";
import { blip } from "../bits";
import { SkBetAmount, SkField, SkPodium, SkStat, SkTabs } from "../stake/ui";
import type { CrashOpenView } from "@/lib/arena/views";
import { formatSpark } from "@/lib/economy/format";
import { cn } from "@/lib/cn";

/**
 * Crash — rebuilt to a full trading-floor layout: a live canvas chart with a
 * glowing curve, axis scales and a rocket riding the tip, a Manual/Auto bet
 * panel, and the session history as chips. The maths is untouched: the crash
 * point is committed server-side before lift-off, the client interpolates the
 * same growth formula between syncs, and cash-outs settle on the server clock.
 */

interface PhaseState {
  round: CrashOpenView | null;
  settled: { win: boolean; crashPoint: number; cashOut: number | null; multiplier: number; payout: number } | null;
}

const CRASH_GREEN = "#46f0a0";
const CRASH_GOLD = "#ffcb5c";
const CRASH_RED = "#ff5d6c";

export function CrashGame() {
  const [tab, setTab] = useState<"manual" | "auto">("manual");
  const [stake, setStake] = useState(100);
  const [autoCashOut, setAutoCashOut] = useState<string>("");
  const [autoRounds, setAutoRounds] = useState("10");
  const [autoState, setAutoState] = useState<{ running: boolean; left: number } | null>(null);
  const [pending, setPending] = useState(false);
  // Multiplier lives in a ref for the canvas; React only sees throttled ticks.
  const displayRef = useRef(1);
  const [display, setDisplay] = useState(1);
  const [history, setHistory] = useState<{ point: number; win: boolean | null }[]>([]);
  const storeCrash = useArenaStore((s) => s.open.crash);
  const [phase, setPhase] = useState<PhaseState>(() => ({ round: storeCrash, settled: null }));
  const raf = useRef(0);
  const lastPush = useRef(0);
  const setCrash = useArenaStore((s) => s.setCrash);
  const apply = useArenaStore((s) => s.applyResult);
  const balance = useArenaStore((s) => s.balance);
  const maxBet = useArenaStore((s) => s.maxBet);
  const autoAborted = useRef(false);
  /** Bumped on every stop/restart so a stale awaited round cannot re-arm. */
  const autoRun = useRef(0);
  const timer = useRef(0);

  const running = phase.round != null;
  const auto = autoCashOut.trim() === "" ? null : Number(autoCashOut);
  /** A usable auto cash-out target — autoplay needs one to settle its rounds. */
  const autoTarget = auto != null && Number.isFinite(auto) && auto >= 1.01 ? auto : null;
  const cap = Math.min(maxBet, balance || maxBet);

  function finish(r: Extract<OkResult, { settled?: unknown }>) {
    cancelAnimationFrame(raf.current);
    const settled = r.settled as PhaseState["settled"];
    if (!settled) return;
    displayRef.current = settled.win ? (settled.cashOut ?? settled.crashPoint) : settled.crashPoint;
    setDisplay(displayRef.current);
    setPhase({ round: null, settled });
    setCrash(null);
    setHistory((h) => [{ point: settled.crashPoint, win: settled.win }, ...h].slice(0, 18));
    blip(settled.win ? (settled.multiplier >= 10 ? "big" : "win") : "lose");
  }

  /** Drives the on-screen multiplier from wall-clock time the server set. */
  const startTicks = useCallback((startedAt: number) => {
    cancelAnimationFrame(raf.current);
    const tick = (now: number) => {
      displayRef.current = crashMultiplierAt(Date.now() - startedAt);
      if (now - lastPush.current > 60) {
        lastPush.current = now;
        setDisplay(displayRef.current);
      }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }, []);

  // Adopt a round the server still has open (page refresh, tab return).
  useEffect(() => {
    const open = phase.round;
    if (!open) return;
    void crashSyncAction({ roundId: open.roundId }).then((r: OkResult | { ok: false; error: string }) => {
      if (!r.ok) return;
      apply(r);
      if (r.settled) return finish(r);
      if (r.live) startTicks(open.startedAt);
    });
    return () => cancelAnimationFrame(raf.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase.round?.roundId]);

  // A round can reach this component after it mounted — hydrated a tick later,
  // or left open while the user was back in the lobby. Adopting it is the only
  // way to cash it out: without this it is orphaned server-side and every new
  // bet is refused with "finish your open round first".
  useEffect(() => {
    if (phase.round || !storeCrash) return;
    // Adoption is derived state arriving from the store one tick after mount.
    // Deferring the writes keeps the effect out of the render pass.
    const t = window.setTimeout(() => {
      setPhase({ round: storeCrash, settled: null });
      displayRef.current = 1;
      setDisplay(1);
      startTicks(storeCrash.startedAt);
    }, 0);
    return () => window.clearTimeout(t);
  }, [storeCrash, phase.round, startTicks]);

  // An auto cash-out settles on the server, but only when the server is asked:
  // poll the sync path until the round resolves so the target actually fires.
  const roundId = phase.round?.roundId;
  const roundAuto = phase.round?.autoCashOut ?? null;
  useEffect(() => {
    if (!roundId || roundAuto == null) return;
    let gone = false;
    const id = window.setInterval(async () => {
      if (gone) return;
      try {
        const r = await crashSyncAction({ roundId });
        if (!r.ok) return;
        apply(r);
        if (r.settled && !gone) finish(r);
      } catch {
        // transient — the next tick retries
      }
    }, 350);
    return () => {
      gone = true;
      window.clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roundId, roundAuto]);

  const liftOff = useCallback(
    async function liftOff(stakeAmount: number, target: number | null = autoTarget) {
      const r = await crashStartAction({ stake: stakeAmount, autoCashOut: target });
      if (!r.ok) {
        reportArenaError(r.error);
        // The server may still hold a round this client never adopted (a
        // reload mid-flight): sync it so the next attempt is not blocked.
        const held = useArenaStore.getState().open.crash ?? phase.round;
        if (held) void crashSyncAction({ roundId: held.roundId }).then((s) => {
          if (s.ok) apply(s);
        });
        return false;
      }
      apply(r);
      if (r.crash) {
        const open = r.crash as unknown as CrashOpenView;
        displayRef.current = 1;
        setDisplay(1);
        setPhase({ round: open, settled: null });
        setCrash(open);
        startTicks(open.startedAt);
        return true;
      }
      return false;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [autoTarget, startTicks],
  );

  const start = useCallback(
    async function start() {
      setPending(true);
      try {
        await liftOff(stake);
      } finally {
        setPending(false);
      }
    },
    [liftOff, stake],
  );

  const bail = useCallback(
    async function bail() {
      const round = phase.round;
      if (!round) return;
      setPending(true);
      try {
        const r = await crashCashOutAction({ roundId: round.roundId });
        if (!r.ok) return reportArenaError(r.error);
        apply(r);
        if (r.settled) finish(r);
      } finally {
        setPending(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [phase.round?.roundId],
  );

  // Auto mode: repeat lift-off → cash out at the target → wait for the server
  // to settle, for N rounds, abortable. It refuses to run without a target:
  // with none, the round would only end on a crash and the run would ride
  // every stake into the ground.
  const runAuto = useCallback(
    async function runAuto() {
      if (autoTarget == null) {
        reportArenaError("Auto needs an auto cash-out target — set one above 1.01× first.");
        return;
      }
      const rounds = Math.max(1, Math.min(50, Math.floor(Number(autoRounds)) || 10));
      autoAborted.current = false;
      autoRun.current += 1;
      const runId = autoRun.current;
      setAutoState({ running: true, left: rounds });
      for (let i = 0; i < rounds; i++) {
        if (autoAborted.current || autoRun.current !== runId) break;
        // Never lift a stake the wallet cannot cover.
        if (useArenaStore.getState().balance < stake) {
          reportArenaError("Auto stopped — not enough Spark left for another round.");
          break;
        }
        const ok = await liftOff(stake, autoTarget);
        if (!ok) break;
        // Ride until the server settles (auto cash-out or crash).
        const settled = await new Promise<boolean>((resolve) => {
          const check = () => {
            if (autoAborted.current || autoRun.current !== runId) return resolve(false);
            if (useArenaStore.getState().open.crash == null) return resolve(true);
            timer.current = window.setTimeout(check, 150);
          };
          check();
        });
        if (!settled) break;
        const left = rounds - i - 1;
        if (left > 0 && !autoAborted.current && autoRun.current === runId) {
          setAutoState({ running: true, left });
          await new Promise<void>((r) => {
            timer.current = window.setTimeout(r, 700);
          });
        }
      }
      setAutoState(null);
    },
    [autoRounds, autoTarget, liftOff, stake],
  );

  useEffect(() => () => {
    cancelAnimationFrame(raf.current);
    autoAborted.current = true;
    autoRun.current += 1;
    window.clearTimeout(timer.current);
  }, []);

  const canBet = !running && !pending && !(autoState?.running ?? false);

  const multTone = phase.settled && !phase.settled.win ? "dead" : display >= 10 ? "up-10" : display >= 5 ? "up-5" : display >= 2 ? "up-2" : "";

  return (
    <div className="sk-game" data-game="crash">
      {/* ── Betting rail ── */}
      <aside className="sk-sidebar">
        <SkTabs
          value={tab}
          onChange={(v) => setTab(v as "manual" | "auto")}
          options={[
            { id: "manual", label: "Manual" },
            { id: "auto", label: "Auto" },
          ]}
        />

        <SkBetAmount value={stake} onChange={setStake} disabled={!canBet} cap={cap} />

        <SkField label="Auto cash-out" readout="optional">
          <div className={cn("sk-input", !canBet && "opacity-60")}>
            <span className="grid size-5 flex-none place-items-center rounded-full bg-[var(--sk-surface3)] text-[11px] font-bold text-[var(--sk-text2)]">×</span>
            <input
              id="crash-auto"
              type="number"
              min={1.01}
              step={0.01}
              inputMode="decimal"
              placeholder="2.00"
              disabled={!canBet}
              value={autoCashOut}
              onChange={(e) => setAutoCashOut(e.target.value)}
              aria-label="Auto cash-out multiplier"
            />
          </div>
        </SkField>

        {tab === "auto" && (
          <SkField label="Rounds" readout="max 50">
            <div className={cn("sk-input", !canBet && "opacity-60")}>
              <span className="sk-coin" aria-hidden>
                ↻
              </span>
              <input
                id="crash-rounds"
                type="number"
                min={1}
                max={50}
                disabled={!canBet}
                value={autoRounds}
                onChange={(e) => setAutoRounds(e.target.value)}
                aria-label="Number of auto rounds"
              />
            </div>
          </SkField>
        )}

        {running ? (
          <>
            <SkPodium onClick={bail} disabled={pending} tone="gold">
              Cash out {formatSpark(Math.floor(stake * display))}
            </SkPodium>
            {autoState?.running && (
              <SkPodium
                onClick={() => {
                  autoAborted.current = true;
                  autoRun.current += 1;
                  window.clearTimeout(timer.current);
                  setAutoState(null);
                }}
                tone="ghost"
              >
                Stop auto ({autoState.left} left)
              </SkPodium>
            )}
          </>
        ) : tab === "auto" ? (
          autoState?.running ? (
            <SkPodium
              onClick={() => {
                autoAborted.current = true;
                autoRun.current += 1;
                window.clearTimeout(timer.current);
                setAutoState(null);
              }}
              tone="gold"
            >
              Stop auto ({autoState.left} left)
            </SkPodium>
          ) : (
            <SkPodium onClick={runAuto} disabled={!canBet || stake > cap || autoTarget == null}>
              {autoTarget == null ? "Set a cash-out target" : `Auto bet — ${autoRounds} rounds`}
            </SkPodium>
          )
        ) : (
          <SkPodium onClick={start} disabled={!canBet || stake > cap}>
            <Rocket className="mr-1.5 inline size-4" aria-hidden />
            {pending ? "Lifting off…" : `Lift off — ${formatSpark(stake)}`}
          </SkPodium>
        )}

        <SkStat label="Cash out now" value={running ? formatSpark(Math.floor(stake * display)) : "—"} tone={running ? "up" : undefined} />
        <SkStat label={`At target ${auto ? `${auto.toFixed(2)}×` : "—"}`} value={auto ? formatSpark(Math.floor(stake * auto)) : "—"} />

        <div className="sk-sidebar-foot">
          <SkStat label="Balance" value={formatSpark(balance)} />
        </div>
      </aside>

      {/* ── Chart floor ── */}
      <div className="sk-display">
        <div className="sk-history">
          <HistoryChips history={history} />
        </div>

        <div className="sk-stage">
          <div className="sk-chart">
            <CrashCanvas
              running={running}
              displayRef={displayRef}
              settled={phase.settled}
              auto={auto}
            />
            <div className={cn("sk-mult tabular", multTone)} aria-live="polite">
              {display.toFixed(2)}
              <span>×</span>
            </div>
          </div>
        </div>

        <div className="sk-controls">
          <span className={cn("sk-status", running ? "live" : phase.settled ? "crashed" : "")} style={{ position: "static" }}>
            {running ? "In flight" : phase.settled ? (phase.settled.win ? "Cashed out" : "Crashed") : "Waiting for a bet"}
          </span>
          <span className="sk-pill tabular">P(C ≥ c) = 0.97 / c</span>
        </div>
      </div>
    </div>
  );
}

/* ── History chips ─────────────────────────────────────────────────────── */

function HistoryChips({ history }: { history: { point: number; win: boolean | null }[] }) {
  return (
    <>
      <AnimatePresence initial={false}>
        {history.slice(0, 10).map((h, i) => (
          <motion.span
            key={`${i}-${h.point}`}
            layout
            initial={{ opacity: 0, scale: 0.7, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ type: "spring", stiffness: 420, damping: 30 }}
            className={cn("sk-chip tabular", h.win === false ? "text-[var(--danger)]" : h.point >= 10 ? "mega" : h.point >= 2 ? "high" : "mid")}
          >
            {h.point.toFixed(2)}×
          </motion.span>
        ))}
      </AnimatePresence>
      {history.length === 0 && <span className="sk-pill">No rounds yet</span>}
    </>
  );
}

/* ── The canvas chart ──────────────────────────────────────────────────── */

function CrashCanvas({
  running,
  displayRef,
  settled,
  auto,
}: {
  running: boolean;
  displayRef: React.MutableRefObject<number>;
  settled: PhaseState["settled"];
  auto: number | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rocketRef = useRef<HTMLDivElement>(null);
  const phaseRef = useRef<"idle" | "running" | "crashed">("idle");
  // Written in an effect (never during render) — the RAF loop reads it per frame.
  useEffect(() => {
    phaseRef.current = running ? "running" : settled ? (settled.win ? "running" : "crashed") : "idle";
  }, [running, settled]);
  const frozen = useRef<{ m: number; t: number }>({ m: 1, t: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let w = 0;
    let h = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        w = entry.contentRect.width;
        h = entry.contentRect.height;
        canvas.width = Math.max(1, Math.round(w * dpr));
        canvas.height = Math.max(1, Math.round(h * dpr));
      }
    });
    ro.observe(canvas);

    let raf = 0;
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (!w || !h) return;

      const mode = phaseRef.current;
      let m = displayRef.current;
      const elapsed = m > 1 ? (Math.log(m) / 0.1) : 0; // inverse of e^{0.1t}
      if (mode !== "running") {
        if (settled) frozen.current = { m: settled.win ? (settled.cashOut ?? settled.crashPoint) : settled.crashPoint, t: (Math.log(Math.max(settled.crashPoint, 1.0001)) / 0.1) };
        m = frozen.current.m;
      } else {
        frozen.current = { m, t: elapsed };
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const padL = 52;
      const padR = 24;
      const padT = 30;
      const padB = 34;
      const cw = w - padL - padR;
      const ch = h - padT - padB;
      if (cw <= 10 || ch <= 10) return;

      const maxT = Math.max((mode === "running" ? elapsed : frozen.current.t) + 2, 8);
      const maxM = Math.max(m * 1.3, 2);
      const tToX = (t: number) => padL + (t / maxT) * cw;
      const mToY = (v: number) => padT + ch - ((v - 1) / (maxM - 1)) * ch;

      // Grid
      ctx.strokeStyle = "rgba(190, 255, 220, 0.08)";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 6]);
      ctx.beginPath();
      for (let i = 0; i <= 5; i++) {
        const y = padT + (ch * i) / 5;
        ctx.moveTo(padL, y);
        ctx.lineTo(w - padR, y);
      }
      for (let i = 0; i <= 4; i++) {
        const x = padL + (cw * i) / 4;
        ctx.moveTo(x, padT);
        ctx.lineTo(x, h - padB);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      // Y labels
      ctx.fillStyle = "rgba(110, 133, 122, 0.9)";
      ctx.font = "600 10px ui-sans-serif, system-ui";
      ctx.textAlign = "right";
      const roundedMax = Math.round(maxM * 10) / 10;
      for (let i = 5; i >= 0; i--) {
        const v = 1 + ((roundedMax - 1) * i) / 5;
        ctx.fillText(`${v.toFixed(1)}×`, padL - 8, padT + ch - (ch * i) / 5 + 3);
      }
      // X labels
      ctx.textAlign = "center";
      const step = Math.ceil(maxT / 4);
      for (let t = step; t <= maxT; t += step) ctx.fillText(`${Math.round(t)}s`, tToX(t), h - padB + 16);

      const crashed = mode === "crashed";
      const baseColor = crashed ? CRASH_RED : m >= 10 ? CRASH_GOLD : CRASH_GREEN;

      // Curve + fill
      const tEnd = mode === "running" ? elapsed : frozen.current.t;
      const n = Math.min(220, Math.max(64, Math.floor(tEnd * 24)));
      if (tEnd > 0.05) {
        const pts: { x: number; y: number }[] = [];
        for (let i = 0; i <= n; i++) {
          const t = tEnd * (i / n);
          const v = Math.pow(Math.E, 0.1 * t);
          pts.push({ x: tToX(t), y: Math.max(padT, mToY(v)) });
        }

        // Fill under the curve
        const fill = ctx.createLinearGradient(padL, h - padB, pts[n].x, pts[n].y);
        if (crashed) {
          fill.addColorStop(0, "rgba(255, 93, 108, 0.02)");
          fill.addColorStop(0.6, "rgba(255, 93, 108, 0.16)");
          fill.addColorStop(1, "rgba(255, 93, 108, 0.4)");
        } else {
          fill.addColorStop(0, "rgba(70, 240, 160, 0.02)");
          fill.addColorStop(0.6, "rgba(70, 240, 160, 0.14)");
          fill.addColorStop(1, "rgba(70, 240, 160, 0.38)");
        }
        ctx.beginPath();
        ctx.moveTo(pts[0].x, h - padB);
        for (const p of pts) ctx.lineTo(p.x, p.y);
        ctx.lineTo(pts[n].x, h - padB);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();

        // Glow pass
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (const p of pts) ctx.lineTo(p.x, p.y);
        ctx.strokeStyle = crashed ? "rgba(255, 93, 108, 0.14)" : "rgba(70, 240, 160, 0.14)";
        ctx.lineWidth = 11;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.shadowColor = baseColor;
        ctx.shadowBlur = 12;
        ctx.stroke();
        ctx.shadowBlur = 0;

        // Crisp main line
        const lg = ctx.createLinearGradient(padL, 0, pts[n].x, 0);
        if (crashed) {
          lg.addColorStop(0, CRASH_GREEN);
          lg.addColorStop(0.7, CRASH_RED);
          lg.addColorStop(1, CRASH_RED);
        } else {
          lg.addColorStop(0, CRASH_GREEN);
          lg.addColorStop(0.6, "#7cf2c0");
          lg.addColorStop(1, "#eafff5");
        }
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (const p of pts) ctx.lineTo(p.x, p.y);
        ctx.strokeStyle = lg;
        ctx.lineWidth = 3.5;
        ctx.stroke();

        // Rocket rides the tip
        if (rocketRef.current) {
          if (mode === "running") {
            const p1 = pts[Math.max(0, n - 8)];
            const p2 = pts[n];
            const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
            rocketRef.current.style.display = "block";
            rocketRef.current.style.left = `${p2.x}px`;
            rocketRef.current.style.top = `${p2.y}px`;
            rocketRef.current.style.transform = `translate(-50%, -50%) rotate(${angle}rad)`;
            rocketRef.current.style.color = m >= 10 ? CRASH_GOLD : CRASH_GREEN;
          } else {
            rocketRef.current.style.display = "none";
          }
        }
      } else if (rocketRef.current) {
        rocketRef.current.style.display = "none";
      }

      // Auto cash-out marker line
      if (auto != null && auto < maxM && !crashed) {
        const y = mToY(auto);
        if (y > padT && y < h - padB) {
          ctx.strokeStyle = "rgba(255, 203, 92, 0.5)";
          ctx.setLineDash([5, 5]);
          ctx.beginPath();
          ctx.moveTo(padL, y);
          ctx.lineTo(w - padR, y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = "rgba(255, 203, 92, 0.9)";
          ctx.textAlign = "left";
          ctx.font = "700 10px ui-sans-serif, system-ui";
          ctx.fillText(`auto ${auto.toFixed(2)}×`, padL + 6, y - 6);
        }
      }
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [auto, displayRef, settled]);

  return (
    <div className="absolute inset-0">
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden />
      <div ref={rocketRef} style={{ display: "none", position: "absolute", pointerEvents: "none", zIndex: 10, filter: "drop-shadow(0 0 10px var(--accent-glow))" }}>
        <Rocket className="size-8 -rotate-45" aria-hidden />
      </div>
      {auto != null && running && (
        <p className="pointer-events-none absolute inset-x-0 top-[68%] text-center text-[11px] font-semibold uppercase tracking-[0.14em] text-[rgb(255_203_92/0.85)] tabular">
          auto cash-out at {auto.toFixed(2)}×
        </p>
      )}
    </div>
  );
}

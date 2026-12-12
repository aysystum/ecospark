"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Gem as GemIcon, Shuffle } from "lucide-react";
import { minesCashOutAction, minesRevealAction, minesStartAction } from "@/app/(app)/arena/actions";
import type { MinesView } from "@/lib/arena/views";
import { asView, reportArenaError, useArenaStore } from "../arenaStore";
import { blip } from "../bits";
import { formatSpark } from "@/lib/economy/format";
import { cn } from "@/lib/cn";
import { SkAutoPanel, SkBetAmount, SkField, SkPodium, SkStat, SkTabs } from "../stake/ui";
import { useAutoplay, type StepResult } from "../stake/autoplay";
import { SkMinesPlan, SkStrategy, useBetStrategy } from "../stake/strategy";

/**
 * Mines — laid out like the Stake original: a 320px betting rail on the left
 * (mode tabs, raised bet input, mines/gems selects, total-profit field, podium
 * action) and a full-bleed 5×5 board on the right. Every reveal is a server
 * action; the client only animates the result it was handed.
 */

export function MinesGame() {
  const open = useArenaStore((s) => s.open.mines);
  const pushStoreMines = useArenaStore((s) => s.setMines);
  const apply = useArenaStore((s) => s.applyResult);
  const maxBet = useArenaStore((s) => s.maxBet);
  const balance = useArenaStore((s) => s.balance);
  const [mines, setMines] = useState(3);
  const [stake, setStake] = useState(100);
  const [pending, setPending] = useState(false);
  const [revealState, setRevealState] = useState<MinesView | null>(open);
  const [flipping, setFlipping] = useState<number | null>(null);
  const [tab, setTab] = useState("manual");
  const [showPaytable, setShowPaytable] = useState(false);
  const [gemsToPick, setGemsToPick] = useState("3");
  const [autoTiles, setAutoTiles] = useState<number[]>([]);
  const [rounds, setRounds] = useState("25");
  const [stopProfit, setStopProfit] = useState("");
  const [stopLoss, setStopLoss] = useState("");
  const auto = useAutoplay();
  const strategy = useBetStrategy();
  const cap = Math.min(maxBet, balance || maxBet);
  const view = revealState ?? open;
  const active = view?.status === "active";
  const done = view != null && view.status !== "active";

  const currentMult = view?.currentMultiplier ?? 1;
  const payout = view ? Math.floor(view.stake * view.currentMultiplier) : 0;

  async function start() {
    setPending(true);
    try {
      const r = await minesStartAction({ mines, stake });
      if (!r.ok) return reportArenaError(r.error);
      apply(r);
      const v = asView<MinesView>(r.view);
      pushStoreMines(v);
      setRevealState(v);
      blip("tick");
    } finally {
      setPending(false);
    }
  }

  async function reveal(tile: number) {
    if (!view || view.status !== "active" || pending) return;
    if (view.revealed.includes(tile)) return;
    setFlipping(tile);
    setPending(true);
    try {
      const r = await minesRevealAction({ roundId: view.roundId, tile });
      if (!r.ok) return reportArenaError(r.error);
      apply(r);
      const v = asView<MinesView>(r.view);
      pushStoreMines(v);
      setRevealState(v);
      const hit = v?.hitMine != null;
      blip(hit ? "lose" : "tick");
      if (hit) window.setTimeout(() => blip("lose"), 140);
    } finally {
      setPending(false);
      window.setTimeout(() => setFlipping(null), 320);
    }
  }

  function randomPick() {
    if (!view || view.status !== "active" || pending) return;
    const hidden = Array.from({ length: 25 }, (_, i) => i).filter((i) => !view.revealed.includes(i));
    if (!hidden.length) return;
    void reveal(hidden[Math.floor(Math.random() * hidden.length)]);
  }

  async function cashOut() {
    if (!view) return;
    setPending(true);
    try {
      const r = await minesCashOutAction({ roundId: view.roundId });
      if (!r.ok) return reportArenaError(r.error);
      apply(r);
      const v = asView<MinesView>(r.view);
      pushStoreMines(v);
      setRevealState(v);
      blip("win");
    } finally {
      setPending(false);
    }
  }

  function clear() {
    pushStoreMines(null);
    setRevealState(null);
  }

  /**
   * One autoplay round: place the bet, open the tiles the user pinned (in that
   * order) or `gemsToPick` random ones, then cash out if the round survived.
   * Every call is the same server action the manual buttons use — the plan is
   * only which hidden tile to tap, and the stake is the ladder's.
   */
  async function autoRound(stakeN: number): Promise<StepResult | null> {
    const route = autoTiles.slice();
    // Only 25 − mines tiles are safe: a plan longer than that would be
    // guaranteed to hit a mine, so the route is capped like the random count.
    const safeTiles = 25 - mines;
    const gems = route.length > 0
      ? Math.min(safeTiles, route.length)
      : Math.max(1, Math.min(safeTiles, Number(gemsToPick) || 1));
    const s = await minesStartAction({ mines, stake: stakeN });
    if (!s.ok) {
      reportArenaError(s.error);
      return null;
    }
    apply(s);
    let v = asView<MinesView>(s.view);
    pushStoreMines(v);
    setRevealState(v);

    for (let i = 0; i < gems; i++) {
      if (!v || v.status !== "active") break;
      const hidden = Array.from({ length: 25 }, (_, k) => k).filter((k) => !v!.revealed.includes(k));
      if (!hidden.length) break;
      // The pinned route first, in order; a square that is already open is
      // skipped, and anything past the route falls back to a random hidden tile.
      const pinned = route.shift();
      const tile = pinned != null && hidden.includes(pinned) ? pinned : hidden[Math.floor(Math.random() * hidden.length)];
      const r = await minesRevealAction({ roundId: v.roundId, tile });
      if (!r.ok) {
        reportArenaError(r.error);
        break;
      }
      apply(r);
      v = asView<MinesView>(r.view);
      pushStoreMines(v);
      setRevealState(v);
      if (v?.hitMine != null) break;
    }

    let payout = 0;
    if (v && v.status === "active" && v.revealed.length > 0) {
      const c = await minesCashOutAction({ roundId: v.roundId });
      if (c.ok) {
        apply(c);
        const cv = asView<MinesView>(c.view);
        pushStoreMines(cv);
        setRevealState(cv);
        payout = cv?.payout ?? 0;
      }
    } else if (v && v.status === "cashed_out") {
      // The last safe tile settled the round on the server: that win is real,
      // so the ladder must see it rather than book the round as a loss.
      payout = v.payout;
    }
    return { payout, stake: stakeN };
  }

  const gemsLeft = view ? 25 - view.mineCount - view.revealed.length : 25 - mines;
  const nextMult = view?.nextMultiplier ?? null;

  return (
    <div className="sk-game" data-game="mines">
      {/* ── Betting rail ── */}
      <aside className="sk-sidebar">
        <SkTabs
          value={tab}
          onChange={(v) => {
            setTab(v);
            if (v === "manual") auto.stop(null);
          }}
          options={[
            { id: "manual", label: "Manual" },
            { id: "auto", label: "Auto" },
          ]}
        />

        <SkBetAmount value={stake} onChange={setStake} disabled={active || pending || done} cap={Math.min(maxBet, balance || maxBet)} />

        <SkField label="Mines" readout={`${25 - mines} gems`}>
          <select
            className="sk-select"
            value={mines}
            disabled={active || pending}
            aria-label="Number of mines"
            onChange={(e) => setMines(Number(e.target.value))}
          >
            {Array.from({ length: 24 }, (_, i) => i + 1).map((m) => (
              <option key={m} value={m}>
                {m} mine{m === 1 ? "" : "s"}
              </option>
            ))}
          </select>
        </SkField>

        <SkField label="Gems" hint={`${gemsLeft} safe tiles left · ${((gemsLeft / (25 - (view?.revealed.length ?? 0))) * 100).toFixed(0)}% next pick`}>
          <div className="sk-input">
            <span className="sk-coin" aria-hidden>
              ◆
            </span>
            <input value={25 - (view?.mineCount ?? mines)} readOnly aria-label="Gems on the board" />
          </div>
        </SkField>

        {tab === "auto" && !auto.running && !active && (
          <>
            <SkMinesPlan mines={mines} picks={autoTiles} setPicks={setAutoTiles} disabled={pending} />
            {autoTiles.length === 0 && (
              <SkField label="Gems to reveal" readout="auto cash-out after">
                <div className="sk-input sk-input-sm">
                  <input
                    type="number"
                    min={1}
                    max={24}
                    value={gemsToPick}
                    onChange={(e) => setGemsToPick(e.target.value)}
                    aria-label="Gems to reveal per autoplay round"
                  />
                </div>
              </SkField>
            )}
            <SkAutoPanel
              rounds={rounds}
              setRounds={setRounds}
              stopProfit={stopProfit}
              setStopProfit={setStopProfit}
              stopLoss={stopLoss}
              setStopLoss={setStopLoss}
              progress={
                auto.running
                  ? `${auto.total - auto.left} / ${auto.total} · net ${auto.net >= 0 ? "+" : ""}${Math.round(auto.net)}`
                  : (auto.stopped ?? undefined)
              }
            />
            <SkStrategy strategy={strategy} disabled={pending} next={auto.stake || undefined} />
          </>
        )}

        {active ? (
          <>
            <SkPodium onClick={cashOut} disabled={pending || !view || view.revealed.length === 0} tone="gold">
              {view.revealed.length > 0 ? `Cash out ${formatSpark(payout)}` : "Reveal a gem first"}
            </SkPodium>
            <SkPodium onClick={randomPick} disabled={pending} tone="ghost">
              <Shuffle className="mr-1.5 inline size-3.5" aria-hidden /> Random pick
            </SkPodium>
          </>
        ) : auto.running ? (
          <SkPodium tone="gold" onClick={() => auto.stop()}>
            Stop autoplay ({auto.left} left)
          </SkPodium>
        ) : done ? (
          // A finished round blocks the next bet until it is cleared, in either
          // tab — hiding this behind Manual stranded the Auto tab on "New grid".
          <SkPodium onClick={clear}>New grid</SkPodium>
        ) : tab === "auto" ? (
          <SkPodium
            disabled={pending || stake > cap}
            onClick={() =>
              void auto.start(
                {
                  rounds: Number(rounds) || 1,
                  stopProfit: stopProfit ? Number(stopProfit) : null,
                  stopLoss: stopLoss ? Number(stopLoss) : null,
                  strategy: strategy.config,
                  base: stake,
                  cap,
                },
                autoRound,
              )
            }
          >
            {pending ? "Dealing…" : `Auto bet ×${Number(rounds) || 1}`}
          </SkPodium>
        ) : (
          <SkPodium onClick={start} disabled={pending || stake > cap}>
            {pending ? "Dealing…" : `Bet — ${formatSpark(stake)}`}
          </SkPodium>
        )}

        <SkField label={`Total profit${active ? ` (${currentMult.toFixed(2)}×)` : ""}`}>
          <div className="sk-input">
            <span className="sk-coin" aria-hidden>
              ✦
            </span>
            <input
              value={active && view.revealed.length > 0 ? formatSpark(payout - view.stake) : formatSpark(0)}
              readOnly
              aria-label="Profit if you cash out now"
            />
          </div>
        </SkField>

        <div className="sk-sidebar-foot">
          <SkStat label="Gems" value={`${view?.revealed.length ?? 0}`} />
          <SkStat label="Next" value={nextMult != null ? `${nextMult.toFixed(2)}×` : "—"} />
        </div>
      </aside>

      {/* ── Board ── */}
      <div className="sk-display">
        <div className="sk-history">
          <span className={cn("sk-pill", active && "text-accent")}>
            <GemIcon className="size-3" aria-hidden />
            {view ? `${view.revealed.length} gem${view.revealed.length === 1 ? "" : "s"} · ${view.mineCount} mine${view.mineCount === 1 ? "" : "s"}` : `${25 - mines} gems · ${mines} mines`}
          </span>
          <span className="sk-pill tabular">{active ? `${currentMult.toFixed(2)}×` : "1.00×"}</span>
          {active && nextMult != null && <span className="sk-pill tabular text-accent">next {nextMult.toFixed(2)}×</span>}
          {done && (
            <span className={cn("sk-pill tabular", (view?.payout ?? 0) > 0 ? "text-accent" : "text-[var(--danger)]")}>
              {(view?.payout ?? 0) > 0 ? `cashed ${formatSpark(view?.payout ?? 0)}` : "hit a mine"}
            </span>
          )}
          <button
            type="button"
            onClick={() => setShowPaytable((s) => !s)}
            className="sk-pill ml-auto shrink-0 hover:text-text-1"
            aria-expanded={showPaytable}
          >
            Paytable
          </button>
        </div>

        {showPaytable && (
          <div className="mx-4 mt-2 grid grid-cols-2 gap-1 rounded-xl border border-[var(--sk-border)] bg-[var(--sk-surface1)] p-3 text-[11px] sm:grid-cols-3">
            {Array.from({ length: Math.min(10, 25 - mines) }, (_, i) => i + 1).map((k) => {
              const mult = (0.97 * combination(25, k)) / combination(25 - (view?.mineCount ?? mines), k);
              return (
                <div key={k} className="flex items-center justify-between gap-2 text-text-3">
                  <span>{k} gem{k === 1 ? "" : "s"}</span>
                  <span className="tabular font-semibold text-text-1">{mult.toFixed(2)}×</span>
                </div>
              );
            })}
          </div>
        )}

        <div className="sk-stage">
          <div className="sk-boardwrap">
            <div className="sk-board" role="grid" aria-label="Mines board">
              {Array.from({ length: 25 }, (_, i) => {
                const revealed = view?.revealed.includes(i) ?? false;
                const isMine = view?.mines?.includes(i) ?? false;
                const hitThis = view?.hitMine === i;
                const inFlight = flipping === i;
                // Only tiles the player actually opened (or the mines once the round is over)
                // get art — everything else must stay face down.
                const showArt = revealed || inFlight || (done && isMine);
                return (
                  <button
                    key={i}
                    type="button"
                    role="gridcell"
                    disabled={!active || pending || revealed}
                    onClick={() => reveal(i)}
                    aria-label={`Tile ${i + 1}${revealed ? (isMine ? ", mine" : ", gem") : ""}`}
                    className={cn(
                      "sk-tile",
                      showArt && "revealed",
                      revealed && !isMine && "gem",
                      (hitThis || (done && isMine)) && "mine",
                    )}
                  >
                    <AnimatePresence>
                      {showArt && (
                        <motion.span
                          className="sk-tile-art"
                          initial={{ scale: 0.3, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          transition={{ type: "spring", stiffness: 380, damping: 22 }}
                        >
                          {isMine ? <BombArt big={hitThis} /> : <GemArt />}
                        </motion.span>
                      )}
                    </AnimatePresence>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="sk-controls">
          <span className="sk-pill">
            <span className={cn("size-1.5 rounded-full", active ? "bg-accent" : "bg-text-3")} aria-hidden />
            {active ? "Round live" : done ? "Round over" : "Waiting for a bet"}
          </span>
          <span className="sk-pill tabular">RTP 97%</span>
        </div>
      </div>
    </div>
  );
}

function combination(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let out = 1;
  for (let i = 1; i <= k; i++) out = (out * (n - k + i)) / i;
  return out;
}

/* ── Art: cut gem and bomb, drawn to match the green theme ─────────────── */

function GemArt() {
  return (
    <svg viewBox="0 0 40 40" className="size-[58%] max-h-9 drop-shadow-[0_0_10px_var(--accent-glow)]" aria-hidden>
      <defs>
        <linearGradient id="gem-a" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#b8f56a" />
          <stop offset="55%" stopColor="#46f0a0" />
          <stop offset="100%" stopColor="#1ec98a" />
        </linearGradient>
        <linearGradient id="gem-b" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#eafff5" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#7cf2c0" stopOpacity="0.35" />
        </linearGradient>
      </defs>
      <path d="M20 4 L33 14 L20 36 L7 14 Z" fill="url(#gem-a)" stroke="#eafff5" strokeOpacity="0.55" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M20 4 L26 14 L20 36 L14 14 Z" fill="url(#gem-b)" opacity="0.8" />
      <path d="M7 14 L33 14" stroke="#eafff5" strokeOpacity="0.6" strokeWidth="1.1" />
      <path d="M14 14 L20 4 L26 14" fill="none" stroke="#eafff5" strokeOpacity="0.5" strokeWidth="1" />
      <circle cx="16.5" cy="12" r="1.6" fill="#ffffff" opacity="0.9" />
    </svg>
  );
}

function BombArt({ big }: { big: boolean }) {
  return (
    <svg viewBox="0 0 40 40" className={cn("max-h-9 drop-shadow-[0_0_12px_rgb(255_93_108/0.55)]", big ? "size-[64%]" : "size-[58%]")} aria-hidden>
      <defs>
        <radialGradient id="bomb-g" cx="0.35" cy="0.3" r="1">
          <stop offset="0%" stopColor="#5a6660" />
          <stop offset="55%" stopColor="#222b27" />
          <stop offset="100%" stopColor="#0c1210" />
        </radialGradient>
      </defs>
      <circle cx="19" cy="23" r="12" fill="url(#bomb-g)" stroke="#ff5d6c" strokeOpacity="0.6" strokeWidth="1.2" />
      <rect x="24.2" y="8.4" width="4.6" height="6" rx="1.4" fill="#3a4640" transform="rotate(38 26 11)" />
      <path d="M27 8 C 31 4, 35 6, 34 2" fill="none" stroke="#ffcb5c" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="34" cy="2.2" r="2" fill="#ff9a3d" />
      <circle cx="15" cy="19" r="2.6" fill="#eaf6ef" opacity="0.28" />
    </svg>
  );
}

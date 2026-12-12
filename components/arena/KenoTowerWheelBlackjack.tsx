"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { blackjackMoveAction, blackjackStartAction, kenoAction, towerCashOutAction, towerPickAction, towerStartAction, wheelAction } from "@/app/(app)/arena/actions";
import { CARD_RANK_LABELS, CARD_SUITS } from "@/lib/arena/games/cards";
import { handValue } from "@/lib/arena/games/blackjack";
import { TOWER_DIFFICULTIES, towerTable } from "@/lib/arena/games/tower";
import { kenoPaytable } from "@/lib/arena/games/keno";
import { wheelLayout } from "@/lib/arena/games/wheel";
import type { BlackjackView, TowerView } from "@/lib/arena/views";
import type { KenoResult } from "@/lib/arena/games/keno";
import { asView, reportArenaError, useArenaStore } from "./arenaStore";
import { blip } from "./bits";
import { formatSpark } from "@/lib/economy/format";
import { cn } from "@/lib/cn";
import { SkAutoPanel, SkBetAmount, SkField, SkPodium, SkStat, SkTabs } from "./stake/ui";
import { useAutoplay, type StepResult } from "./stake/autoplay";
import { SkStrategy, useBetStrategy } from "./stake/strategy";

/* ── Keno ────────────────────────────────────────────────────────────────── */

export function KenoGame() {
  const [tab, setTab] = useState("manual");
  const [picks, setPicks] = useState<number[]>([]);
  const [stake, setStake] = useState(100);
  const [pending, setPending] = useState(false);
  const [drawn, setDrawn] = useState<number[]>([]);
  const [last, setLast] = useState<(KenoResult & { stake: number }) | null>(null);
  const [rounds, setRounds] = useState("25");
  const [stopProfit, setStopProfit] = useState("");
  const [stopLoss, setStopLoss] = useState("");
  const apply = useArenaStore((s) => s.applyResult);
  const balance = useArenaStore((s) => s.balance);
  const maxBet = useArenaStore((s) => s.maxBet);
  // The rail's ceiling: the tier cap and the spendable balance, whichever is lower.
  const cap = Math.min(maxBet, balance || maxBet);
  const auto = useAutoplay();
  const strategy = useBetStrategy();
  const table = useMemo(() => kenoPaytable(picks.length || 1), [picks.length]);

  function toggle(n: number) {
    setPicks((p) => (p.includes(n) ? p.filter((x) => x !== n) : p.length >= 10 ? p : [...p, n]));
  }

  function randomPicks() {
    const pool = Array.from({ length: 40 }, (_, i) => i + 1);
    const out: number[] = [];
    while (out.length < Math.max(3, picks.length || 5)) out.push(...pool.splice(Math.floor(Math.random() * pool.length), 1));
    setPicks(out);
  }

  async function drawOnce(stakeN: number): Promise<StepResult | null> {
    if (picks.length === 0) return null;
    setPending(true);
    try {
      const r = await kenoAction({ picks, stake: stakeN });
      if (!r.ok) {
        reportArenaError(r.error);
        return null;
      }
      apply(r);
      if (!r.bet) return null;
      const d = r.bet.detail as unknown as KenoResult;
      setLast({ ...d, stake: stakeN });
      setDrawn(d.drawn);
      blip(d.multiplier >= 5 ? "big" : d.payout > stake ? "win" : "lose");
      return { payout: r.bet.payout, stake: r.bet.stake };
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="sk-game" data-game="keno">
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

        <SkBetAmount value={stake} onChange={setStake} disabled={auto.running} cap={cap} />

        <SkField label="Picks" readout={`${picks.length}/10`}>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="sk-tiny-btn" onClick={randomPicks} disabled={auto.running}>
              Random
            </button>
            <button type="button" className="sk-tiny-btn" onClick={() => setPicks([])} disabled={auto.running}>
              Clear
            </button>
          </div>
        </SkField>

        <div className="sk-card">
          <p className="sk-label mb-2">Paytable · {picks.length || 1} spot{(picks.length || 1) === 1 ? "" : "s"}</p>
          <div className="flex flex-wrap gap-1.5">
            {table.map((m, hits) =>
              m > 0 ? (
                <span key={hits} className="tabular rounded-md bg-[var(--sk-surface3)] px-1.5 py-0.5 text-[10.5px] font-bold text-[var(--sk-text2)]">
                  {hits}h · {m}×
                </span>
              ) : null,
            )}
          </div>
        </div>

        {tab === "auto" && (
          <SkAutoPanel
            rounds={rounds}
            setRounds={setRounds}
            stopProfit={stopProfit}
            setStopProfit={setStopProfit}
            stopLoss={stopLoss}
            setStopLoss={setStopLoss}
            progress={auto.running ? `${auto.total - auto.left} / ${auto.total} · net ${auto.net >= 0 ? "+" : ""}${Math.round(auto.net)}` : (auto.stopped ?? undefined)}
          />
        )}
        {tab === "auto" && <SkStrategy strategy={strategy} disabled={auto.running} next={auto.stake || undefined} />}

        {auto.running ? (
          <SkPodium tone="gold" onClick={() => auto.stop()}>
            Stop autoplay ({auto.left} left)
          </SkPodium>
        ) : (
          <SkPodium
            disabled={pending || picks.length === 0 || stake > cap}
            onClick={() =>
              tab === "auto"
                ? void auto.start(
                    {
                      rounds: Number(rounds) || 1,
                      stopProfit: stopProfit ? Number(stopProfit) : null,
                      stopLoss: stopLoss ? Number(stopLoss) : null,
                      strategy: strategy.config,
                      base: stake,
                      cap,
                    },
                    drawOnce,
                  )
                : void drawOnce(stake)
            }
          >
            {pending ? "Drawing…" : picks.length === 0 ? "Pick your spots" : tab === "auto" ? `Auto draw ×${Number(rounds) || 1}` : `Draw — ${formatSpark(stake)}`}
          </SkPodium>
        )}

        <SkStat label="Last" value={last ? `${last.hitCount}/${last.picks.length} · ${last.multiplier}×` : "—"} />
        <div className="sk-sidebar-foot">
          <SkStat label="Balance" value={formatSpark(balance)} />
        </div>
      </aside>

      <div className="sk-display">
        <div className="sk-history">
          {last ? (
            <span className={cn("sk-chip tabular", last.payout > last.stake ? "mid" : "text-[var(--danger)]")}>
              {last.hitCount} hit{last.hitCount === 1 ? "" : "s"} · {last.multiplier}×
            </span>
          ) : (
            <span className="sk-pill">Tap up to ten numbers</span>
          )}
          {picks.map((p) => (
            <span key={p} className="sk-chip tabular mid">
              {p}
            </span>
          ))}
        </div>

        <div className="sk-stage">
          <div className="sk-panel">
            <div className="sk-numbers">
              {Array.from({ length: 40 }, (_, i) => i + 1).map((n) => {
                const picked = picks.includes(n);
                const hit = drawn.includes(n);
                return (
                  <motion.button
                    key={n}
                    type="button"
                    onClick={() => toggle(n)}
                    disabled={pending || auto.running}
                    animate={hit ? { scale: [1, 1.14, 1] } : { scale: 1 }}
                    transition={{ duration: 0.24 }}
                    className={cn("sk-num", picked && "picked", hit && "hit")}
                    aria-pressed={picked}
                    aria-label={`Number ${n}${hit ? ", drawn" : ""}`}
                  >
                    {n}
                  </motion.button>
                );
              })}
            </div>
            <p className={cn("text-center text-sm", last && last.payout > last.stake ? "text-[var(--sk-primary)]" : "text-[var(--sk-text2)]")}>
              {last
                ? `${last.hitCount} hit${last.hitCount === 1 ? "" : "s"} · ${last.multiplier}× · ${last.payout > 0 ? `+${formatSpark(last.payout - last.stake)}` : formatSpark(last.payout - last.stake)}`
                : "Hypergeometric draws, paytables normalised to 97%."}
            </p>
          </div>
        </div>

        <div className="sk-controls">
          <span className="sk-pill tabular">40 numbers · 10 drawn</span>
          <span className="sk-pill tabular">RTP 97%</span>
        </div>
      </div>
    </div>
  );
}

/* ── Tower ───────────────────────────────────────────────────────────────── */

const TOWER_LABEL: Record<keyof typeof TOWER_DIFFICULTIES, string> = { easy: "3 safe of 4", medium: "2 of 3", hard: "1 of 2", expert: "1 of 3" };

export function TowerGame() {
  const open = useArenaStore((s) => s.open.tower);
  const setTower = useArenaStore((s) => s.setTower);
  const apply = useArenaStore((s) => s.applyResult);
  const balance = useArenaStore((s) => s.balance);
  const maxBet = useArenaStore((s) => s.maxBet);
  // The rail's ceiling: the tier cap and the spendable balance, whichever is lower.
  const cap = Math.min(maxBet, balance || maxBet);
  const [difficulty, setDifficulty] = useState<keyof typeof TOWER_DIFFICULTIES>("medium");
  const [stake, setStake] = useState(100);
  const [pending, setPending] = useState(false);
  const [view, setView] = useState<TowerView | null>(open);
  const v = view ?? open;
  const active = v?.status === "active";
  const tiles = TOWER_DIFFICULTIES[(v?.difficulty as keyof typeof TOWER_DIFFICULTIES) ?? difficulty].tiles;
  const rowsShown = useMemo(() => towerTable((v?.difficulty as keyof typeof TOWER_DIFFICULTIES) ?? difficulty), [v?.difficulty, difficulty]);

  async function start() {
    setPending(true);
    try {
      const r = await towerStartAction({ difficulty, stake });
      if (!r.ok) return reportArenaError(r.error);
      apply(r);
      const nv = asView<TowerView>(r.view);
      setTower(nv);
      setView(nv);
    } finally {
      setPending(false);
    }
  }

  async function pick(tile: number) {
    if (!v) return;
    setPending(true);
    try {
      const r = await towerPickAction({ roundId: v.roundId, tile });
      if (!r.ok) return reportArenaError(r.error);
      apply(r);
      const nv = asView<TowerView>(r.view);
      setTower(nv);
      setView(nv);
      blip(r.bet ? "lose" : "tick");
    } finally {
      setPending(false);
    }
  }

  async function cashOut() {
    if (!v) return;
    setPending(true);
    try {
      const r = await towerCashOutAction({ roundId: v.roundId });
      if (!r.ok) return reportArenaError(r.error);
      apply(r);
      const nv = asView<TowerView>(r.view);
      setTower(nv);
      setView(nv);
      blip("win");
    } finally {
      setPending(false);
    }
  }

  const currentRow = v?.picks.length ?? 0;
  // What cashing out now actually pays: the cleared rungs' multiplier. The
  // round's own `multiplier` is 0 until it settles, so it cannot be used here.
  const cashOutMult = currentRow > 0 ? (rowsShown[currentRow - 1]?.multiplier ?? 1) : 1;

  return (
    <div className="sk-game" data-game="tower">
      <aside className="sk-sidebar">
        <SkField label="Difficulty" readout={TOWER_LABEL[(v?.difficulty as keyof typeof TOWER_DIFFICULTIES) ?? difficulty]}>
          <select
            className="sk-select"
            value={(v?.difficulty as keyof typeof TOWER_DIFFICULTIES) ?? difficulty}
            disabled={active || pending}
            aria-label="Difficulty"
            onChange={(e) => setDifficulty(e.target.value as keyof typeof TOWER_DIFFICULTIES)}
          >
            {(Object.keys(TOWER_DIFFICULTIES) as (keyof typeof TOWER_DIFFICULTIES)[]).map((d) => (
              <option key={d} value={d}>
                {d[0].toUpperCase() + d.slice(1)} · {TOWER_LABEL[d]}
              </option>
            ))}
          </select>
        </SkField>

        <SkBetAmount value={stake} onChange={setStake} disabled={active || pending} cap={cap} />

        {active && v ? (
          <>
            <SkStat label={`Row ${currentRow + 1} pays`} value={`${(rowsShown[currentRow]?.multiplier ?? 1).toFixed(2)}×`} tone="up" />
            <SkPodium tone="gold" onClick={cashOut} disabled={pending || currentRow === 0}>
              {currentRow === 0 ? "Climb a row first" : `Cash out ${formatSpark(Math.floor(v.stake * cashOutMult))}`}
            </SkPodium>
            <p className="sk-readout px-1">Pick one tile per floor — the traps are already sealed server-side.</p>
          </>
        ) : (
          <SkPodium onClick={start} disabled={pending || stake > cap}>
            {pending ? "Setting the traps…" : `Climb — ${formatSpark(stake)}`}
          </SkPodium>
        )}

        <div className="sk-sidebar-foot">
          <SkStat label="Balance" value={formatSpark(balance)} />
        </div>
      </aside>

      <div className="sk-display">
        <div className="sk-history">
          <span className={cn("sk-pill", active && "text-accent")}>{active ? `Floor ${currentRow + 1} of 8` : "8 floors"}</span>
          <span className="sk-pill tabular">{difficulty} · {tiles} tiles</span>
          {v && v.status !== "active" && (
            <span className={cn("sk-pill tabular", v.payout > 0 ? "text-accent" : "text-[var(--danger)]")}>
              {v.payout > 0 ? `cashed ${formatSpark(v.payout)}` : "tower won"}
            </span>
          )}
        </div>

        <div className="sk-stage">
          <div className="sk-tower">
            {Array.from({ length: 8 }, (_, row) => {
              const reached = currentRow >= row;
              const picked = v?.picks[row];
              const trap = v?.traps?.[row];
              const showTraps = v != null && v.status !== "active";
              return (
                <div key={row} className={cn("sk-tower-row", active && currentRow === row && "live")}>
                  <span className="sk-tower-mult">{rowsShown[row]?.multiplier.toFixed(2)}×</span>
                  {Array.from({ length: tiles }, (_, t) => {
                    const isTrap = trap?.includes(t);
                    const isPicked = picked === t;
                    return (
                      <motion.button
                        key={t}
                        type="button"
                        disabled={!active || pending || currentRow !== row}
                        onClick={() => pick(t)}
                        animate={active && isPicked && isTrap ? { x: [0, -4, 4, -2, 2, 0] } : {}}
                        className={cn(
                          "sk-tower-tile",
                          isPicked && !isTrap && "safe",
                          isPicked && isTrap && "trap",
                          showTraps && isTrap && !isPicked && "trap",
                          !active && !reached && "opacity-50",
                        )}
                        aria-label={`Floor ${row + 1} tile ${t + 1}`}
                      >
                        <span className="grid h-full w-full place-items-center text-xs font-bold text-[var(--sk-text)]">
                          {isPicked && isTrap ? "✸" : isPicked ? "▲" : showTraps && isTrap ? "✸" : ""}
                        </span>
                      </motion.button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>

        <div className="sk-controls">
          <span className="sk-pill tabular">medium, all 8 floors · 24.86×</span>
          <span className="sk-pill tabular">RTP 97%</span>
        </div>
      </div>
    </div>
  );
}

/* ── Wheel ───────────────────────────────────────────────────────────────── */

const WHEEL_COLORS = ["#46f0a0", "#4fc3f7", "#a78bfa", "#ffcb5c", "#ff8fab", "#67e8f9", "#b8f56a", "#f7b267"];

export function WheelGame() {
  const apply = useArenaStore((s) => s.applyResult);
  const balance = useArenaStore((s) => s.balance);
  const maxBet = useArenaStore((s) => s.maxBet);
  // The rail's ceiling: the tier cap and the spendable balance, whichever is lower.
  const cap = Math.min(maxBet, balance || maxBet);
  const [segments, setSegments] = useState<10 | 20 | 50>(20);
  const [risk, setRisk] = useState<"low" | "medium" | "high">("medium");
  const [stake, setStake] = useState(100);
  const [pending, setPending] = useState(false);
  const [spinTo, setSpinTo] = useState<number | null>(null);
  const [landed, setLanded] = useState<{ segment: number; mult: number; payout: number } | null>(null);
  const [history, setHistory] = useState<number[]>([]);
  const layout = useMemo(() => wheelLayout(segments, risk), [segments, risk]);

  async function bet() {
    setPending(true);
    try {
      const r = await wheelAction({ segments, risk, stake });
      if (!r.ok) return reportArenaError(r.error);
      apply(r);
      if (!r.bet) return;
      const d = r.bet.detail as { segment: number; landingMultiplier: number };
      const result = { segment: d.segment, mult: d.landingMultiplier, payout: r.bet.payout };
      const net = r.bet.payout > r.bet.stake;
      setSpinTo(d.segment);
      setLanded(null);
      setHistory((h) => [d.segment, ...h].slice(0, 10));
      window.setTimeout(() => {
        setLanded(result);
        blip(d.landingMultiplier >= 5 ? "big" : net ? "win" : "lose");
      }, 3300);
    } finally {
      setPending(false);
    }
  }

  const anglePer = 360 / segments;
  const target = spinTo != null ? -(spinTo * anglePer) + 360 * 6 : 0;

  return (
    <div className="sk-game" data-game="wheel">
      <aside className="sk-sidebar">
        <SkBetAmount value={stake} onChange={setStake} disabled={pending} cap={cap} />

        <SkField label="Segments">
          <select className="sk-select" value={segments} disabled={pending} aria-label="Segments" onChange={(e) => setSegments(Number(e.target.value) as 10 | 20 | 50)}>
            <option value={10}>10 segments</option>
            <option value={20}>20 segments</option>
            <option value={50}>50 segments</option>
          </select>
        </SkField>

        <SkField label="Risk">
          <select className="sk-select" value={risk} disabled={pending} aria-label="Risk" onChange={(e) => setRisk(e.target.value as "low" | "medium" | "high")}>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </select>
        </SkField>

        <SkPodium onClick={bet} disabled={pending || stake > cap}>
          {pending ? "Spinning…" : `Spin — ${formatSpark(stake)}`}
        </SkPodium>

        <SkStat label="Top multiplier" value={`${Math.max(...layout)}×`} tone="up" />
        <div className="sk-sidebar-foot">
          <SkStat label="Balance" value={formatSpark(balance)} />
        </div>
      </aside>

      <div className="sk-display">
        <div className="sk-history">
          {history.length === 0 && <span className="sk-pill">No spins yet</span>}
          {history.map((s, i) => (
            <span key={`${i}-${s}`} className={cn("sk-chip tabular", (layout[s] ?? 0) >= 5 ? "mega" : (layout[s] ?? 0) >= 1 ? "mid" : "text-[var(--danger)]")}>
              {layout[s] ?? 0}×
            </span>
          ))}
        </div>

        <div className="sk-stage">
          <div className="relative">
            <svg viewBox="-56 -56 112 112" className="size-[min(64vw,400px)]">
              <g
                style={{
                  transform: `rotate(${spinTo == null ? 0 : target}deg)`,
                  transition: spinTo == null ? "none" : "transform 3.3s cubic-bezier(0.16, 1, 0.3, 1)",
                }}
              >
                {layout.map((mult, i) => {
                  const a0 = (i * anglePer - 90) * (Math.PI / 180);
                  const a1 = ((i + 1) * anglePer - 90) * (Math.PI / 180);
                  const r = 50;
                  const x0 = Math.cos(a0) * r;
                  const y0 = Math.sin(a0) * r;
                  const x1 = Math.cos(a1) * r;
                  const y1 = Math.sin(a1) * r;
                  const mid = (a0 + a1) / 2;
                  const lx = Math.cos(mid) * r * 0.66;
                  const ly = Math.sin(mid) * r * 0.66;
                  return (
                    <g key={i}>
                      <path
                        d={`M 0 0 L ${x0} ${y0} A ${r} ${r} 0 0 1 ${x1} ${y1} Z`}
                        fill={WHEEL_COLORS[i % WHEEL_COLORS.length]}
                        opacity={mult === 0 ? 0.12 : mult >= 2 ? 0.95 : 0.55}
                        stroke="#0a1612"
                        strokeWidth="0.6"
                      />
                      {segments <= 20 && (
                        <text
                          x={lx}
                          y={ly}
                          fill="#06130c"
                          textAnchor="middle"
                          dominantBaseline="middle"
                          fontSize={segments === 10 ? 7 : 5}
                          fontWeight="700"
                          transform={`rotate(${(mid * 180) / Math.PI + 90} ${lx} ${ly})`}
                        >
                          {mult}×
                        </text>
                      )}
                    </g>
                  );
                })}
                <circle r="12" fill="#0a1612" stroke="var(--sk-border-strong)" strokeWidth="1" />
                <circle r="11" fill="none" stroke="var(--sk-primary)" strokeWidth="0.5" opacity="0.6" />
              </g>
            </svg>
            <div className="absolute left-1/2 top-0 -translate-x-1/2">
              <div className="h-0 w-0 border-x-[8px] border-t-[15px] border-x-transparent border-t-[var(--sk-primary)]" style={{ filter: "drop-shadow(0 0 8px var(--accent-glow))" }} />
            </div>
          </div>
        </div>

        <div className="sk-controls">
          <span className={cn("sk-status", landed && "live")} style={{ position: "static" }}>
            {landed ? `${landed.mult}× · ${landed.payout > 0 ? `+${formatSpark(landed.payout - stake)}` : "gone"}` : pending ? "Spinning" : "Ready"}
          </span>
          <span className="sk-pill tabular">Σ P·m = 0.97</span>
        </div>
      </div>
    </div>
  );
}

/* ── Blackjack ───────────────────────────────────────────────────────────── */

export function BlackjackGame() {
  const open = useArenaStore((s) => s.open.blackjack);
  const setBlackjack = useArenaStore((s) => s.setBlackjack);
  const apply = useArenaStore((s) => s.applyResult);
  const balance = useArenaStore((s) => s.balance);
  const maxBet = useArenaStore((s) => s.maxBet);
  const cap = Math.min(maxBet, balance || maxBet);
  const [stake, setStake] = useState(100);
  const [pending, setPending] = useState(false);
  const [view, setView] = useState<BlackjackView | null>(open);
  const v = view ?? open;
  const active = v?.phase === "player";

  async function start() {
    setPending(true);
    try {
      const r = await blackjackStartAction({ stake });
      if (!r.ok) return reportArenaError(r.error);
      apply(r);
      const nv = asView<BlackjackView>(r.view);
      setBlackjack(nv);
      setView(nv);
      if (r.bet) blip(r.bet.payout > 0 ? "big" : "lose");
    } finally {
      setPending(false);
    }
  }

  async function move(action: "hit" | "stand" | "double" | "split") {
    if (!v) return;
    setPending(true);
    try {
      const r = await blackjackMoveAction({ roundId: v.roundId, action });
      if (!r.ok) return reportArenaError(r.error);
      apply(r);
      const nv = asView<BlackjackView>(r.view);
      setBlackjack(nv);
      setView(nv);
      if (r.bet) blip(r.bet.payout > 0 ? "win" : "lose");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="sk-game" data-game="blackjack">
      <aside className="sk-sidebar">
        {active && v ? (
          <>
            <SkStat label="Hand" value={`${handValue(v.hands[v.active]?.cards ?? []).total}`} />
            {v.hands[v.active]?.cards.length === 2 && (
              <SkStat label="Stake" value={formatSpark(v.hands[v.active]?.stake ?? 0)} />
            )}
            <div className="grid grid-cols-2 gap-2">
              <SkPodium onClick={() => move("hit")} disabled={pending}>
                Hit
              </SkPodium>
              <SkPodium tone="ghost" onClick={() => move("stand")} disabled={pending}>
                Stand
              </SkPodium>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                className="sk-tiny-btn"
                onClick={() => move("double")}
                disabled={pending || !v.legal.includes("double")}
              >
                Double · {formatSpark(v.hands[v.active]?.stake ?? 0)}
              </button>
              <button type="button" className="sk-tiny-btn" onClick={() => move("split")} disabled={pending || !v.legal.includes("split")}>
                Split
              </button>
            </div>
          </>
        ) : (
          <>
            <SkBetAmount value={stake} onChange={setStake} disabled={pending} cap={cap} />
            <SkPodium onClick={start} disabled={pending || stake > cap}>
              {pending ? "Dealing…" : `Deal — ${formatSpark(stake)}`}
            </SkPodium>
            <SkStat label="Rule" value="BJ pays 3:2" />
            <SkStat label="Dealer" value="Stands on all 17s" />
          </>
        )}

        <div className="sk-sidebar-foot">
          <SkStat label="Balance" value={formatSpark(balance)} />
        </div>
      </aside>

      <div className="sk-display">
        <div className="sk-history">
          <span className="sk-pill">Six decks</span>
          <span className="sk-pill">double after split</span>
          <span className="sk-pill">split to three hands</span>
          {v?.phase === "settled" && (
            <span className={cn("sk-pill tabular", v.payout > 0 ? "text-accent" : "text-[var(--danger)]")}>
              {v.payout > 0 ? `pays ${formatSpark(v.payout)}` : "house holds"}
            </span>
          )}
        </div>

        <div className="sk-stage">
          <div className="sk-panel items-center">
            {/* Dealer */}
            <div className="w-full text-center">
              <p className="sk-hand-label">
                Dealer{v && v.phase === "settled" ? ` · ${handValue(v.dealer).total}` : v && v.dealer.length ? " · shows one" : ""}
              </p>
              <div className="sk-row">
                <AnimatePresence>
                  {(v?.dealer ?? []).map((c, i) => (
                    <motion.div
                      key={`${c}-${i}`}
                      initial={{ y: -40, opacity: 0, rotate: -6 }}
                      animate={{ y: 0, opacity: 1, rotate: 0 }}
                      transition={{ type: "spring", stiffness: 360, damping: 26, delay: i * 0.05 }}
                      className={cn("sk-playcard", v?.phase === "player" && i === 1 && "back")}
                      style={{ width: 78, height: 110 }}
                    >
                      {v?.phase === "player" && i === 1 ? (
                        <span className="text-xl opacity-50">✦</span>
                      ) : (
                        <div className="text-center">
                          <p className="sk-playrank" style={{ fontSize: 28 }}>
                            {CARD_RANK_LABELS[Math.floor(c / 4)]}
                          </p>
                          <p className="sk-playsuit" style={{ fontSize: 26, color: c % 4 === 1 || c % 4 === 2 ? "#c2454f" : "#22271f" }}>
                            {CARD_SUITS[c % 4]}
                          </p>
                        </div>
                      )}
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            </div>

            <div className="my-1 h-px w-full bg-[var(--sk-border)]" />

            {/* Player */}
            <div className="flex w-full flex-wrap justify-center gap-5">
              {(v?.hands ?? []).map((h, hi) => (
                <div key={hi} className={cn("rounded-xl px-2 pb-2 pt-1", active && v?.active === hi && "ring-2 ring-[var(--sk-primary)]/60")}>
                  <p className="sk-hand-label">
                    {h.fromSplit ? `Hand ${hi + 1}` : "You"} · {handValue(h.cards).total}
                    {h.doubled ? " · doubled" : ""}
                  </p>
                  <div className="sk-row">
                    {h.cards.map((c, i) => (
                      <motion.div
                        key={`${c}-${i}`}
                        initial={{ y: 40, opacity: 0, rotate: 6 }}
                        animate={{ y: 0, opacity: 1, rotate: 0 }}
                        transition={{ type: "spring", stiffness: 360, damping: 26, delay: i * 0.05 }}
                        className="sk-playcard"
                        style={{ width: 78, height: 110 }}
                      >
                        <div className="text-center">
                          <p className="sk-playrank" style={{ fontSize: 28 }}>
                            {CARD_RANK_LABELS[Math.floor(c / 4)]}
                          </p>
                          <p className="sk-playsuit" style={{ fontSize: 26, color: c % 4 === 1 || c % 4 === 2 ? "#c2454f" : "#22271f" }}>
                            {CARD_SUITS[c % 4]}
                          </p>
                        </div>
                      </motion.div>
                    ))}
                  </div>
                  {v?.phase === "settled" && h.outcome && (
                    <p
                      className={cn(
                        "mt-2 text-center text-[10px] font-extrabold uppercase tracking-[0.14em]",
                        h.outcome === "blackjack" || h.outcome === "win" ? "text-[var(--sk-primary)]" : h.outcome === "push" ? "text-[var(--sk-text2)]" : "text-[var(--danger)]",
                      )}
                    >
                      {h.outcome}
                    </p>
                  )}
                </div>
              ))}
              {!v && (
                <p className="py-8 text-center text-sm text-[var(--sk-text2)]">Set a stake, then deal. Blackjack pays 3:2.</p>
              )}
            </div>

            {v?.phase === "settled" && (
              <div className="flex flex-col items-center gap-2">
                <p className={cn("tabular text-center font-display text-xl font-semibold", v.payout > 0 ? "text-[var(--sk-primary)]" : "text-[var(--danger)]")}>
                  {v.payout > 0 ? `The table pays ${formatSpark(v.payout)}` : "House holds."}
                </p>
                <button
                  type="button"
                  className="sk-tiny-btn px-4"
                  onClick={() => {
                    setBlackjack(null);
                    setView(null);
                  }}
                >
                  New hand
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="sk-controls">
          <span className="sk-pill">BJ 3:2</span>
          <span className="sk-pill tabular">RTP ≈ 99.5% with basic strategy</span>
        </div>
      </div>
    </div>
  );
}

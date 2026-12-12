"use client";

import { useState } from "react";
import { motion } from "motion/react";
import { diceAction, limboAction } from "@/app/(app)/arena/actions";
import { useArenaStore, reportArenaError } from "./arenaStore";
import { blip } from "./bits";
import { GAME_META } from "@/lib/arena/views";
import { formatSpark } from "@/lib/economy/format";
import { cn } from "@/lib/cn";
import { SkAutoPanel, SkBetAmount, SkField, SkPodium, SkStat, SkTabs } from "./stake/ui";
import { useAutoplay, type StepResult } from "./stake/autoplay";
import { SkStrategy, useBetStrategy } from "./stake/strategy";

/* Dice — the purest read of the 3% edge: m = 0.97 / p, painted on a track. */

const { accent } = GAME_META.dice;

export function DiceGame() {
  const [tab, setTab] = useState("manual");
  const [target, setTarget] = useState(50);
  const [direction, setDirection] = useState<"under" | "over">("under");
  const [stake, setStake] = useState(100);
  const [pending, setPending] = useState(false);
  const [roll, setRoll] = useState<number | null>(null);
  const [win, setWin] = useState<boolean | null>(null);
  const [history, setHistory] = useState<number[]>([]);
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

  const winChance = direction === "under" ? target / 100 : (99.99 - target) / 100;
  const multiplier = 0.97 / winChance;
  const payout = Math.floor(stake * multiplier);

  async function rollOnce(stakeN: number): Promise<StepResult | null> {
    setPending(true);
    try {
      const r = await diceAction({ target, direction, stake: stakeN });
      if (!r.ok) {
        reportArenaError(r.error);
        return null;
      }
      apply(r);
      if (!r.bet) return null;
      const d = r.bet.detail as { roll: number; win: boolean };
      setRoll(d.roll);
      setWin(d.win);
      setHistory((h) => [d.roll, ...h].slice(0, 12));
      blip(d.win ? (d.roll > 90 || d.roll < 10 ? "big" : "win") : "lose");
      return { payout: r.bet.payout, stake: r.bet.stake };
    } finally {
      setPending(false);
    }
  }

  function setFromMultiplier(m: number) {
    const clamped = Math.max(1.0103, Math.min(97, m));
    setTarget(direction === "under" ? Math.min(98, Math.max(1, (0.97 * 100) / clamped)) : Math.min(98, Math.max(1, 99.99 - (0.97 * 100) / clamped)));
  }

  return (
    <div className="sk-game" data-game="dice">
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

        <SkField label="Bet direction">
          <SkTabs
            value={direction}
            onChange={(v) => setDirection(v as "under" | "over")}
            options={[
              { id: "under", label: "Roll under" },
              { id: "over", label: "Roll over" },
            ]}
          />
        </SkField>

        <div className="grid grid-cols-2 gap-2">
          <SkField label="Multiplier">
            <div className="sk-input sk-input-sm">
              <input
                type="number"
                step="0.01"
                min={1.01}
                value={Number(multiplier.toFixed(4))}
                aria-label="Multiplier"
                disabled={auto.running}
                onChange={(e) => setFromMultiplier(Number(e.target.value) || 2)}
              />
              <span className="sk-readout">×</span>
            </div>
          </SkField>
          <SkField label="Win chance">
            <div className="sk-input sk-input-sm">
              <input
                type="number"
                step="0.01"
                min={1}
                max={98}
                value={Number((winChance * 100).toFixed(2))}
                aria-label="Win chance percent"
                disabled={auto.running}
                onChange={(e) => {
                  const c = Math.max(1, Math.min(98, Number(e.target.value) || 50));
                  setTarget(direction === "under" ? c : 99.99 - c);
                }}
              />
              <span className="sk-readout">%</span>
            </div>
          </SkField>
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
            disabled={pending || stake > cap}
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
                    rollOnce,
                  )
                : void rollOnce(stake)
            }
          >
            {pending ? "Rolling…" : tab === "auto" ? `Auto roll ×${Number(rounds) || 1}` : `Roll — ${formatSpark(stake)}`}
          </SkPodium>
        )}

        <SkStat label="Payout on win" value={formatSpark(payout)} />
        <SkStat label="Target" value={`${direction === "under" ? "<" : ">"} ${(direction === "under" ? target : target).toFixed(2)}`} />

        <div className="sk-sidebar-foot">
          <SkStat label="Balance" value={formatSpark(balance)} />
        </div>
      </aside>

      <div className="sk-display">
        <div className="sk-history">
          {history.length === 0 && <span className="sk-pill">No rolls yet</span>}
          {history.map((v, i) => (
            <span key={`${i}-${v}`} className={cn("sk-chip tabular", win != null && i === 0 ? (win ? "mid" : "text-[var(--danger)]") : "")}>
              {v.toFixed(2)}
            </span>
          ))}
        </div>

        <div className="sk-stage">
          <div className="sk-panel">
            <motion.div
              key={roll ?? "idle"}
              initial={{ scale: 0.9, opacity: 0.7 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: "spring", stiffness: 260, damping: 20 }}
              className={cn("sk-big", win == null ? "dim" : win ? "win" : "lose")}
            >
              {roll == null ? "00.00" : roll.toFixed(2)}
            </motion.div>

            <div>
              <div className="sk-track">
                <div
                  className="sk-track-zone"
                  style={
                    direction === "under"
                      ? { left: 0, width: `${target}%`, background: `linear-gradient(90deg, ${accent}66, ${accent})` }
                      : { right: 0, width: `${99.99 - target}%`, background: `linear-gradient(270deg, ${accent}66, ${accent})` }
                  }
                />
                {roll != null && (
                  <motion.div
                    initial={{ left: `${roll}%`, opacity: 0, y: 6 }}
                    animate={{ left: `${roll}%`, opacity: 1, y: 0 }}
                    transition={{ type: "spring", stiffness: 300, damping: 24 }}
                    className="absolute -top-9 -translate-x-1/2"
                  >
                    <span
                      className="tabular rounded-md px-1.5 py-0.5 text-[10px] font-extrabold"
                      style={{ background: win ? accent : "#ff5d6c", color: "#04170f" }}
                    >
                      {roll.toFixed(2)}
                    </span>
                  </motion.div>
                )}
                <input
                  type="range"
                  min={1}
                  max={98}
                  step={0.01}
                  value={target}
                  aria-label="Target"
                  disabled={auto.running}
                  onChange={(e) => setTarget(Number(e.target.value))}
                />
              </div>
              <div className="mt-2 flex justify-between text-[10px] font-semibold text-[var(--sk-muted)]">
                {[0, 25, 50, 75, 100].map((n) => (
                  <span key={n} className="tabular">
                    {n}
                  </span>
                ))}
              </div>
            </div>

            <p className="text-center text-xs text-[var(--sk-text2)]">
              {roll == null
                ? "Set a target, roll the 10,000-sided die."
                : win
                  ? `Cleared ${multiplier.toFixed(4)}× — +${formatSpark(payout - stake)}`
                  : "The house keeps the stake. RTP 97% holds."}
            </p>
          </div>
        </div>

        <div className="sk-controls">
          <span className="sk-pill tabular">
            {direction} {target.toFixed(2)} · {(winChance * 100).toFixed(2)}%
          </span>
          <span className="sk-pill tabular">RTP 97%</span>
        </div>
      </div>
    </div>
  );
}

/* Limbo — name any target; the server generates X = max(1, ⌊100·0.97/U⌋/100). */

export function LimboGame() {
  const [tab, setTab] = useState("manual");
  const [target, setTarget] = useState(2);
  const [stake, setStake] = useState(100);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<number | null>(null);
  const [history, setHistory] = useState<number[]>([]);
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

  const winChance = 0.97 / target;
  const payout = Math.floor(stake * target);

  function animateTo(final: number, won: boolean) {
    const from = result ?? 1;
    const t0 = performance.now();
    const dur = won ? 520 : 320;
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / dur);
      const eased = 1 - Math.pow(1 - t, 3);
      setResult(from + (final - from) * eased);
      if (t < 1) requestAnimationFrame(step);
      else setResult(final);
    };
    requestAnimationFrame(step);
  }

  async function playOnce(stakeN: number): Promise<StepResult | null> {
    setPending(true);
    try {
      const r = await limboAction({ target, stake: stakeN });
      if (!r.ok) {
        reportArenaError(r.error);
        return null;
      }
      apply(r);
      if (!r.bet) return null;
      const d = r.bet.detail as { result: number; win: boolean };
      animateTo(d.result, d.win);
      setHistory((h) => [d.result, ...h].slice(0, 12));
      blip(d.win ? (d.result >= 10 ? "big" : "win") : "lose");
      return { payout: r.bet.payout, stake: r.bet.stake };
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="sk-game" data-game="limbo">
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

        <SkField label="Target multiplier" readout={`${(winChance * 100).toFixed(2)}% to win`}>
          <div className="sk-input">
            <input
              type="number"
              min={1.01}
              max={1_000_000}
              step={0.01}
              value={target}
              aria-label="Target multiplier"
              disabled={auto.running}
              onChange={(e) => setTarget(Math.max(1.01, Math.min(1_000_000, Number(e.target.value) || 1.01)))}
            />
            <span className="sk-readout">×</span>
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {[1.5, 2, 4, 10].map((t) => (
              <button
                key={t}
                type="button"
                disabled={auto.running}
                onClick={() => setTarget(t)}
                className="sk-tiny-btn"
              >
                <span className="tabular text-[11px]">{t}×</span>
              </button>
            ))}
          </div>
        </SkField>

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
            disabled={pending || stake > cap}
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
                    playOnce,
                  )
                : void playOnce(stake)
            }
          >
            {pending ? "Generating…" : tab === "auto" ? `Auto bet ×${Number(rounds) || 1}` : `Bet — ${formatSpark(stake)}`}
          </SkPodium>
        )}

        <SkStat label="Payout on win" value={formatSpark(payout)} />
        <SkStat label="Win chance" value={`${(winChance * 100).toFixed(2)}%`} />
        <div className="sk-sidebar-foot">
          <SkStat label="Balance" value={formatSpark(balance)} />
        </div>
      </aside>

      <div className="sk-display">
        <div className="sk-history">
          {history.length === 0 && <span className="sk-pill">No rounds yet</span>}
          {history.map((v, i) => (
            <span key={`${i}-${v}`} className={cn("sk-chip tabular", v >= target ? (v >= 10 ? "mega" : "high") : "text-[var(--danger)]")}>
              {v.toFixed(2)}×
            </span>
          ))}
        </div>

        <div className="sk-stage">
          <div className="sk-panel">
            <motion.div
              key={`${result}`}
              initial={{ scale: 0.94 }}
              animate={{ scale: 1 }}
              className={cn("sk-big", result == null ? "dim" : result >= target ? "win" : "lose")}
            >
              {(result ?? 1).toFixed(2)}
              <span>×</span>
            </motion.div>
            <p className="text-center text-xs text-[var(--sk-text2)]">
              {result == null
                ? "Name a target. Every target returns 97%."
                : result >= target
                  ? `Cleared ${target}× — paid ${formatSpark(payout)}`
                  : `Under ${target}× — the stake is gone`}
            </p>
          </div>
        </div>

        <div className="sk-controls">
          <span className="sk-pill tabular">
            target {target}× · {(winChance * 100).toFixed(2)}%
          </span>
          <span className="sk-pill tabular">U &gt; 0.97 lands 1.00× · RTP 97%</span>
        </div>
      </div>
    </div>
  );
}

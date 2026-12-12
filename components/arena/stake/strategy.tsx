"use client";

import { useState } from "react";
import { STRATEGIES, normaliseConfig, type StrategyConfig, type StrategyId } from "@/lib/arena/strategy";
import { cn } from "@/lib/cn";
import { SkField } from "./ui";

/**
 * Stake ladders for autoplay. The hook holds the inputs; `SkStrategy` renders
 * them inside a betting rail. The maths lives in `lib/arena/strategy` so the
 * same ladder can be unit-tested without a browser.
 */

export function useBetStrategy() {
  const [id, setId] = useState<StrategyId>("flat");
  const [factor, setFactor] = useState("2");
  const [steps, setSteps] = useState("6");
  const [percent, setPercent] = useState("25");
  const config: StrategyConfig = normaliseConfig({
    id,
    factor: Number(factor),
    maxSteps: Number(steps),
    percent: Number(percent),
  });
  return { id, setId, factor, setFactor, steps, setSteps, percent, setPercent, config };
}

export type BetStrategy = ReturnType<typeof useBetStrategy>;

export function SkStrategy({ strategy, disabled, next }: { strategy: BetStrategy; disabled?: boolean; next?: number }) {
  const { id, setId, factor, setFactor, steps, setSteps, percent, setPercent } = strategy;
  const needsFactor = id === "martingale" || id === "paroli";
  return (
    <div className="sk-group">
      <SkField
        label="On win / loss"
        readout={next != null ? `next ${Math.round(next)}` : "stake ladder"}
      >
        <div className="sk-chips" role="radiogroup" aria-label="Autoplay stake strategy">
          {STRATEGIES.map((s) => (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={id === s.id}
              disabled={disabled}
              onClick={() => setId(s.id)}
              title={s.blurb}
              className={cn("sk-chip-btn", id === s.id && "on")}
            >
              {s.label}
            </button>
          ))}
        </div>
      </SkField>

      {needsFactor && (
        <div className="grid grid-cols-2 gap-2">
          <SkField label="Multiply by">
            <div className="sk-input sk-input-sm">
              <input
                type="number"
                min={1.1}
                max={10}
                step={0.1}
                value={factor}
                disabled={disabled}
                aria-label="Strategy multiplier"
                onChange={(e) => setFactor(e.target.value)}
              />
              <span className="sk-readout">×</span>
            </div>
          </SkField>
          <SkField label="Steps before reset">
            <div className="sk-input sk-input-sm">
              <input
                type="number"
                min={1}
                max={20}
                value={steps}
                disabled={disabled}
                aria-label="Steps before the ladder resets"
                onChange={(e) => setSteps(e.target.value)}
              />
            </div>
          </SkField>
        </div>
      )}

      {id === "percent" && (
        <SkField label="Step size">
          <div className="sk-input sk-input-sm">
            <input
              type="number"
              min={1}
              max={500}
              value={percent}
              disabled={disabled}
              aria-label="Percentage step"
              onChange={(e) => setPercent(e.target.value)}
            />
            <span className="sk-readout">%</span>
          </div>
        </SkField>
      )}

      <p className="text-[11px] leading-snug text-text-3">
        {STRATEGIES.find((s) => s.id === id)?.blurb} Every stake is clamped to your tier cap, so a ladder can never post a bet the table refuses.
      </p>
    </div>
  );
}

/** A 5×5 tile planner for Mines autoplay: the exact squares the robot opens,
 *  in order. Empty means random play. */
export function SkMinesPlan({
  mines,
  picks,
  setPicks,
  disabled,
}: {
  mines: number;
  picks: number[];
  setPicks: (v: number[]) => void;
  disabled?: boolean;
}) {
  const toggle = (i: number) => {
    if (disabled) return;
    // 25 tiles minus the mines are safe; pinning more than that is impossible.
    const maxPicks = 25 - mines;
    setPicks(picks.includes(i) ? picks.filter((p) => p !== i) : picks.length >= maxPicks ? picks : [...picks, i]);
  };
  return (
    <SkField
      label="Tiles to open"
      readout={picks.length ? `${picks.length} picked · in order` : "random"}
      hint={picks.length ? "The robot opens these squares in the order you tapped them, then cashes out." : "Tap squares to pin the robot's route — or leave empty for random picks."}
    >
      <div className="sk-plan" role="group" aria-label="Autoplay tile plan">
        {Array.from({ length: 25 }, (_, i) => {
          const order = picks.indexOf(i);
          return (
            <button
              key={i}
              type="button"
              disabled={disabled}
              aria-pressed={order >= 0}
              aria-label={`Tile ${i + 1}${order >= 0 ? `, pick ${order + 1}` : ""}`}
              onClick={() => toggle(i)}
              className={cn("sk-plan-tile", order >= 0 && "on")}
            >
              {order >= 0 ? order + 1 : ""}
            </button>
          );
        })}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          className="sk-tiny-btn"
          disabled={disabled}
          onClick={() => {
            const pool = Array.from({ length: 25 }, (_, i) => i);
            const count = picks.length || Math.max(1, Math.min(25 - mines, 3));
            const out: number[] = [];
            while (out.length < count) out.push(...pool.splice(Math.floor(Math.random() * pool.length), 1));
            setPicks(out);
          }}
        >
          Random route
        </button>
        <button type="button" className="sk-tiny-btn" disabled={disabled} onClick={() => setPicks([])}>
          Clear
        </button>
      </div>
    </SkField>
  );
}

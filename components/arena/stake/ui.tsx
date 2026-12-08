"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * The Stake-style control kit the three arena tables share: a 320px betting
 * rail with raised 3D inputs, a podium action button and podium chips. Pure
 * presentation — every game owns its own state and server calls.
 */

export function SkTabs({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { id: string; label: string; disabled?: boolean }[];
}) {
  return (
    <div className="sk-tabs" role="tablist">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={value === o.id}
          disabled={o.disabled}
          onClick={() => onChange(o.id)}
          className="sk-tab"
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function SkField({
  label,
  readout,
  children,
  hint,
}: {
  label: string;
  readout?: ReactNode;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <div className="sk-group">
      <div className="sk-group-head">
        <label className="sk-label">{label}</label>
        {readout != null && <span className="sk-readout">{readout}</span>}
      </div>
      {children}
      {hint && <p className="text-[11px] leading-snug text-text-3">{hint}</p>}
    </div>
  );
}

export function SkBetAmount({
  value,
  onChange,
  disabled,
  min = 10,
  step = 10,
  cap,
}: {
  value: number;
  onChange: (v: number) => void;
  disabled?: boolean;
  min?: number;
  step?: number;
  cap: number;
}) {
  const set = (v: number) => onChange(Math.max(min, Math.min(cap, Math.round(v))));
  return (
    <SkField label="Bet amount" readout={`${value.toLocaleString()} spark`}>
      <div className="sk-inputrow">
        <div className={cn("sk-input", disabled && "opacity-60")}>
          <span className="sk-coin" aria-hidden>
            ✦
          </span>
          <input
            type="number"
            inputMode="numeric"
            value={value}
            min={min}
            max={cap}
            step={step}
            disabled={disabled}
            aria-label="Bet amount in Spark"
            onChange={(e) => set(Number(e.target.value))}
          />
        </div>
        <div className="sk-quick">
          <button type="button" disabled={disabled} onClick={() => set(value / 2)} aria-label="Halve bet">
            ½
          </button>
          <button type="button" disabled={disabled} onClick={() => set(value * 2)} aria-label="Double bet">
            2×
          </button>
        </div>
      </div>
    </SkField>
  );
}

export function SkPodium({
  children,
  onClick,
  disabled,
  tone = "primary",
  className,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  tone?: "primary" | "gold" | "ghost";
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn("sk-btn", tone === "gold" && "gold", tone === "ghost" && "ghost", className)}
    >
      {children}
    </button>
  );
}

export function SkSwitch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn("sk-switch", checked && "on")}
    >
      <span className="sk-switch-knob" aria-hidden />
    </button>
  );
}

/**
 * The autoplay config block: bet count, profit target and loss limit. Purely
 * inputs — the game supplies the sequencing through `useAutoplay`.
 */
export function SkAutoPanel({
  rounds,
  setRounds,
  stopProfit,
  setStopProfit,
  stopLoss,
  setStopLoss,
  progress,
  hint,
}: {
  rounds: string;
  setRounds: (v: string) => void;
  stopProfit: string;
  setStopProfit: (v: string) => void;
  stopLoss: string;
  setStopLoss: (v: string) => void;
  progress?: string;
  hint?: string;
}) {
  return (
    <div className="sk-auto">
      <SkField label="Number of bets" readout="max 500">
        <div className="sk-input">
          <span className="sk-coin" aria-hidden>
            ↻
          </span>
          <input
            type="number"
            min={1}
            max={500}
            inputMode="numeric"
            value={rounds}
            onChange={(e) => setRounds(e.target.value)}
            aria-label="Number of autoplay bets"
          />
        </div>
      </SkField>
      <div className="grid grid-cols-2 gap-2">
        <SkField label="Stop on profit">
          <div className="sk-input sk-input-sm">
            <input
              type="number"
              min={0}
              placeholder="—"
              inputMode="numeric"
              value={stopProfit}
              onChange={(e) => setStopProfit(e.target.value)}
              aria-label="Stop autoplay at this profit"
            />
          </div>
        </SkField>
        <SkField label="Stop on loss">
          <div className="sk-input sk-input-sm">
            <input
              type="number"
              min={0}
              placeholder="—"
              inputMode="numeric"
              value={stopLoss}
              onChange={(e) => setStopLoss(e.target.value)}
              aria-label="Stop autoplay at this loss"
            />
          </div>
        </SkField>
      </div>
      {(progress || hint) && <p className="sk-readout px-0.5">{progress ?? hint}</p>}
    </div>
  );
}

export function SkStat({ label, value, tone }: { label: string; value: ReactNode; tone?: "up" | "down" }) {
  return (
    <div className="sk-card flex items-center justify-between gap-3">
      <span className="sk-label">{label}</span>
      <span
        className={cn(
          "tabular text-sm font-bold",
          tone === "up" && "text-accent",
          tone === "down" && "text-[var(--danger)]",
        )}
      >
        {value}
      </span>
    </div>
  );
}

export function SkFeed({ rows }: { rows: { key: string; game: string; detail: string; amount: number }[] }) {
  if (!rows.length) {
    return <p className="px-1 py-2 text-[11px] leading-relaxed text-text-3">No bets yet — this feed fills as you play.</p>;
  }
  return (
    <div className="sk-feed">
      {rows.map((r) => (
        <div key={r.key} className="sk-feed-row">
          <span className="g">{r.game}</span>
          <span className="d">{r.detail}</span>
          <span className={cn("p", r.amount < 0 && "neg")}>
            {r.amount > 0 ? "+" : ""}
            {r.amount.toLocaleString()}
          </span>
        </div>
      ))}
    </div>
  );
}

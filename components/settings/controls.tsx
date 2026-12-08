"use client";

import { useId, type ReactNode } from "react";
import { Check, Info, Lock, ShieldAlert, TriangleAlert, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/cn";

/**
 * Form primitives shared by every Settings section. Native inputs underneath
 * (radio groups, switches as buttons with role="switch") so keyboard and
 * screen-reader behaviour comes for free; the visuals follow the panel/glass
 * material language of the rest of the app.
 */

/* ── Section scaffolding ────────────────────────────────────────────────── */

export function SectionHeader({ icon: Icon, title, description, id }: { icon: LucideIcon; title: string; description: string; id: string }) {
  return (
    <div className="flex items-start gap-4">
      <span className="relative grid size-12 shrink-0 place-items-center rounded-2xl border border-line-strong bg-ink-2 text-accent shadow-[0_0_40px_-12px_var(--accent-glow)]">
        <Icon className="size-6" aria-hidden />
      </span>
      <div className="min-w-0">
        <h2 id={id} className="font-display text-2xl font-semibold tracking-tight md:text-[1.75rem]">
          {title}
        </h2>
        <p className="mt-1 max-w-2xl text-sm leading-relaxed text-text-2">{description}</p>
      </div>
    </div>
  );
}

export function Card({
  title,
  description,
  aside,
  tone,
  className,
  children,
}: {
  title?: ReactNode;
  description?: ReactNode;
  aside?: ReactNode;
  tone?: "danger" | "spark";
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={title ? id : undefined}
      className={cn(
        "panel relative overflow-hidden rounded-[var(--radius-xl)] p-5 md:p-6",
        tone === "danger" && "border-danger/25",
        tone === "spark" && "border-spark/20",
        className,
      )}
    >
      {tone === "danger" && <div aria-hidden className="pointer-events-none absolute -right-16 -top-20 size-56 rounded-full bg-danger/10 blur-3xl" />}
      {tone === "spark" && <div aria-hidden className="pointer-events-none absolute -right-16 -top-20 size-56 rounded-full bg-spark/10 blur-3xl" />}
      {title && (
        <div className="relative flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 id={id} className="font-display text-lg font-semibold tracking-tight">
              {title}
            </h3>
            {description && <div className="mt-1 max-w-2xl text-sm leading-relaxed text-text-2">{description}</div>}
          </div>
          {aside}
        </div>
      )}
      <div className={cn("relative", title && "mt-5")}>{children}</div>
    </section>
  );
}

/** A labelled row with its control on the right; wraps under the label on narrow screens. */
export function SettingRow({
  title,
  description,
  control,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  control: (ids: { labelId: string; descId: string | undefined }) => ReactNode;
  className?: string;
}) {
  const uid = useId();
  const labelId = `${uid}-l`;
  const descId = description ? `${uid}-d` : undefined;
  return (
    <div className={cn("flex items-start justify-between gap-4 py-4 first:pt-0 last:pb-0", className)}>
      <div className="min-w-0">
        <p id={labelId} className="text-[0.9375rem] font-medium text-text-1">
          {title}
        </p>
        {description && (
          <div id={descId} className="mt-0.5 text-sm leading-relaxed text-text-3">
            {description}
          </div>
        )}
      </div>
      <div className="shrink-0 pt-0.5">{control({ labelId, descId })}</div>
    </div>
  );
}

/* ── Switch ─────────────────────────────────────────────────────────────── */

export function Switch({
  checked,
  onCheckedChange,
  disabled,
  locked,
  label,
  labelledBy,
  describedBy,
  size = "md",
}: {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  disabled?: boolean;
  /** Permanently on (for example, security notices). Rendered with a lock, not as a dimmed control. */
  locked?: boolean;
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  size?: "sm" | "md";
}) {
  const sm = size === "sm";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-labelledby={label ? undefined : labelledBy}
      aria-describedby={describedBy}
      aria-disabled={locked || undefined}
      disabled={disabled}
      onClick={() => {
        if (!locked) onCheckedChange(!checked);
      }}
      className={cn(
        "relative inline-flex shrink-0 items-center rounded-full border transition-[background-color,border-color,box-shadow] duration-300 ease-[var(--ease-spring)]",
        "disabled:cursor-not-allowed disabled:opacity-45",
        sm ? "h-6 w-10" : "h-7 w-12",
        checked
          ? "border-transparent bg-accent shadow-[inset_0_1px_0_rgb(255_255_255/0.35),0_0_18px_-4px_var(--accent-glow)]"
          : "border-line-strong bg-white/[0.06] hover:bg-white/[0.09]",
        locked && "cursor-default opacity-80",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "absolute left-0.5 grid place-items-center rounded-full bg-white shadow-[0_2px_6px_rgb(0_0_0/0.45)] transition-transform duration-300 ease-[var(--ease-spring)]",
          sm ? "size-[18px]" : "size-[22px]",
          checked ? (sm ? "translate-x-4" : "translate-x-5") : "translate-x-0",
        )}
      >
        {locked ? (
          <Lock className={cn("text-accent-ink", sm ? "size-2.5" : "size-3")} />
        ) : checked ? (
          <Check className={cn("text-accent-ink", sm ? "size-2.5" : "size-3")} strokeWidth={3} />
        ) : null}
      </span>
    </button>
  );
}

/* ── Radio cards ────────────────────────────────────────────────────────── */

export interface ChoiceOption<T extends string | number> {
  value: T;
  title: ReactNode;
  body?: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
  disabled?: boolean;
}

export function ChoiceCards<T extends string | number>({
  name,
  legend,
  value,
  options,
  onChange,
  className,
  tone = "accent",
}: {
  name: string;
  legend: string;
  value: T | null;
  options: ChoiceOption<T>[];
  onChange: (v: T) => void;
  className?: string;
  tone?: "accent" | "danger";
}) {
  return (
    <fieldset>
      <legend className="sr-only">{legend}</legend>
      <div className={cn("grid gap-2.5", className)}>
        {options.map((o) => {
          const checked = value === o.value;
          return (
            <label
              key={String(o.value)}
              className={cn(
                "group relative flex cursor-pointer items-start gap-3 rounded-2xl border p-4 transition-[border-color,background-color,transform] duration-300 ease-[var(--ease-spring)]",
                "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent",
                checked
                  ? tone === "danger"
                    ? "border-danger/55 bg-danger/[0.08]"
                    : "border-accent/55 bg-accent/[0.07] shadow-[0_0_0_1px_color-mix(in_oklab,var(--accent)_18%,transparent),0_12px_30px_-18px_var(--accent-glow)]"
                  : "border-line bg-white/[0.015] hover:border-line-strong hover:bg-white/[0.03]",
                o.disabled && "cursor-not-allowed opacity-50 hover:border-line hover:bg-white/[0.015]",
              )}
            >
              <input
                type="radio"
                name={name}
                value={String(o.value)}
                checked={checked}
                disabled={o.disabled}
                onChange={() => onChange(o.value)}
                className="sr-only"
              />
              {o.icon && (
                <span
                  className={cn(
                    "grid size-10 shrink-0 place-items-center rounded-xl border transition-colors",
                    checked ? (tone === "danger" ? "border-danger/30 bg-danger/10 text-danger" : "border-accent/30 bg-accent/10 text-accent") : "border-line bg-ink-2 text-text-2",
                  )}
                >
                  {o.icon}
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-[0.9375rem] font-medium text-text-1">{o.title}</span>
                  {o.badge}
                </span>
                {o.body && <span className="mt-0.5 block text-sm leading-relaxed text-text-3">{o.body}</span>}
              </span>
              <span
                aria-hidden
                className={cn(
                  "mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border transition-colors",
                  checked ? (tone === "danger" ? "border-danger bg-danger" : "border-accent bg-accent") : "border-line-strong",
                )}
              >
                {checked && <span className="size-2 rounded-full bg-ink-0" />}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/* ── Segmented radio ────────────────────────────────────────────────────── */

export function Segmented<T extends string | number>({
  name,
  legend,
  value,
  options,
  onChange,
  className,
}: {
  name: string;
  legend: string;
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <fieldset className={className}>
      <legend className="sr-only">{legend}</legend>
      <div className="inline-flex flex-wrap gap-1 rounded-2xl border border-line bg-ink-1/70 p-1">
        {options.map((o) => {
          const checked = value === o.value;
          return (
            <label
              key={String(o.value)}
              className={cn(
                "relative cursor-pointer rounded-xl px-3.5 py-2 text-sm font-medium transition-[background-color,color,box-shadow] duration-300",
                "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-accent",
                checked ? "bg-white/[0.09] text-text-1 shadow-[inset_0_0_0_1px_var(--line-strong)]" : "text-text-3 hover:text-text-1",
              )}
            >
              <input type="radio" name={name} value={String(o.value)} checked={checked} onChange={() => onChange(o.value)} className="sr-only" />
              {o.label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/* ── Text area with a live count ────────────────────────────────────────── */

export function TextArea({
  id,
  label,
  value,
  onChange,
  max,
  rows = 4,
  placeholder,
  error,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  max: number;
  rows?: number;
  placeholder?: string;
  error?: string;
  hint?: ReactNode;
}) {
  const left = max - value.length;
  const msgId = `${id}-msg`;
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-[0.8125rem] font-medium text-text-2">
          {label}
        </label>
        <span className={cn("text-xs tabular", left < 0 ? "text-danger" : left < 30 ? "text-warn" : "text-text-3")} aria-hidden>
          {value.length}/{max}
        </span>
      </div>
      <textarea
        id={id}
        name={id}
        rows={rows}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={msgId}
        className={cn(
          "block w-full resize-y rounded-[var(--radius-md)] border bg-ink-1/70 px-3.5 py-3 text-[0.95rem] leading-relaxed text-text-1 outline-none transition-[border-color,box-shadow] duration-300 placeholder:text-text-3/70",
          error
            ? "border-danger/60 shadow-[0_0_0_4px_rgb(255_93_108/0.1)]"
            : "border-line focus:border-accent/60 focus:shadow-[0_0_0_4px_color-mix(in_oklab,var(--accent)_14%,transparent)]",
        )}
      />
      <div id={msgId} aria-live="polite" className={cn("min-h-[1.125rem] text-xs leading-snug", error ? "text-danger" : "text-text-3")}>
        {error ?? (left < 0 ? `${-left} characters over the limit.` : hint)}
      </div>
    </div>
  );
}

/* ── Callouts ───────────────────────────────────────────────────────────── */

const NOTE_ICON = { info: Info, warn: TriangleAlert, danger: ShieldAlert, private: Lock } as const;

export function Note({ tone = "info", title, children, className }: { tone?: keyof typeof NOTE_ICON; title?: ReactNode; children: ReactNode; className?: string }) {
  const Icon = NOTE_ICON[tone];
  return (
    <div
      className={cn(
        "flex gap-3 rounded-2xl border p-3.5 text-sm leading-relaxed",
        tone === "info" && "border-info/20 bg-info/[0.06] text-text-2",
        tone === "private" && "border-accent/20 bg-accent/[0.05] text-text-2",
        tone === "warn" && "border-warn/25 bg-warn/[0.07] text-text-2",
        tone === "danger" && "border-danger/25 bg-danger/[0.07] text-text-2",
        className,
      )}
    >
      <Icon
        className={cn(
          "mt-0.5 size-4 shrink-0",
          tone === "info" && "text-info",
          tone === "private" && "text-accent",
          tone === "warn" && "text-warn",
          tone === "danger" && "text-danger",
        )}
        aria-hidden
      />
      <div className="min-w-0">
        {title && <p className="font-medium text-text-1">{title}</p>}
        <div className={title ? "mt-0.5" : undefined}>{children}</div>
      </div>
    </div>
  );
}

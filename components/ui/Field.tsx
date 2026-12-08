import { cn } from "@/lib/cn";
import type { InputHTMLAttributes, ReactNode } from "react";

export type FieldStatus = "idle" | "checking" | "valid" | "invalid" | "warning";

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: ReactNode;
  message?: ReactNode;
  status?: FieldStatus;
  adornment?: ReactNode;
  /** Rendered between the input and its message, e.g. a strength meter. */
  below?: ReactNode;
}

const ring: Record<FieldStatus, string> = {
  idle: "border-line focus-within:border-accent/60 focus-within:shadow-[0_0_0_4px_color-mix(in_oklab,var(--accent)_14%,transparent)]",
  checking: "border-line-strong",
  valid: "border-accent/50 shadow-[0_0_0_4px_color-mix(in_oklab,var(--accent)_10%,transparent)]",
  invalid: "border-danger/60 shadow-[0_0_0_4px_rgb(255_93_108/0.1)]",
  warning: "border-warn/50",
};

const tone: Record<FieldStatus, string> = {
  idle: "text-text-3",
  checking: "text-text-3",
  valid: "text-accent",
  invalid: "text-danger",
  warning: "text-warn",
};

export function Field({ label, hint, message, status = "idle", adornment, below, id, className, ...input }: FieldProps) {
  const fieldId = id ?? `f-${input.name}`;
  const msgId = `${fieldId}-msg`;
  return (
    <div className={cn("group/field space-y-1.5", className)}>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={fieldId} className="text-[0.8125rem] font-medium text-text-2">
          {label}
        </label>
        {hint && <span className="text-xs text-text-3">{hint}</span>}
      </div>
      <div
        className={cn(
          "flex h-12 items-center gap-2 rounded-[var(--radius-md)] border bg-ink-1/70 px-3.5 transition-[border-color,box-shadow] duration-300",
          ring[status],
        )}
      >
        <input
          id={fieldId}
          aria-invalid={status === "invalid" || undefined}
          aria-describedby={message ? msgId : undefined}
          className="h-full min-w-0 flex-1 bg-transparent text-[0.95rem] text-text-1 outline-none placeholder:text-text-3/70 read-only:text-text-2 disabled:opacity-60"
          {...input}
        />
        {adornment}
      </div>
      {below}
      <div id={msgId} aria-live="polite" className={cn("min-h-[1.125rem] text-xs leading-snug", tone[status])}>
        {message}
      </div>
    </div>
  );
}

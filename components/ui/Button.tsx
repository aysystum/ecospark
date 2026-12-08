import { Slot } from "./Slot";
import { cn } from "@/lib/cn";
import type { ButtonHTMLAttributes, ReactNode } from "react";

type Variant = "primary" | "spark" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";

const base =
  "group/btn relative inline-flex select-none items-center justify-center gap-2 overflow-hidden whitespace-nowrap font-medium " +
  "transition-[transform,box-shadow,background-color,border-color,color,opacity] duration-300 ease-[var(--ease-spring)] " +
  "active:scale-[0.97] active:duration-100 disabled:pointer-events-none disabled:opacity-45 " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const variants: Record<Variant, string> = {
  primary:
    "text-accent-ink bg-[linear-gradient(180deg,color-mix(in_oklab,var(--accent-2)_55%,var(--accent)),var(--accent))] " +
    "shadow-[inset_0_1px_0_rgb(255_255_255/0.45),inset_0_-2px_0_rgb(0_0_0/0.18),0_10px_30px_-10px_var(--accent-glow)] " +
    "hover:shadow-[inset_0_1px_0_rgb(255_255_255/0.5),inset_0_-2px_0_rgb(0_0_0/0.18),0_14px_40px_-8px_var(--accent-glow)] hover:-translate-y-px",
  spark:
    "text-[#2a1600] bg-[linear-gradient(180deg,#ffe3a1,var(--spark)_55%,var(--spark-2))] " +
    "shadow-[inset_0_1px_0_rgb(255_255_255/0.55),inset_0_-2px_0_rgb(0_0_0/0.15),0_10px_30px_-10px_var(--spark-glow)] hover:-translate-y-px",
  secondary:
    "glass text-text-1 hover:border-line-strong hover:bg-white/[0.06] hover:-translate-y-px",
  ghost: "text-text-2 hover:text-text-1 hover:bg-white/[0.05]",
  danger:
    "text-white bg-[linear-gradient(180deg,#ff7d89,var(--danger))] shadow-[inset_0_1px_0_rgb(255_255_255/0.35),0_10px_30px_-12px_rgb(255_93_108/0.6)]",
};

const sizes: Record<Size, string> = {
  sm: "h-8 rounded-[var(--radius-sm)] px-3 text-[0.8125rem]",
  md: "h-10 rounded-[var(--radius-md)] px-4 text-sm",
  lg: "h-12 rounded-[var(--radius-md)] px-6 text-[0.95rem]",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  asChild?: boolean;
  loading?: boolean;
  children?: ReactNode;
}

export function Button({ variant = "primary", size = "md", asChild, loading, className, children, disabled, ...rest }: ButtonProps) {
  const classes = cn(base, variants[variant], sizes[size], className);
  // asChild hands styling to a single child (usually a <Link>); decorations
  // would break the one-child contract, so links get the material without them.
  if (asChild) return <Slot className={classes}>{children}</Slot>;
  const sheen = variant === "primary" || variant === "spark";
  return (
    <button className={classes} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {sheen && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 -translate-x-full bg-[linear-gradient(105deg,transparent_35%,rgb(255_255_255/0.45)_50%,transparent_65%)] transition-transform duration-700 ease-[var(--ease-out-expo)] group-hover/btn:translate-x-full"
        />
      )}
      {loading && <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent" />}
      <span className="relative inline-flex items-center gap-2">{children}</span>
    </button>
  );
}

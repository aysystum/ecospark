import { cn } from "@/lib/cn";

/**
 * EcoSpark mark: a seed-leaf whose midrib ends in a four-point spark —
 * the core loop (act → earn) as a single glyph. Original artwork.
 */
export function LogoMark({ className, title = "EcoSpark" }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn("size-8", className)} role="img" aria-label={title}>
      <defs>
        <linearGradient id="es-leaf" x1="6" y1="28" x2="26" y2="4" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="var(--accent)" stopOpacity="0.95" />
          <stop offset="1" stopColor="var(--accent-2)" />
        </linearGradient>
        <radialGradient id="es-spark" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#fff8e0" />
          <stop offset="0.5" stopColor="var(--spark)" />
          <stop offset="1" stopColor="var(--spark-2)" />
        </radialGradient>
      </defs>
      <path d="M6.5 27.5C5 18 9.5 8.5 22.5 6.2c.9 11.8-5.2 20.6-16 21.3Z" fill="url(#es-leaf)" />
      <path d="M7.4 26.4C11 20.5 15 15.6 20.4 10.4" stroke="var(--accent-ink)" strokeOpacity="0.55" strokeWidth="1.3" strokeLinecap="round" fill="none" />
      <path d="M25 2.5l1.1 3.4 3.4 1.1-3.4 1.1L25 11.5l-1.1-3.4L20.5 7l3.4-1.1L25 2.5Z" fill="url(#es-spark)" />
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark className="size-7" />
      <span className="font-display text-[1.15rem] font-semibold tracking-tight text-text-1">
        Eco<span className="text-accent-gradient">Spark</span>
      </span>
    </span>
  );
}

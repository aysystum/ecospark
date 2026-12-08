import { cn } from "@/lib/cn";

/** The Spark currency glyph — a faceted four-point star. Always warm gold. */
export function SparkIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("size-4 shrink-0", className)} aria-hidden>
      <defs>
        <linearGradient id="spark-g" x1="4" y1="2" x2="20" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#fff3c4" />
          <stop offset="0.45" stopColor="var(--spark)" />
          <stop offset="1" stopColor="var(--spark-2)" />
        </linearGradient>
      </defs>
      <path d="M12 1.5l2.6 7.9 7.9 2.6-7.9 2.6L12 22.5l-2.6-7.9L1.5 12l7.9-2.6L12 1.5Z" fill="url(#spark-g)" />
      <path d="M12 1.5l2.6 7.9L12 12 9.4 9.4 12 1.5Z" fill="#fff" fillOpacity="0.45" />
      <path d="M22.5 12l-7.9 2.6L12 12l2.6-2.6 7.9 2.6Z" fill="#000" fillOpacity="0.12" />
    </svg>
  );
}

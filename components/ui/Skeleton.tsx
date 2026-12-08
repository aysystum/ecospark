import { cn } from "@/lib/cn";

/** Skeletons match the real content's shape — never a spinner (§24.1). */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("sheen rounded-[var(--radius-sm)] bg-white/[0.04]", className)} />;
}

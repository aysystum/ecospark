import { Skeleton } from "@/components/ui/Skeleton";

/** Mirrors the dashboard's real layout so nothing jumps when data arrives. */
export function DashboardSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading dashboard">
      <Skeleton className="h-10 w-80" />
      <Skeleton className="h-20 w-full rounded-[var(--radius-xl)]" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-[150px] rounded-[var(--radius-xl)]" />
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Skeleton className="h-[420px] rounded-[var(--radius-xl)] md:h-[520px]" />
        <Skeleton className="h-[420px] rounded-[var(--radius-xl)] md:h-[520px]" />
      </div>
    </div>
  );
}

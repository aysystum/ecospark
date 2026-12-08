import { Skeleton } from "@/components/ui/Skeleton";

/** Shape-matched placeholder while search params resolve (§24.1: never a spinner). */
export function FormSkeleton({ fields = 3 }: { fields?: number }) {
  return (
    <div aria-hidden>
      <Skeleton className="h-9 w-56" />
      <Skeleton className="mt-3 h-4 w-40" />
      <div className="mt-8 space-y-6">
        {Array.from({ length: fields }, (_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-3.5 w-20" />
            <Skeleton className="h-12 w-full rounded-[var(--radius-md)]" />
          </div>
        ))}
      </div>
      <Skeleton className="mt-8 h-12 w-full rounded-[var(--radius-md)]" />
    </div>
  );
}

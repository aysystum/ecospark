import { Skeleton } from "@/components/ui/Skeleton";

/** Mirrors NotificationsView: header with actions, filter bar, two day groups of rows, summary rail on wide screens. */
export function NotificationsSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading notifications">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Skeleton className="h-10 w-56" />
          <Skeleton className="mt-2.5 h-4 w-24" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-10 w-36 rounded-[var(--radius-md)]" />
          <Skeleton className="h-10 w-32 rounded-[var(--radius-md)]" />
        </div>
      </div>

      <div className="mt-6 xl:grid xl:grid-cols-[minmax(0,1fr)_19rem] xl:items-start xl:gap-8">
        <div className="min-w-0">
          <div className="-mx-4 flex items-center justify-between gap-4 overflow-hidden border-b border-line px-4 py-2.5 md:-mx-6 md:px-6 lg:-mx-8 lg:px-8 xl:mx-0 xl:rounded-2xl xl:border xl:px-2">
            <div className="flex gap-1.5">
              {["w-14", "w-[5.5rem]", "w-24", "w-32", "w-20", "w-[4.5rem]", "w-24"].map((w, i) => (
                <Skeleton key={i} className={`h-9 shrink-0 rounded-xl ${w}`} />
              ))}
            </div>
            <Skeleton className="hidden h-6 w-28 shrink-0 rounded-full sm:block" />
          </div>

          {[3, 4].map((rows, g) => (
            <div key={g} className="mt-6">
              <Skeleton className="mb-3 ml-1 h-4 w-28" />
              <div className="panel space-y-1 rounded-[var(--radius-xl)] p-1.5">
                {Array.from({ length: rows }, (_, i) => (
                  <div key={i} className="flex gap-3.5 px-3.5 py-3.5 sm:px-4">
                    <Skeleton className="size-10 shrink-0 rounded-xl" />
                    <div className="min-w-0 flex-1">
                      <div className="flex justify-between gap-3">
                        <Skeleton className="h-4 w-[min(22rem,60%)]" />
                        <Skeleton className="h-3 w-12" />
                      </div>
                      <Skeleton className="mt-2 h-3.5 w-[min(34rem,90%)]" />
                      <Skeleton className="mt-3 h-3 w-16" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="hidden space-y-4 xl:block">
          <Skeleton className="h-56 rounded-[var(--radius-xl)]" />
          <Skeleton className="h-[4.5rem] rounded-[var(--radius-xl)]" />
        </div>
      </div>
    </div>
  );
}

import { Skeleton } from "@/components/ui/Skeleton";

/**
 * The inbox's shape while get_my_conversations() streams in: rail with rows
 * on the left, an open thread on the right — never a spinner (§24.1).
 */
export function MessagesSkeleton() {
  return (
    <div className="mx-auto grid h-[calc(100dvh-16rem)] min-h-[480px] w-full max-w-[1280px] gap-4 md:grid-cols-[320px_minmax(0,1fr)]" aria-busy="true" aria-label="Loading messages">
      <div className="glass grain hidden min-h-0 flex-col overflow-hidden rounded-3xl md:flex">
        <div className="flex items-center gap-3 border-b border-line px-5 py-4">
          <Skeleton className="size-9 rounded-2xl" />
          <Skeleton className="h-4 w-24" />
        </div>
        <div className="px-4 py-3">
          <Skeleton className="h-10 w-full rounded-xl" />
        </div>
        <div className="space-y-1 px-2 pb-4">
          {Array.from({ length: 7 }, (_, i) => (
            <div key={i} className="flex items-center gap-3 rounded-2xl px-3 py-3">
              <Skeleton className="size-10 shrink-0 rounded-full" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Skeleton className="h-3 w-24" />
                  <Skeleton className="h-2.5 w-8" />
                </div>
                <Skeleton className="h-2.5 w-full max-w-[180px]" />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="glass grain hidden min-h-0 flex-col overflow-hidden rounded-3xl md:flex">
        <div className="flex items-center gap-3 border-b border-line px-5 py-4">
          <Skeleton className="size-10 rounded-full" />
          <div className="space-y-1.5">
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="h-2.5 w-20" />
          </div>
        </div>
        <div className="flex flex-1 flex-col justify-end space-y-3 p-5">
          <Skeleton className="ml-auto h-10 w-2/5 rounded-2xl" />
          <Skeleton className="h-12 w-1/2 rounded-2xl" />
          <Skeleton className="ml-auto h-9 w-1/4 rounded-2xl" />
          <Skeleton className="h-14 w-3/5 rounded-2xl" />
        </div>
        <div className="border-t border-line p-4">
          <Skeleton className="h-12 w-full rounded-2xl" />
        </div>
      </div>
    </div>
  );
}

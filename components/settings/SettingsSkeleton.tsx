import { Skeleton } from "@/components/ui/Skeleton";

/** Mirrors SettingsView: header, rail on desktop, segmented tabs below it, then the Profile section's cards. */
export function SettingsSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading settings">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Skeleton className="h-10 w-44" />
          <Skeleton className="mt-2.5 h-4 w-[min(26rem,80vw)]" />
        </div>
        <Skeleton className="h-9 w-32 rounded-full" />
      </div>

      <div className="mt-6 lg:grid lg:grid-cols-[15.5rem_minmax(0,1fr)] lg:gap-8 xl:grid-cols-[17rem_minmax(0,1fr)] xl:gap-10">
        <div className="hidden space-y-4 lg:block">
          <Skeleton className="h-[7.25rem] rounded-[var(--radius-xl)]" />
          <div className="space-y-1">
            {Array.from({ length: 7 }, (_, i) => (
              <div key={i} className="flex items-center gap-3 px-3 py-2.5">
                <Skeleton className="size-9 rounded-xl" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-3.5 w-24" />
                  <Skeleton className="h-3 w-32" />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="-mx-4 flex gap-2 overflow-hidden border-b border-line px-4 py-2.5 md:-mx-6 md:px-6 lg:hidden">
          {["w-[5.5rem]", "w-[5.75rem]", "w-20", "w-[7.5rem]", "w-24", "w-[6.5rem]", "w-[4.5rem]"].map((w, i) => (
            <Skeleton key={i} className={`h-9 shrink-0 rounded-xl ${w}`} />
          ))}
        </div>

        <div className="space-y-5 pt-5 lg:pt-0">
          <div className="flex items-start gap-4">
            <Skeleton className="size-12 rounded-2xl" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-7 w-36" />
              <Skeleton className="h-4 w-[min(30rem,70vw)]" />
            </div>
          </div>
          <div className="panel rounded-[var(--radius-xl)] p-5 md:p-6">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="mt-2 h-4 w-64" />
            <div className="mt-6 grid gap-4 md:grid-cols-2">
              <Skeleton className="h-[4.75rem] rounded-[var(--radius-md)]" />
              <Skeleton className="h-[4.75rem] rounded-[var(--radius-md)]" />
            </div>
            <Skeleton className="mt-4 h-28 rounded-[var(--radius-md)]" />
          </div>
          <div className="panel rounded-[var(--radius-xl)] p-5 md:p-6">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="mt-6 aspect-[2/1] w-full rounded-2xl" />
          </div>
          <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
            <Skeleton className="h-40 rounded-[var(--radius-xl)]" />
            <Skeleton className="h-40 rounded-[var(--radius-xl)]" />
          </div>
        </div>
      </div>
    </div>
  );
}

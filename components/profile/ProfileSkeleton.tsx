import { Skeleton } from "@/components/ui/Skeleton";

export function ProfileSkeleton() {
  return (
    <div className="mx-auto max-w-4xl px-4 pb-16 pt-2 md:px-6" aria-busy="true" aria-label="Loading profile">
      <Skeleton className="h-36 w-full rounded-3xl" />
      <div className="-mt-10 px-6">
        <div className="flex items-end gap-4">
          <Skeleton className="size-24 rounded-full border-4 border-ink-0" />
          <div className="flex-1 space-y-2 pb-2">
            <Skeleton className="h-6 w-52" />
            <Skeleton className="h-4 w-32" />
          </div>
        </div>
      </div>
      <div className="mt-6 grid grid-cols-3 gap-3">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-20 rounded-2xl" />
        ))}
      </div>
      <Skeleton className="mt-6 h-10 w-full rounded-2xl" />
      <div className="mt-5 space-y-3">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-24 w-full rounded-2xl" />
        ))}
      </div>
    </div>
  );
}

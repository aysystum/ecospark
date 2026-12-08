import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { TasksView } from "@/components/tasks/TasksView";
import { Skeleton } from "@/components/ui/Skeleton";
import { getTasksPage } from "@/lib/data/tasks";

/** Member route: session-scoped, so render on demand. */
export const instant = false;

export const metadata: Metadata = { title: "Tasks" };

export default function TasksPage() {
  return (
    <Suspense fallback={<TasksSkeleton />}>
      <Tasks />
    </Suspense>
  );
}

async function Tasks() {
  // Everything below is session- and clock-scoped: render it per request.
  await connection();
  const data = await getTasksPage();
  return <TasksView data={data} />;
}

function TasksSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading tasks">
      <div className="flex items-end justify-between">
        <div>
          <Skeleton className="h-10 w-40" />
          <Skeleton className="mt-2 h-4 w-72" />
        </div>
        <Skeleton className="h-11 w-72 rounded-2xl" />
      </div>
      <div className="mt-6 grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-64 rounded-[var(--radius-xl)]" />
        ))}
      </div>
    </div>
  );
}

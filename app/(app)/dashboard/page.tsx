import type { Metadata } from "next";
import { Suspense } from "react";
import { DashboardView } from "@/components/dashboard/DashboardView";
import { DashboardSkeleton } from "@/components/dashboard/DashboardSkeleton";
import { Onboarding } from "@/components/dashboard/Onboarding";
import { getDashboard } from "@/lib/data/viewer";

/** Member route: session-scoped, so render on demand. */
export const instant = false;

export const metadata: Metadata = { title: "Dashboard" };

export default function DashboardPage() {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <Dashboard />
    </Suspense>
  );
}

async function Dashboard() {
  const data = await getDashboard();
  return (
    <>
      <DashboardView data={data} />
      <Suspense fallback={null}>
        <Onboarding viewer={data.viewer} />
      </Suspense>
    </>
  );
}

import { Suspense } from "react";
import { AgentDock } from "@/components/agent/AgentDock";
import { MobileNav, Sidebar } from "@/components/shell/Sidebar";
import { StreakRiskBanner } from "@/components/shell/StreakRiskBanner";
import { TopBar, TopBarSkeleton } from "@/components/shell/TopBar";
import { getUnreadCount, getViewer } from "@/lib/data/viewer";
import { PageViewTracker } from "@/components/shell/PageViewTracker";

/**
 * Authenticated shell. The chrome (rail, tab bar, dock) prerenders into the
 * static shell; everything that reads the session streams in behind Suspense.
 */
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="relative flex min-h-[100dvh]">
      <div aria-hidden className="aurora pointer-events-none fixed inset-0 -z-10 opacity-60" />
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Suspense fallback={<TopBarSkeleton />}>
          <ViewerTopBar />
        </Suspense>
        <main id="main" className="mx-auto w-full max-w-[1480px] flex-1 px-4 pb-28 pt-6 md:px-6 md:pb-12 lg:px-8">
          {children}
        </main>
      </div>
      <MobileNav />
      <AgentDock />
      <PageViewTracker />
    </div>
  );
}

async function ViewerTopBar() {
  const [viewer, unread] = await Promise.all([getViewer(), getUnreadCount()]);
  return (
    <>
      <StreakRiskBanner streak={viewer.streakCurrent} lastVerifiedDate={viewer.lastActiveDate} />
      <TopBar viewer={viewer} unread={unread} />
    </>
  );
}

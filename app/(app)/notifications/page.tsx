import type { Metadata } from "next";
import { Suspense } from "react";
import { NotificationsSkeleton } from "@/components/notifications/NotificationsSkeleton";
import { NotificationsView } from "@/components/notifications/NotificationsView";
import { loadNotificationsPage } from "@/lib/data/account";
import { countUnread } from "@/lib/settings/notifications";

/** Member route: session-scoped, so render on demand. */
export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const data = await loadNotificationsPage();
  const unread = countUnread(data.items);
  return {
    title: unread ? `(${unread}) Notifications` : "Notifications",
    description: "Verifications, streak alerts, rank changes and new followers, grouped by day.",
    robots: { index: false, follow: false },
  };
}

export default function NotificationsPage() {
  return (
    <Suspense fallback={<NotificationsSkeleton />}>
      <Notifications />
    </Suspense>
  );
}

async function Notifications() {
  const data = await loadNotificationsPage();
  return <NotificationsView data={data} />;
}

import type { Metadata } from "next";
import { Suspense } from "react";
import { SettingsSkeleton } from "@/components/settings/SettingsSkeleton";
import { SettingsView } from "@/components/settings/SettingsView";
import { getAccountSettings } from "@/lib/data/account";

/** Member route: session-scoped, so render on demand. */
export const instant = false;

export const metadata: Metadata = {
  title: "Settings",
  description: "Your EcoSpark profile, privacy, notifications, graphics, Arena wellbeing tools and data.",
  robots: { index: false, follow: false },
};

export default function SettingsPage() {
  return (
    <Suspense fallback={<SettingsSkeleton />}>
      <Settings />
    </Suspense>
  );
}

async function Settings() {
  const data = await getAccountSettings();
  return <SettingsView data={data} />;
}

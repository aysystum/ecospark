"use client";

import { RouteError } from "@/components/settings/RouteError";

export default function SettingsError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <RouteError
      error={error}
      retry={retry}
      title="Settings didn't load"
      body="Your settings are safe. We just couldn't fetch them this time. Try again, and if it keeps failing, sign out and back in."
    />
  );
}

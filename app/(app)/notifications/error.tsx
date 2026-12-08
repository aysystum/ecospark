"use client";

import { RouteError } from "@/components/settings/RouteError";

export default function NotificationsError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <RouteError
      error={error}
      retry={retry}
      title="Your notifications didn't load"
      body="Nothing is lost. Your notices are kept with your account. Try again in a moment."
    />
  );
}

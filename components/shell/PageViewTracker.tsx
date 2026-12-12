"use client";

import { useEffect, useRef } from "react";

/**
 * Page-view dwell tracking (§7.2): one append-only row per visibility run —
 * hidden tabs, prerender ghosts and reconnects don't write. The recommender
 * reads these on the server; nothing here touches UI.
 */
export function PageViewTracker({ courseSlug }: { courseSlug?: string }) {
  // 0 until the effect stamps the real start: Date.now() in render is impure.
  const started = useRef(0);
  const sent = useRef(false);

  useEffect(() => {
    started.current = Date.now();
    sent.current = false;

    const flush = () => {
      if (sent.current) return;
      sent.current = true;
      const seconds = Math.min(3600, Math.round((Date.now() - started.current) / 1000));
      if (seconds < 3) return; // pass-throughs aren't activity
      const body = JSON.stringify({ path: window.location.pathname, courseSlug: courseSlug ?? null, seconds });
      try {
        // sendBeacon survives tab closes; fetch covers everything else.
        if (navigator.sendBeacon) navigator.sendBeacon("/api/track/page", new Blob([body], { type: "application/json" }));
        else void fetch("/api/track/page", { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true });
      } catch {
        /* tracking never blocks the page */
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
      else {
        // A re-visible tab starts a fresh dwell window.
        if (sent.current) return;
        started.current = Date.now();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [courseSlug]);

  return null;
}

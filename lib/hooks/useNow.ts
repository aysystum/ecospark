"use client";

import { useSyncExternalStore } from "react";

/**
 * A shared, hydration-safe clock. Returns null during SSR and the first
 * client render (so server and client markup match), then the current time
 * bucketed to `resolutionMs` — the bucket keeps the snapshot stable between
 * ticks, which useSyncExternalStore requires.
 */
const listeners = new Set<() => void>();
let timer: number | null = null;

function subscribe(cb: () => void) {
  listeners.add(cb);
  timer ??= window.setInterval(() => listeners.forEach((l) => l()), 1000);
  // Swap the server snapshot (null) for real time right after hydration,
  // instead of waiting for the first interval tick.
  queueMicrotask(cb);
  return () => {
    listeners.delete(cb);
    if (listeners.size === 0 && timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
  };
}

export function useNow(resolutionMs = 30_000): number | null {
  return useSyncExternalStore(
    subscribe,
    () => Math.floor(Date.now() / resolutionMs) * resolutionMs,
    () => null,
  );
}

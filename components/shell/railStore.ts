"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * Rail collapse preference, read through useSyncExternalStore so neither the
 * server render nor the first client paint ever disagrees (the server snapshot
 * is `null` = "follow the breakpoint"), and another tab's toggle is picked up.
 */

const KEY = "ecospark:rail-collapsed";
const EVENT = "ecospark:rail";

function read(): boolean | null {
  try {
    const v = window.localStorage.getItem(KEY);
    return v === null ? null : v === "1";
  } catch {
    return null;
  }
}

let cache: boolean | null = null;
let cacheRaw: string | null = "uninitialised";

function snapshot(): boolean | null {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    raw = null;
  }
  if (cacheRaw !== "uninitialised" && raw === cacheRaw) return cache;
  cacheRaw = raw;
  cache = raw === null ? null : raw === "1";
  return cache;
}

function subscribe(cb: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) cb();
  };
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", onStorage);
  };
}

export function useRailCollapsed() {
  const stored = useSyncExternalStore(subscribe, snapshot, () => null);

  const toggle = useCallback(() => {
    const next = !(read() ?? false);
    try {
      window.localStorage.setItem(KEY, next ? "1" : "0");
      cache = next;
      cacheRaw = next ? "1" : "0";
    } catch {
      /* private mode — the rail falls back to the breakpoint */
    }
    window.dispatchEvent(new Event(EVENT));
  }, []);

  return { collapsed: stored === true, known: stored !== null, toggle };
}

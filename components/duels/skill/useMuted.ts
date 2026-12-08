"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { setMuted as applyMute, sfx } from "./sfx";

const KEY = "ecospark:skill-duels:muted";
const EVENT = "ecospark:skill-muted";

function snapshot() {
  try {
    return window.localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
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

/** Shared mute state for the match stage and every game surface. */
export function useMuted() {
  const muted = useSyncExternalStore(subscribe, snapshot, () => false);

  useEffect(() => {
    applyMute(muted);
  }, [muted]);

  const toggle = useCallback(() => {
    const next = !snapshot();
    try {
      window.localStorage.setItem(KEY, next ? "1" : "0");
    } catch {
      /* ignore */
    }
    applyMute(next);
    if (!next) sfx.go();
    window.dispatchEvent(new Event(EVENT));
  }, []);

  return { muted, toggle };
}

"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * The active Settings section, kept in the URL hash so other pages can deep
 * link (`/settings#account`, `/settings#arena`) and a reload lands on the
 * same section. Selecting a section replaces the hash rather than pushing
 * history entries, so Back leaves Settings instead of replaying tab clicks.
 *
 * Next's <Link> changes the hash with history.pushState, which fires no
 * event, so the hash is also re-read just after any click.
 */

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  const afterClick = () => window.setTimeout(cb, 0);
  window.addEventListener("hashchange", cb);
  window.addEventListener("popstate", cb);
  document.addEventListener("click", afterClick, true);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("hashchange", cb);
    window.removeEventListener("popstate", cb);
    document.removeEventListener("click", afterClick, true);
  };
}

const readHash = () => decodeURIComponent(window.location.hash.slice(1)).toLowerCase();

export function useHashSection<T extends string>(ids: readonly T[], aliases: Readonly<Record<string, T>>, fallback: T) {
  const raw = useSyncExternalStore(subscribe, readHash, () => "");
  const active: T = (ids as readonly string[]).includes(raw) ? (raw as T) : (aliases[raw] ?? fallback);

  const select = useCallback((id: T) => {
    if (readHash() !== id) window.history.replaceState(null, "", `#${id}`);
    emit();
  }, []);

  return [active, select] as const;
}

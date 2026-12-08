"use client";

import { useSyncExternalStore } from "react";
import { readReducedMotion, subscribeReducedMotion } from "@/lib/settings/client-prefs";

/**
 * True when motion should be reduced, by the in-app setting
 * (`<html data-motion="reduced">`) or the operating system. motion's own
 * useReducedMotion only sees the OS, so animated surfaces use this to feed
 * <MotionConfig reducedMotion>. False during SSR and the first client render.
 */
export function useReducedMotionPref(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, readReducedMotion, () => false);
}

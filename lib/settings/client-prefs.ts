import type { MotionPref } from "./schema";

/**
 * Device-side mirrors of account preferences that must apply before React
 * runs: reduced motion (`<html data-motion="reduced">`, honoured by
 * globals.css and lib/three/quality.prefersReducedMotion) and the no-3D mode
 * (`<html data-three="off">`, read by readNo3d()). The account copy lives in
 * `profiles.settings`; localStorage makes it instant on this device.
 *
 * Safe to import anywhere: every function is a no-op on the server.
 */

export const MOTION_STORAGE_KEY = "es:motion";
export const NO3D_STORAGE_KEY = "es:no3d";

/**
 * Drop into <head> (root layout) to apply both preferences before first
 * paint, so a reload never flashes motion or a WebGL canvas:
 *   <script dangerouslySetInnerHTML={{ __html: PREFERENCES_BOOT_SCRIPT }} />
 */
export const PREFERENCES_BOOT_SCRIPT = `(function(){try{var d=document.documentElement;if(localStorage.getItem("${MOTION_STORAGE_KEY}")==="reduced")d.dataset.motion="reduced";if(localStorage.getItem("${NO3D_STORAGE_KEY}")==="1")d.dataset.three="off"}catch(e){}})()`;

const listeners = new Set<() => void>();

/** For useSyncExternalStore: fires on our own writes and on other tabs' storage events. */
export function subscribeDevicePrefs(cb: () => void): () => void {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}

/** Call after writing any device preference (including lib/three's quality override). */
export function notifyDevicePrefs() {
  listeners.forEach((l) => l());
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null; // Safari private mode, disabled storage
  }
}

/* ── Motion ─────────────────────────────────────────────────────────────── */

export function applyMotionPreference(pref: MotionPref) {
  if (typeof document === "undefined") return;
  if (pref === "reduced") document.documentElement.dataset.motion = "reduced";
  else delete document.documentElement.dataset.motion;
}

export function readStoredMotionPreference(): MotionPref | null {
  const v = storage()?.getItem(MOTION_STORAGE_KEY);
  return v === "reduced" ? "reduced" : v === "system" ? "system" : null;
}

export function storeMotionPreference(pref: MotionPref) {
  const s = storage();
  if (s) {
    if (pref === "reduced") s.setItem(MOTION_STORAGE_KEY, "reduced");
    else s.removeItem(MOTION_STORAGE_KEY);
  }
  applyMotionPreference(pref);
  notifyDevicePrefs();
}

/** Is the operating system asking for reduced motion? */
export function systemPrefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function subscribeSystemMotion(cb: () => void): () => void {
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

/* ── No 3D ──────────────────────────────────────────────────────────────── */

export function applyNo3d(on: boolean) {
  if (typeof document === "undefined") return;
  if (on) document.documentElement.dataset.three = "off";
  else delete document.documentElement.dataset.three;
}

/** For 3D entry points (e.g. GlobeLazy): render the still poster instead of WebGL when true. */
export function readNo3d(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.dataset.three === "off" || storage()?.getItem(NO3D_STORAGE_KEY) === "1";
}

export function storeNo3d(on: boolean) {
  const s = storage();
  if (s) {
    if (on) s.setItem(NO3D_STORAGE_KEY, "1");
    else s.removeItem(NO3D_STORAGE_KEY);
  }
  applyNo3d(on);
  notifyDevicePrefs();
}

/* ── Combined ───────────────────────────────────────────────────────────── */

/** Reduced motion from either source: the in-app setting or the operating system. */
export function readReducedMotion(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.dataset.motion === "reduced" || systemPrefersReducedMotion();
}

/** Fires when either source of reduced motion changes. */
export function subscribeReducedMotion(cb: () => void): () => void {
  const offPrefs = subscribeDevicePrefs(cb);
  const offSystem = subscribeSystemMotion(cb);
  return () => {
    offPrefs();
    offSystem();
  };
}

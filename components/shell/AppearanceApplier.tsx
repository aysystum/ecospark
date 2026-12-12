"use client";

import { useEffect } from "react";
import { applyAppearance, readAppearance } from "@/lib/theme/themes";

/**
 * Paints the saved appearance on first mount, before anything else renders.
 * A tiny inline script in the root layout does the same thing one beat
 * earlier (so there is no flash of the default palette); this keeps the
 * attributes correct after client-side navigation and when storage changes
 * in another tab.
 */
export function AppearanceApplier() {
  useEffect(() => {
    applyAppearance(readAppearance());
    const onStorage = (e: StorageEvent) => {
      if (e.key?.startsWith("ecospark:")) applyAppearance(readAppearance());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  return null;
}

/**
 * The pre-paint script, serialised into `<head>`. It runs before the first
 * frame so a member who picked Gilded never sees a flash of Forest.
 */
export const APPEARANCE_BOOT_SCRIPT = `
try {
  var de = document.documentElement;
  var t = localStorage.getItem("ecospark:theme");
  if (t && t !== "forest") de.setAttribute("data-theme", t);
  if (localStorage.getItem("ecospark:contrast") === "1") de.setAttribute("data-contrast", "high");
  if (localStorage.getItem("ecospark:calm") === "1") de.setAttribute("data-calm", "true");
} catch (e) {}
`.trim();

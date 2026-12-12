/**
 * The theme catalogue.
 *
 * Every theme is a complete palette (surfaces, lines, text and the accent
 * pair), not a hue rotation, so each one reads as a deliberate look rather
 * than a tinted default. The chosen id is written to `<html data-theme>` by
 * the applier below; the CSS in globals.css does the rest, which means a
 * theme change costs one attribute write and never a re-render.
 */

export interface ThemeDef {
  id: string;
  name: string;
  blurb: string;
  /** Two stops painted in the picker's chip, in palette order. */
  swatch: [string, string];
  /** Surface tint behind the chip, so the preview shows the ground too. */
  ground: string;
  /** The default; `data-theme` is omitted so the root palette applies. */
  isDefault?: boolean;
}

export const THEMES: readonly ThemeDef[] = [
  { id: "forest", name: "Deep Forest", blurb: "The house look: mint over cold green.", swatch: ["#46f0a0", "#b8f56a"], ground: "#060d0a", isDefault: true },
  { id: "gold", name: "Gilded", blurb: "Warm brass on near-black. Reads as an award.", swatch: ["#ffd166", "#ffe9a8"], ground: "#0c0a06" },
  { id: "tidal", name: "Tidal", blurb: "Ocean blues with a sea-glass highlight.", swatch: ["#4fd8ff", "#7cf2d6"], ground: "#050b10" },
  { id: "ember", name: "Ember", blurb: "Sunset orange into honey. Energetic.", swatch: ["#ff8a4c", "#ffd36b"], ground: "#0d0805" },
  { id: "slate", name: "Slate", blurb: "Cool graphite and a soft periwinkle.", swatch: ["#9db4ff", "#c9d4ff"], ground: "#080c13" },
  { id: "rose", name: "Rosewood", blurb: "Blush and wine. The quietest of the warm set.", swatch: ["#ff8fb0", "#ffc2d4"], ground: "#0f0609" },
  { id: "biolum", name: "Bioluminescent", blurb: "Deep navy lit from below. High drama.", swatch: ["#7cf7ff", "#c58cff"], ground: "#04040e" },
  { id: "aurora", name: "Aurora", blurb: "Teal into violet, like a polar sky.", swatch: ["#7cf7d4", "#9fb8ff"], ground: "#060d14" },
  { id: "mono", name: "Monochrome", blurb: "No hue at all. Maximum focus.", swatch: ["#f2f2f2", "#bdbdbd"], ground: "#08080a" },
];

export const DEFAULT_THEME = "forest";

export function isThemeId(v: string): boolean {
  return THEMES.some((t) => t.id === v);
}

export function themeById(id: string): ThemeDef {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

/* ── Persistence ────────────────────────────────────────────────────────── */

const KEY = "ecospark:theme";
const CONTRAST_KEY = "ecospark:contrast";
const CALM_KEY = "ecospark:calm";

export interface Appearance {
  theme: string;
  highContrast: boolean;
  calm: boolean;
}

export const DEFAULT_APPEARANCE: Appearance = { theme: DEFAULT_THEME, highContrast: false, calm: false };

/** Read the saved appearance. Safe in SSR: returns the default when there's no window. */
export function readAppearance(): Appearance {
  if (typeof window === "undefined") return DEFAULT_APPEARANCE;
  try {
    const theme = window.localStorage.getItem(KEY) ?? DEFAULT_THEME;
    return {
      theme: isThemeId(theme) ? theme : DEFAULT_THEME,
      highContrast: window.localStorage.getItem(CONTRAST_KEY) === "1",
      calm: window.localStorage.getItem(CALM_KEY) === "1",
    };
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

/**
 * Paint an appearance onto the document. One attribute write per switch; the
 * CSS variables do the rest. `forest` is the bare `:root`, so it removes the
 * attribute rather than naming a non-existent block.
 */
export function applyAppearance(a: Appearance): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (a.theme && a.theme !== DEFAULT_THEME) root.setAttribute("data-theme", a.theme);
  else root.removeAttribute("data-theme");
  if (a.highContrast) root.setAttribute("data-contrast", "high");
  else root.removeAttribute("data-contrast");
  if (a.calm) root.setAttribute("data-calm", "true");
  else root.removeAttribute("data-calm");
  root.style.colorScheme = "dark";
}

export function saveAppearance(a: Appearance): void {
  try {
    window.localStorage.setItem(KEY, a.theme);
    window.localStorage.setItem(CONTRAST_KEY, a.highContrast ? "1" : "0");
    window.localStorage.setItem(CALM_KEY, a.calm ? "1" : "0");
  } catch {
    // A blocked storage quota must not break the switch.
  }
}

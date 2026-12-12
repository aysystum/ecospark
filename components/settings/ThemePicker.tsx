"use client";

import { useCallback, useState } from "react";
import { Check, Contrast, Moon, Palette } from "lucide-react";
import { cn } from "@/lib/cn";
import {
  DEFAULT_APPEARANCE,
  THEMES,
  applyAppearance,
  applyAppearance as paint,
  readAppearance,
  saveAppearance,
  type Appearance,
} from "@/lib/theme/themes";
import { Card, SectionHeader, SettingRow, Switch } from "./controls";

/**
 * Appearance: the palette and the two comfort switches.
 *
 * Changes are applied to the document immediately — the whole app repaints on
 * the next frame, because every colour is a CSS variable — and only then
 * persisted. Nothing here needs a server round-trip: a theme is a local
 * preference, so it survives a sign-out and never blocks a page.
 */
export function ThemePicker() {
  // Lazy read: the boot script already painted the right one, this just makes
  // the controls agree with it.
  const [appearance, setAppearance] = useState<Appearance>(() => {
    if (typeof window === "undefined") return DEFAULT_APPEARANCE;
    return readAppearance();
  });

  const update = useCallback((next: Partial<Appearance>) => {
    setAppearance((cur) => {
      const merged = { ...cur, ...next };
      paint(merged);
      saveAppearance(merged);
      return merged;
    });
  }, []);

  return (
    <Card>
      <SectionHeader
        id="settings-theme-title"
        icon={Palette}
        title="Theme"
        description="One palette across every page. Your choice is saved on this device and applied before the first paint."
      />

      <div role="radiogroup" aria-label="Colour theme" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {THEMES.map((t) => {
          const active = appearance.theme === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => update({ theme: t.id })}
              className={cn(
                "group relative flex items-center gap-3 overflow-hidden rounded-xl border p-2.5 text-left transition-all duration-200",
                active ? "border-accent/60 bg-accent/[0.07] shadow-[0_0_24px_-10px_var(--accent-glow)]" : "border-line bg-ink-1/60 hover:border-line-strong",
              )}
            >
              {/* The chip is the palette itself: ground behind, accent sweep in front. */}
              <span
                className="relative grid size-9 shrink-0 place-items-center overflow-hidden rounded-lg ring-1 ring-white/10"
                style={{ background: t.ground }}
                aria-hidden
              >
                <span className="absolute inset-0" style={{ background: `linear-gradient(135deg, ${t.swatch[0]}, ${t.swatch[1]})`, opacity: 0.92 }} />
                <span className="absolute inset-x-0 bottom-0 h-1/2" style={{ background: t.ground, opacity: 0.35 }} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-text-1">
                  {t.name}
                  {active && <Check className="size-3 text-accent" aria-hidden />}
                </span>
                <span className="mt-0.5 block truncate text-[0.625rem] leading-snug text-text-3">{t.blurb}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-4 space-y-1">
        <SettingRow
          title={
            <span className="inline-flex items-center gap-2">
              <Contrast className="size-4 text-text-3" aria-hidden /> Higher contrast
            </span>
          }
          description="Lifts the muted greys and thickens the hairlines. Helpful on a bright screen."
          control={({ labelId }) => (
            <Switch
              checked={appearance.highContrast}
              onCheckedChange={(v: boolean) => update({ highContrast: v })}
              label="Higher contrast"
              labelledBy={labelId}
            />
          )}
        />
        <SettingRow
          title={
            <span className="inline-flex items-center gap-2">
              <Moon className="size-4 text-text-3" aria-hidden /> Calm motion
            </span>
          }
          description="Stops decorative animation and smooth scrolling. The app still moves where it communicates."
          control={({ labelId }) => (
            <Switch checked={appearance.calm} onCheckedChange={(v: boolean) => update({ calm: v })} label="Calm motion" labelledBy={labelId} />
          )}
        />
      </div>
    </Card>
  );
}

/** Re-applies the saved appearance; used by the settings shell after a reset. */
export function repaintAppearance(): void {
  applyAppearance(readAppearance());
}

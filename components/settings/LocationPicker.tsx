"use client";

import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Crosshair, LocateFixed, ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { COARSE_PRECISION_KM, coarsenLocation, formatCoarseLocation, projectEquirect, unprojectEquirect, type CoarseLocation } from "@/lib/settings/location";

/**
 * Coarse home location (§19.1). Pick on an equirectangular night map, nudge
 * with the arrow keys, type coordinates, or ask the browser. Every path runs
 * through coarsenLocation() before the value leaves this component, so the
 * form never holds more than one decimal place (about 11 km).
 */
export function LocationPicker({
  value,
  onChange,
  onError,
  error,
}: {
  value: CoarseLocation | null;
  onChange: (v: CoarseLocation | null) => void;
  onError: (message: string) => void;
  error?: string;
}) {
  const mapRef = useRef<HTMLDivElement>(null);
  const [locating, setLocating] = useState(false);
  const dragging = useRef(false);

  function fromPointer(e: PointerEvent<HTMLDivElement>) {
    const r = mapRef.current?.getBoundingClientRect();
    if (!r || r.width === 0) return;
    onChange(unprojectEquirect((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height));
  }

  function nudge(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.shiftKey ? 10 : 1;
    const base = value ?? { lat: 0, lon: 0 };
    const moves: Record<string, [number, number]> = { ArrowUp: [step, 0], ArrowDown: [-step, 0], ArrowLeft: [0, -step], ArrowRight: [0, step] };
    const m = moves[e.key];
    if (m) {
      e.preventDefault();
      onChange(coarsenLocation({ lat: base.lat + m[0], lon: base.lon + m[1] }));
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      onChange(null);
    }
  }

  function locate() {
    if (!("geolocation" in navigator)) {
      onError("This browser can't share your location. Click the map or type coordinates instead.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        onChange(coarsenLocation({ lat: pos.coords.latitude, lon: pos.coords.longitude }));
      },
      (err) => {
        setLocating(false);
        onError(
          err.code === err.PERMISSION_DENIED
            ? "Location access is blocked for this site. Allow it in your browser's site settings, or click the map instead."
            : "We couldn't get a location fix. Click the map or type coordinates instead.",
        );
      },
      { enableHighAccuracy: false, maximumAge: 10 * 60_000, timeout: 12_000 },
    );
  }

  const pos = value ? projectEquirect(value) : null;

  return (
    <div className="space-y-3">
      <div
        ref={mapRef}
        role="application"
        aria-roledescription="location map"
        aria-label={`Home location map. ${value ? `Set to ${formatCoarseLocation(value)}.` : "Not set."} Click to place your light, or use the arrow keys to move it one degree at a time, ten with Shift.`}
        tabIndex={0}
        onKeyDown={nudge}
        onPointerDown={(e) => {
          dragging.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          fromPointer(e);
        }}
        onPointerMove={(e) => {
          if (dragging.current) fromPointer(e);
        }}
        onPointerUp={() => {
          dragging.current = false;
        }}
        onPointerCancel={() => {
          dragging.current = false;
        }}
        className={cn(
          "relative aspect-[2/1] w-full cursor-crosshair touch-none select-none overflow-hidden rounded-2xl border bg-abyss",
          error ? "border-danger/60" : "border-line-strong",
        )}
      >
        {/* Day texture, dimmed, with the night lights screened on top: Earth at night. */}
        <div aria-hidden className="absolute inset-0 bg-cover bg-center opacity-45 saturate-[0.6]" style={{ backgroundImage: "url(/textures/earth/day-1k.jpg)" }} />
        <div aria-hidden className="absolute inset-0 bg-cover bg-center mix-blend-screen" style={{ backgroundImage: "url(/textures/earth/night-1k.jpg)" }} />
        <div aria-hidden className="absolute inset-0 bg-[radial-gradient(120%_90%_at_50%_50%,transparent_55%,rgb(2_4_10/0.75))]" />
        <svg aria-hidden viewBox="0 0 360 180" preserveAspectRatio="none" className="absolute inset-0 size-full">
          {[30, 60, 90, 120, 150].map((y) => (
            <line key={`h${y}`} x1="0" x2="360" y1={y} y2={y} stroke="white" strokeOpacity={y === 90 ? 0.16 : 0.06} strokeWidth="0.4" vectorEffect="non-scaling-stroke" />
          ))}
          {[60, 120, 180, 240, 300].map((x) => (
            <line key={`v${x}`} y1="0" y2="180" x1={x} x2={x} stroke="white" strokeOpacity={x === 180 ? 0.16 : 0.06} strokeWidth="0.4" vectorEffect="non-scaling-stroke" />
          ))}
        </svg>

        {pos && (
          <div aria-hidden className="pointer-events-none absolute" style={{ left: `${pos.x * 100}%`, top: `${pos.y * 100}%` }}>
            <span className="absolute -translate-x-1/2 -translate-y-1/2 size-16 rounded-full bg-accent/15 blur-md" />
            <span className="absolute size-9 -translate-x-1/2 -translate-y-1/2 animate-[es-ring_3s_ease-in-out_infinite] rounded-full border border-accent/70" />
            <span className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent shadow-[0_0_14px_4px_var(--accent-glow)] ring-2 ring-white/80" />
          </div>
        )}

        {!pos && (
          <div aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center">
            <span className="flex items-center gap-2 rounded-full border border-line-strong bg-ink-0/70 px-3 py-1.5 text-xs text-text-2 backdrop-blur">
              <Crosshair className="size-3.5" /> Click roughly where you live
            </span>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <CoordInput
          label="Latitude"
          min={-90}
          max={90}
          value={value?.lat ?? null}
          onCommit={(lat) => onChange(lat === null ? null : coarsenLocation({ lat, lon: value?.lon ?? 0 }))}
        />
        <CoordInput
          label="Longitude"
          min={-180}
          max={180}
          value={value?.lon ?? null}
          onCommit={(lon) => onChange(lon === null ? null : coarsenLocation({ lat: value?.lat ?? 0, lon }))}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="md" onClick={locate} loading={locating}>
            <LocateFixed className="size-4" aria-hidden /> Use my location
          </Button>
          {value && (
            <Button type="button" variant="ghost" size="md" onClick={() => onChange(null)}>
              <X className="size-4" aria-hidden /> Clear
            </Button>
          )}
        </div>
      </div>

      <p aria-live="polite" className={cn("text-xs", error ? "text-danger" : "text-text-3")}>
        {error ?? (value ? `Saved as ${formatCoarseLocation(value)}.` : "No home location set. Your light won't appear on the globe.")}
      </p>

      <div className="flex gap-3 rounded-2xl border border-accent/20 bg-accent/[0.05] p-3.5 text-sm leading-relaxed text-text-2">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
        <p>
          Your browser rounds this to one decimal place, about {COARSE_PRECISION_KM} km, before it&apos;s saved, so it can never point to your home. It only
          places your light on the globe, and others see it only while <span className="text-text-1">Show my location light</span> is on in Privacy.
        </p>
      </div>
    </div>
  );
}

function CoordInput({ label, min, max, value, onCommit }: { label: string; min: number; max: number; value: number | null; onCommit: (v: number | null) => void }) {
  // Local text so partial input like "-" or "12." can be typed; committed on blur or Enter.
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value === null ? "" : value.toFixed(1));

  function commit() {
    if (text === null) return;
    const t = text.trim();
    setText(null);
    if (t === "") return onCommit(null);
    const n = Number(t);
    if (Number.isFinite(n)) onCommit(Math.max(min, Math.min(max, n)));
  }

  return (
    <label className="block w-32 space-y-1.5">
      <span className="block text-[0.8125rem] font-medium text-text-2">{label}</span>
      <input
        type="number"
        inputMode="decimal"
        step={0.1}
        min={min}
        max={max}
        value={shown}
        placeholder="Not set"
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
        }}
        className="h-12 w-full rounded-[var(--radius-md)] border border-line bg-ink-1/70 px-3.5 text-[0.95rem] text-text-1 outline-none transition-[border-color,box-shadow] duration-300 tabular placeholder:text-text-3/70 focus:border-accent/60 focus:shadow-[0_0_0_4px_color-mix(in_oklab,var(--accent)_14%,transparent)]"
      />
    </label>
  );
}

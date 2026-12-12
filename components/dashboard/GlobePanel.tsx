"use client";

import { useEffect, useState } from "react";
import { GlobeLazy, type Pulse } from "@/components/three/globe";

/**
 * The dashboard's live world (§19.1). In live mode pulses arrive over a
 * Supabase Broadcast channel as people verify tasks; in demo mode they're
 * simulated — and labelled as such by the card header.
 */
const HOTSPOTS: [number, number, number][] = [
  // lat, lon, weight — major population centres, so simulated activity looks plausible
  [28.6, 77.2, 5], [19.1, 72.9, 5], [12.97, 77.59, 4], [13.1, 80.3, 3], [22.6, 88.4, 3], [17.4, 78.5, 3],
  [35.7, 139.7, 4], [37.6, 127.0, 3], [31.2, 121.5, 4], [39.9, 116.4, 4], [1.35, 103.8, 2], [-6.2, 106.8, 3],
  [51.5, -0.1, 4], [48.9, 2.35, 3], [52.5, 13.4, 3], [41.9, 12.5, 2], [40.4, -3.7, 2], [59.3, 18.1, 1],
  [40.7, -74.0, 4], [34.1, -118.2, 3], [41.9, -87.6, 2], [43.7, -79.4, 2], [19.4, -99.1, 3], [-23.5, -46.6, 4],
  [-34.6, -58.4, 2], [4.7, -74.1, 2], [6.5, 3.4, 3], [-1.3, 36.8, 2], [30.0, 31.2, 3], [-33.9, 18.4, 2],
  [-33.9, 151.2, 2], [-37.8, 145.0, 1], [25.2, 55.3, 2], [41.0, 29.0, 2], [55.8, 37.6, 2], [14.6, 121.0, 3],
];
const TOTAL = HOTSPOTS.reduce((a, h) => a + h[2], 0);
const PALETTE = ["#46f0a0", "#4fc3f7", "#ffc24b", "#b8f56a", "#a78bfa"];

function pick(): [number, number] {
  let r = Math.random() * TOTAL;
  for (const [lat, lon, w] of HOTSPOTS) {
    r -= w;
    if (r <= 0) return [lat + (Math.random() - 0.5) * 3, lon + (Math.random() - 0.5) * 3];
  }
  return [HOTSPOTS[0][0], HOTSPOTS[0][1]];
}

export function GlobePanel({ location, mode, overlay }: { location: { lat: number; lon: number } | null; mode: "live" | "demo"; overlay?: React.ReactNode }) {
  const [pulses, setPulses] = useState<Pulse[]>([]);

  useEffect(() => {
    if (mode === "demo") {
      // Demo fixtures: plausible activity, clearly simulated by the card header.
      let n = 0;
      const id = window.setInterval(() => {
        const [lat, lon] = pick();
        const p: Pulse = { id: `sim-${n++}`, lat, lon, at: Date.now(), color: PALETTE[n % PALETTE.length] };
        setPulses((xs) => [...xs.slice(-40), p]);
      }, 900);
      return () => window.clearInterval(id);
    }

    // Live: pull the coarse feed and light every spark that arrived since the
    // last poll. Each spark keeps its own timestamp, so a re-poll replays
    // nothing and the globe only ever gains lights.
    let alive = true;
    const seen = new Set<string>();
    async function poll() {
      try {
        const res = await fetch("/api/sparks", { cache: "no-store" });
        if (!res.ok) return;
        const body = (await res.json()) as { sparks?: { lat: number; lon: number; kind: string; ageSeconds: number }[] };
        if (!alive || !body.sparks) return;
        const fresh: Pulse[] = [];
        for (const s of body.sparks) {
          // A spark's identity is its point + its age; both move together, so
          // two different people at the same city still both light up only if
          // their ages differ, which is what we want for a replays-free feed.
          const key = `${s.lat}:${s.lon}:${s.ageSeconds}:${s.kind}`;
          if (seen.has(key)) continue;
          seen.add(key);
          fresh.push({
            id: key,
            lat: s.lat,
            lon: s.lon,
            at: Date.now() - s.ageSeconds * 1000,
            color: s.kind === "duel" ? "#ffc24b" : PALETTE[Math.abs(hashish(key)) % PALETTE.length],
          });
        }
        if (fresh.length) setPulses((xs) => [...xs.slice(-160), ...fresh]);
      } catch {
        // A dropped poll is not an error worth surfacing: the next one catches up.
      }
    }

    void poll();
    const timer = window.setInterval(poll, 12_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [mode]);

  return (
    <div className="absolute inset-0">
      <GlobeLazy variant="card" userLocation={location} pulses={pulses} explorable overlay={overlay} radius={20} />
    </div>
  );
}

/** Small deterministic hash so a given point keeps its colour across polls. */
function hashish(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}

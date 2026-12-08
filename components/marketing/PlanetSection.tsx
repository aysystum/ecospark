"use client";

import { useEffect, useMemo, useState } from "react";
import { useNow } from "@/lib/hooks/useNow";
import { GlobeLazy, type Pulse } from "@/components/three/globe";
import { formatLatLon, subsolarPoint } from "@/lib/three/sun";

// Representative cities for the landing preview's activity pulses — labelled
// as an illustration in the copy; the dashboard shows real activity.
const CITIES: [number, number][] = [
  [28.6, 77.2], [19.1, 72.9], [12.97, 77.59], [35.7, 139.7], [31.2, 121.5], [-6.2, 106.8], [51.5, -0.1], [48.9, 2.35],
  [52.5, 13.4], [40.7, -74], [34.1, -118.2], [19.4, -99.1], [-23.5, -46.6], [6.5, 3.4], [-1.3, 36.8], [30, 31.2],
  [-33.9, 151.2], [25.2, 55.3], [55.8, 37.6], [14.6, 121], [-33.9, 18.4], [43.7, -79.4], [1.35, 103.8], [37.6, 127],
];

/**
 * The real Earth, as an instrument: NASA Blue Marble NG, VIIRS city lights,
 * one real day of clouds, the sun where it actually is. The readout below is
 * computed live from the same ephemeris the globe uses.
 */
export function PlanetSection() {
  const nowMs = useNow(1000);
  const now = useMemo(() => (nowMs === null ? null : new Date(nowMs)), [nowMs]);
  const [pulses, setPulses] = useState<Pulse[]>([]);

  useEffect(() => {
    let n = 0;
    const beat = window.setInterval(() => {
      const [lat, lon] = CITIES[Math.floor(Math.random() * CITIES.length)];
      setPulses((xs) => [...xs.slice(-24), { id: `l${n++}`, lat: lat + (Math.random() - 0.5) * 2, lon: lon + (Math.random() - 0.5) * 2, at: Date.now() }]);
    }, 1100);
    return () => window.clearInterval(beat);
  }, []);

  const sun = useMemo(() => (now ? subsolarPoint(now) : null), [now]);
  const time = now?.toLocaleTimeString("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", second: "2-digit" });

  return (
    <section id="planet" aria-labelledby="planet-title" className="relative scroll-mt-24 overflow-hidden bg-abyss px-5 py-28 md:px-10 md:py-32">
      <div aria-hidden className="absolute inset-0 bg-[radial-gradient(55%_60%_at_68%_50%,rgb(90_169_255/0.10),transparent_70%)]" />
      <div className="relative mx-auto grid max-w-7xl items-center gap-12 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
        <div>
          <h2 id="planet-title" className="font-display text-[clamp(2.2rem,4.6vw,3.6rem)] font-semibold leading-[1.02] tracking-[-0.035em]">
            Your actions show up here.
          </h2>
          <p className="mt-6 max-w-lg text-lg leading-relaxed text-text-2">
            Every verified task sends a pulse of light to the globe from where it happened. It&apos;s the real Earth — NASA&apos;s Blue Marble,
            satellite city lights, clouds from a real day, and the sun exactly where it is now.
          </p>
          <dl className="mt-10 grid max-w-md grid-cols-2 gap-x-8 gap-y-6 border-t border-line pt-8">
            <div>
              <dt className="text-sm text-text-3">Time on the globe</dt>
              <dd className="mt-1 font-display text-xl font-semibold tabular">{time ? `${time} UTC` : "—"}</dd>
            </div>
            <div>
              <dt className="text-sm text-text-3">Sun directly overhead</dt>
              <dd className="mt-1 font-display text-xl font-semibold tabular">{sun ? formatLatLon(sun) : "—"}</dd>
            </div>
            <div>
              <dt className="text-sm text-text-3">Surface imagery</dt>
              <dd className="mt-1 text-[0.9375rem] text-text-2">NASA Blue Marble, 500 m</dd>
            </div>
            <div>
              <dt className="text-sm text-text-3">Clouds</dt>
              <dd className="mt-1 text-[0.9375rem] text-text-2">NOAA-20/21, 29 Nov 2026</dd>
            </div>
          </dl>
          <p className="mt-8 text-sm text-text-3">The pulses on this preview are illustrative. Press Explore for the live sun, full screen.</p>
        </div>
        <div className="relative aspect-square w-full max-w-[680px] justify-self-center lg:justify-self-end">
          <GlobeLazy variant="hero" pulses={pulses} explorable radius={40} />
        </div>
      </div>
    </section>
  );
}

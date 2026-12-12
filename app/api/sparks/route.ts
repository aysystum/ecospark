import { NextResponse } from "next/server";
import { isDemoMode } from "@/lib/env";
import { getServerSupabase } from "@/lib/supabase/server";

/**
 * The living globe's feed (P2 §"Live Activity Sparks").
 *
 * Public by design: a visitor who has not signed up still sees the platform
 * breathing. The RPC returns coarse points only — never an identity — and the
 * join inside it re-checks each member's privacy switch, so opting out hides
 * existing sparks immediately.
 *
 * Shape: { sparks: [{lat, lon, country, kind, category, ageSeconds}], totals }
 * Degrades honestly: no Supabase (demo) or an upstream error returns an empty
 * feed with `offline: true` and a 200, so the globe keeps rendering.
 */


interface Row {
  lat: number | string;
  lon: number | string;
  country: string | null;
  kind: string;
  category: string | null;
  age_seconds: number | string;
}

const DEMO_SEED: { lat: number; lon: number; country: string }[] = [
  { lat: 28.6, lon: 77.2, country: "IN" },
  { lat: 19.1, lon: 72.9, country: "IN" },
  { lat: 51.5, lon: -0.1, country: "GB" },
  { lat: 40.7, lon: -74.0, country: "US" },
  { lat: -33.9, lon: 151.2, country: "AU" },
  { lat: -1.3, lon: 36.8, country: "KE" },
  { lat: -23.5, lon: -46.6, country: "BR" },
  { lat: 35.7, lon: 139.7, country: "JP" },
];

export async function GET() {
  if (isDemoMode) return NextResponse.json(demoFeed());

  const supabase = await getServerSupabase();
  if (!supabase) return NextResponse.json({ ...demoFeed(), offline: true });

  const [feed, totals] = await Promise.all([
    supabase.rpc("recent_sparks", { p_minutes: 15, p_limit: 150 }),
    supabase.rpc("spark_totals", { p_hours: 24 }),
  ]);

  if (feed.error) {
    return NextResponse.json({ sparks: [], totals: null, offline: true }, { status: 200 });
  }

  const sparks = ((feed.data ?? []) as Row[]).map((r) => ({
    lat: Number(r.lat),
    lon: Number(r.lon),
    country: r.country,
    kind: r.kind,
    category: r.category,
    ageSeconds: Number(r.age_seconds),
  }));

  return NextResponse.json(
    { sparks, totals: (totals.data as Record<string, number> | null) ?? null },
    { headers: { "Cache-Control": "public, s-maxage=10, stale-while-revalidate=30" } },
  );
}

/** Demo fixtures so the globe is never knowingly empty on a fresh install. */
function demoFeed() {
  const sparks = DEMO_SEED.map((s, i) => ({
    lat: s.lat,
    lon: s.lon,
    country: s.country,
    kind: i % 4 === 3 ? "duel" : "task",
    category: ["energy", "water", "waste", "transport", "food", "nature", "community"][i % 7],
    ageSeconds: (i * 37) % 600,
  }));
  return {
    sparks,
    totals: { sparks: sparks.length, countries: new Set(DEMO_SEED.map((s) => s.country)).size, tasks: sparks.filter((s) => s.kind === "task").length, duels: sparks.filter((s) => s.kind === "duel").length, window_hours: 24 },
    demo: true,
  };
}

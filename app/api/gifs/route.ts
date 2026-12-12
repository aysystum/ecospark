import { NextResponse } from "next/server";
import { isDemoMode } from "@/lib/env";
import { getServerSupabase } from "@/lib/supabase/server";

/**
 * The message composer's sticker catalog. Admin-curated packs, ordered, with
 * retired packs and stickers filtered out. Cached for a minute at the edge —
 * a pack change reaches every composer within that window.
 */

export interface GifCatalogPack {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  stickers: { id: string; label: string; url: string; tags: string }[];
}

export async function GET() {
  if (isDemoMode) return NextResponse.json({ packs: DEMO_PACKS });

  const supabase = await getServerSupabase();
  if (!supabase) return NextResponse.json({ packs: DEMO_PACKS, offline: true });

  const { data, error } = await supabase.rpc("gif_catalog");
  if (error) {
    if (process.env.NODE_ENV !== "production") console.error("[gifs] catalog refused:", error.message);
    return NextResponse.json({ packs: [], error: "The sticker library didn't load." }, { status: 200 });
  }
  // The RPC returns a jsonb array; a jsonb scalar would arrive as a string.
  const packs = (Array.isArray(data) ? data : []) as GifCatalogPack[];
  return NextResponse.json({ packs });
}

/**
 * A tiny in-bundle fallback so a fresh demo never shows an empty picker. These
 * are brand-drawn SVGs served from /gifs/demo-*.svg (see public/gifs).
 */
const DEMO_PACKS: GifCatalogPack[] = [
  {
    id: "demo-essentials",
    slug: "essentials",
    name: "EcoSpark Essentials",
    description: "The starter reactions.",
    stickers: ["sprout", "leaf", "globe", "spark"].map((id) => ({
      id: `demo-${id}`,
      label: id,
      url: `/gifs/demo-${id}.svg`,
      tags: id,
    })),
  },
];

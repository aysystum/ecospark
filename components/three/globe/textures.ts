"use client";

import { useEffect, useState } from "react";
import * as THREE from "three";
import type { QualityTier } from "@/lib/three/quality";

/**
 * NASA texture ladder (public/textures/earth, built by
 * scripts/build-earth-textures.mjs from GIBS: Blue Marble Next Generation,
 * VIIRS Black Marble, OSM land mask, and one real day of VIIRS clouds).
 *
 * Progressive: the 1K set paints almost instantly, then the tier's set
 * replaces it. Decoding happens off the main thread via ImageBitmap, and
 * textures are cached module-wide so a second globe costs nothing.
 */

export type EarthMaps = { day: THREE.Texture; night: THREE.Texture; clouds: THREE.Texture; water: THREE.Texture };
type Key = keyof EarthMaps;

const BASE = "/textures/earth";
const FIRST: Record<Key, string> = { day: "day-1k.jpg", night: "night-1k.jpg", clouds: "clouds-2k.jpg", water: "water-2k.png" };
// What paints first: 1K is ~0.7 MB all in, 2K only ~0.3 MB more and far less soft.
const PREVIEW: Record<Key, string> = { day: "day-2k.jpg", night: "night-2k.jpg", clouds: "clouds-2k.jpg", water: "water-2k.png" };
export const TIER_MAPS: Record<QualityTier, Record<Key, string>> = {
  low: FIRST,
  medium: { day: "day-2k.jpg", night: "night-2k.jpg", clouds: "clouds-2k.jpg", water: "water-2k.png" },
  // VRAM budget (RGBA8 + mips ≈ 5.3 bytes/px): only the surface — where detail
  // actually reads — gets 8K; lights, clouds and the ocean mask look identical
  // at 4K/2K. Ultra ≈ 300 MB, high ≈ 160 MB, plus ≤ 10 streamed 16K tiles.
  high: { day: "day-4k.jpg", night: "night-4k.jpg", clouds: "clouds-4k.jpg", water: "water-2k.png" },
  ultra: { day: "day-8k.jpg", night: "night-4k.jpg", clouds: "clouds-4k.jpg", water: "water-2k.png" },
};

const cache = new Map<string, Promise<THREE.Texture>>();
let maxAnisotropy = 8;

export function setMaxAnisotropy(n: number) {
  maxAnisotropy = Math.max(1, Math.min(16, n));
}

export function loadTexture(file: string, color: boolean): Promise<THREE.Texture> {
  const url = file.startsWith("/") ? file : `${BASE}/${file}`;
  const hit = cache.get(url);
  if (hit) return hit;
  const p = (async () => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`texture ${url}: ${res.status}`);
    const bitmap = await createImageBitmap(await res.blob(), { imageOrientation: "flipY", premultiplyAlpha: "none", colorSpaceConversion: "none" });
    const tex = new THREE.Texture(bitmap as unknown as HTMLImageElement);
    tex.flipY = false; // already flipped during decode
    tex.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = maxAnisotropy;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  })();
  cache.set(url, p);
  p.catch(() => cache.delete(url));
  return p;
}

/**
 * Free a cached texture's GPU memory and forget it. Streamed tiles call this on
 * eviction; without it, every tile ever viewed stays resident in VRAM. The
 * bitmap is left to GC (another globe may still hold the texture and would
 * re-upload from it).
 */
export function dropTexture(file: string) {
  const url = file.startsWith("/") ? file : `${BASE}/${file}`;
  const hit = cache.get(url);
  if (!hit) return;
  cache.delete(url);
  hit.then((t) => t.dispose()).catch(() => {});
}

const COLOR: Record<Key, boolean> = { day: true, night: true, clouds: false, water: false };

async function loadSet(set: Record<Key, string>): Promise<EarthMaps> {
  const [day, night, clouds, water] = await Promise.all(
    (["day", "night", "clouds", "water"] as Key[]).map((k) => loadTexture(set[k], COLOR[k])),
  );
  return { day, night, clouds, water };
}

/** Returns the best maps loaded so far for the tier; null until the preview set lands. */
export function useEarthTextures(tier: QualityTier): EarthMaps | null {
  const [maps, setMaps] = useState<EarthMaps | null>(null);
  useEffect(() => {
    let live = true;
    const first = tier === "low" ? FIRST : PREVIEW;
    loadSet(first)
      .then((m) => {
        if (!live) return;
        setMaps((cur) => cur ?? m);
        if (tier === "low" || tier === "medium") return;
        return loadSet(TIER_MAPS[tier]).then((hi) => live && setMaps(hi));
      })
      .catch((e) => console.warn("[globe] texture load failed", e));
    return () => {
      live = false;
    };
  }, [tier]);
  return maps;
}

/** NASA Deep Star Maps 2020, tone-mapped to 8-bit (scripts/build-starmap.mjs). */
export function useStarMap(tier: QualityTier): THREE.Texture | null {
  const [tex, setTex] = useState<THREE.Texture | null>(null);
  useEffect(() => {
    let live = true;
    // The 4K map already resolves single stars at any on-screen size we use.
    const file = "/textures/sky/stars-4k.jpg";
    void tier;
    loadTexture(file, true)
      .then((t) => live && setTex(t))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [tier]);
  return tex;
}

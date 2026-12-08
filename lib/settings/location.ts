/**
 * Coarse home location (§19.1). `profiles.home_lat/home_lon` are numeric(4,1):
 * one decimal place is roughly 11 km at the equator — enough to place a light
 * on the globe, never enough to find a house. Coordinates are rounded in the
 * browser before they are sent anywhere, and again on the server.
 */

export interface CoarseLocation {
  lat: number;
  lon: number;
}

/** About 11 km per 0.1° of latitude. Used in the privacy copy. */
export const COARSE_PRECISION_KM = 11;

function round1(v: number): number {
  // Avoid -0 so "0.0° N" never renders as "-0.0".
  const r = Math.round(v * 10) / 10;
  return Object.is(r, -0) ? 0 : r;
}

/** Clamp to the globe and round to one decimal place. Returns null for non-finite input. */
export function coarsenLocation(loc: { lat: number; lon: number } | null | undefined): CoarseLocation | null {
  if (!loc || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lon)) return null;
  const lat = Math.max(-90, Math.min(90, loc.lat));
  // Wrap longitude into [-180, 180] so a map click past the antimeridian still lands.
  let lon = ((((loc.lon + 180) % 360) + 360) % 360) - 180;
  if (lon === -180 && loc.lon > 0) lon = 180;
  return { lat: round1(lat), lon: round1(lon) };
}

/** "12.9° N, 77.6° E" — always one decimal, so the shown precision is the stored precision. */
export function formatCoarseLocation(loc: CoarseLocation): string {
  const ns = loc.lat >= 0 ? "N" : "S";
  const ew = loc.lon >= 0 ? "E" : "W";
  return `${Math.abs(loc.lat).toFixed(1)}° ${ns}, ${Math.abs(loc.lon).toFixed(1)}° ${ew}`;
}

/** Equirectangular projection into a 0..1 box (x from the antimeridian, y from the north pole). */
export function projectEquirect(loc: CoarseLocation): { x: number; y: number } {
  return { x: (loc.lon + 180) / 360, y: (90 - loc.lat) / 180 };
}

/** Inverse of projectEquirect, coarsened. */
export function unprojectEquirect(x: number, y: number): CoarseLocation {
  return coarsenLocation({ lat: 90 - Math.max(0, Math.min(1, y)) * 180, lon: Math.max(0, Math.min(1, x)) * 360 - 180 })!;
}

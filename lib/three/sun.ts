/**
 * Solar position and Earth orientation — pure, deterministic, tested.
 *
 * Low-precision solar ephemeris (Astronomical Almanac, accurate to ~0.01°
 * for 1950–2050) plus Greenwich mean sidereal time. Good enough that the
 * globe's terminator and city lights match the real world to within a few
 * kilometres at any moment.
 *
 * Coordinate convention — identical to three.js SphereGeometry's UV layout,
 * so an equirectangular texture lines up with no offset:
 *   phi   = (lon + 180)°,  theta = (90 − lat)°
 *   x = −cos(phi)·sin(theta),  y = cos(theta),  z = sin(phi)·sin(theta)
 * so lon 0 → +X, lon 90°E → −Z, lon 90°W → +Z, north pole → +Y.
 */

const DEG = Math.PI / 180;

export interface LatLon {
  lat: number;
  lon: number;
}

export function julianDate(date: Date): number {
  return date.getTime() / 86_400_000 + 2_440_587.5;
}

function norm360(d: number) {
  return ((d % 360) + 360) % 360;
}

function norm180(d: number) {
  const x = norm360(d);
  return x > 180 ? x - 360 : x;
}

/** Sun's apparent right ascension and declination, degrees. */
export function solarEquatorial(date: Date): { ra: number; dec: number; eclipticLon: number } {
  const n = julianDate(date) - 2_451_545.0;
  const L = norm360(280.46 + 0.9856474 * n);
  const g = norm360(357.528 + 0.9856003 * n) * DEG;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG;
  const epsilon = (23.439 - 0.0000004 * n) * DEG;
  const ra = Math.atan2(Math.cos(epsilon) * Math.sin(lambda), Math.cos(lambda)) / DEG;
  const dec = Math.asin(Math.sin(epsilon) * Math.sin(lambda)) / DEG;
  return { ra: norm360(ra), dec, eclipticLon: lambda / DEG };
}

/** Greenwich mean sidereal time, degrees. */
export function gmst(date: Date): number {
  const n = julianDate(date) - 2_451_545.0;
  return norm360(280.46061837 + 360.98564736629 * n);
}

/** The point on Earth where the sun is directly overhead. */
export function subsolarPoint(date: Date): LatLon {
  const { ra, dec } = solarEquatorial(date);
  return { lat: dec, lon: norm180(ra - gmst(date)) };
}

export function latLonToXYZ(lat: number, lon: number, radius = 1): [number, number, number] {
  const phi = (lon + 180) * DEG;
  const theta = (90 - lat) * DEG;
  return [-radius * Math.cos(phi) * Math.sin(theta), radius * Math.cos(theta), radius * Math.sin(phi) * Math.sin(theta)];
}

export function xyzToLatLon(x: number, y: number, z: number): LatLon {
  const r = Math.hypot(x, y, z) || 1;
  const lat = 90 - Math.acos(Math.max(-1, Math.min(1, y / r))) / DEG;
  // Invert phi from x = −cos(phi)·s, z = sin(phi)·s.
  const phi = Math.atan2(z, -x) / DEG;
  return { lat, lon: norm180(phi - 180) };
}

/** Unit vector toward the sun in the Earth-fixed frame above. */
export function sunDirection(date: Date): [number, number, number] {
  const s = subsolarPoint(date);
  return latLonToXYZ(s.lat, s.lon, 1);
}

/** Sun elevation (degrees) above the horizon at a location — for the terminator UI. */
export function solarElevation(date: Date, at: LatLon): number {
  const [sx, sy, sz] = sunDirection(date);
  const [px, py, pz] = latLonToXYZ(at.lat, at.lon, 1);
  return Math.asin(Math.max(-1, Math.min(1, sx * px + sy * py + sz * pz))) / DEG;
}

export function formatLatLon({ lat, lon }: LatLon): string {
  const la = `${Math.abs(lat).toFixed(1)}°${lat >= 0 ? "N" : "S"}`;
  const lo = `${Math.abs(lon).toFixed(1)}°${lon >= 0 ? "E" : "W"}`;
  return `${la}, ${lo}`;
}

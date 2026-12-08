import { describe, expect, it } from "vitest";
import { gmst, latLonToXYZ, solarElevation, solarEquatorial, subsolarPoint, sunDirection, xyzToLatLon } from "@/lib/three/sun";

describe("solar ephemeris", () => {
  it("declination ≈ 0 at the March 2026 equinox (20 Mar 14:46 UTC)", () => {
    expect(Math.abs(solarEquatorial(new Date("2026-03-20T14:46:00Z")).dec)).toBeLessThan(0.05);
  });

  it("declination ≈ +23.44° at the June 2026 solstice (21 Jun 08:24 UTC)", () => {
    expect(solarEquatorial(new Date("2026-06-21T08:24:00Z")).dec).toBeCloseTo(23.44, 1);
  });

  it("declination ≈ −23.44° at the December 2026 solstice (21 Dec 20:50 UTC)", () => {
    expect(solarEquatorial(new Date("2026-12-21T20:50:00Z")).dec).toBeCloseTo(-23.44, 1);
  });

  it("subsolar longitude is within the equation of time of 0° at 12:00 UTC", () => {
    for (const d of ["2026-02-11", "2026-05-14", "2026-07-26", "2026-11-03"]) {
      // The equation of time never exceeds ~16.5 minutes ≈ 4.1°.
      expect(Math.abs(subsolarPoint(new Date(`${d}T12:00:00Z`)).lon)).toBeLessThan(4.2);
    }
  });

  it("GMST advances one sidereal day faster than the clock", () => {
    const a = gmst(new Date("2026-01-01T00:00:00Z"));
    const b = gmst(new Date("2026-01-02T00:00:00Z"));
    expect(((b - a + 360) % 360)).toBeCloseTo(0.9856, 2);
  });
});

describe("coordinate frame (matches three.js SphereGeometry UVs)", () => {
  it("places the prime meridian on +X, 90°E on −Z and the pole on +Y", () => {
    const [x0, , z0] = latLonToXYZ(0, 0);
    expect(x0).toBeCloseTo(1);
    expect(z0).toBeCloseTo(0);
    expect(latLonToXYZ(0, 90)[2]).toBeCloseTo(-1);
    expect(latLonToXYZ(90, 0)[1]).toBeCloseTo(1);
  });

  it("round-trips lat/lon through XYZ", () => {
    for (const [lat, lon] of [[12.97, 77.59], [-33.9, 18.4], [51.5, -0.12], [-89, 179], [0, -179.9]]) {
      const p = xyzToLatLon(...latLonToXYZ(lat, lon));
      expect(p.lat).toBeCloseTo(lat, 6);
      expect(p.lon).toBeCloseTo(lon, 6);
    }
  });

  it("sun direction is a unit vector", () => {
    const [x, y, z] = sunDirection(new Date("2026-12-02T10:00:00Z"));
    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 10);
  });

  it("the sun is up at noon in Bengaluru and down at midnight", () => {
    // 12:00 IST = 06:30 UTC.
    expect(solarElevation(new Date("2026-12-02T06:30:00Z"), { lat: 12.97, lon: 77.59 })).toBeGreaterThan(50);
    expect(solarElevation(new Date("2026-12-02T18:30:00Z"), { lat: 12.97, lon: 77.59 })).toBeLessThan(-50);
  });
});

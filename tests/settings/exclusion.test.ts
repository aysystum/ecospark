import { describe, expect, it } from "vitest";
import { EXCLUSION_OPTIONS, exclusionEnd, exclusionToStored, parseExclusion, wouldShorten } from "@/lib/settings/exclusion";

const NOW = Date.parse("2026-12-03T10:00:00.000Z");
const DAY = 864e5;

describe("parseExclusion", () => {
  it("reads empty, expired, active and permanent values", () => {
    expect(parseExclusion(null, NOW)).toEqual({ state: "none" });
    expect(parseExclusion("", NOW)).toEqual({ state: "none" });
    expect(parseExclusion("2026-12-01T00:00:00Z", NOW)).toEqual({ state: "none" });
    expect(parseExclusion("garbage", NOW)).toEqual({ state: "none" });
    expect(parseExclusion("2026-12-10T10:00:00Z", NOW)).toEqual({ state: "active", until: Date.parse("2026-12-10T10:00:00Z") });
    expect(parseExclusion("infinity", NOW)).toEqual({ state: "permanent" });
  });
});

describe("exclusionEnd", () => {
  it("adds the period to now, and never ends for permanent", () => {
    expect(exclusionEnd("24h", NOW)).toBe(NOW + DAY);
    expect(exclusionEnd("7d", NOW)).toBe(NOW + 7 * DAY);
    expect(exclusionEnd("30d", NOW)).toBe(NOW + 30 * DAY);
    expect(exclusionEnd("permanent", NOW)).toBe(Number.POSITIVE_INFINITY);
  });

  it("offers the four periods from the spec, shortest first", () => {
    expect(EXCLUSION_OPTIONS.map((o) => o.id)).toEqual(["24h", "7d", "30d", "permanent"]);
  });
});

describe("wouldShorten — an exclusion can be extended, never shortened", () => {
  const thirtyDays = { state: "active" as const, until: NOW + 30 * DAY };

  it("allows any period when nothing is active", () => {
    for (const o of EXCLUSION_OPTIONS) expect(wouldShorten({ state: "none" }, o.id, NOW)).toBe(false);
  });

  it("refuses periods that end before the current one", () => {
    expect(wouldShorten(thirtyDays, "24h", NOW)).toBe(true);
    expect(wouldShorten(thirtyDays, "7d", NOW)).toBe(true);
  });

  it("allows re-choosing the same period later, which extends it", () => {
    expect(wouldShorten(thirtyDays, "30d", NOW + DAY)).toBe(false);
    expect(wouldShorten(thirtyDays, "permanent", NOW)).toBe(false);
  });

  it("treats permanent as final", () => {
    for (const o of EXCLUSION_OPTIONS) expect(wouldShorten({ state: "permanent" }, o.id, NOW)).toBe(true);
  });
});

describe("exclusionToStored", () => {
  it("serialises like Postgres timestamptz", () => {
    expect(exclusionToStored(NOW)).toBe("2026-12-03T10:00:00.000Z");
    expect(exclusionToStored(Number.POSITIVE_INFINITY)).toBe("infinity");
    expect(parseExclusion(exclusionToStored(exclusionEnd("permanent", NOW)), NOW)).toEqual({ state: "permanent" });
  });
});

import { describe, expect, it } from "vitest";
import { friendlyError } from "@/lib/settings/errors";
import { coarsenLocation, formatCoarseLocation, projectEquirect, unprojectEquirect } from "@/lib/settings/location";
import { dayKey, dayLabel, formatClock, formatDate, formatDateTime, isValidTimeZone, offsetLabel, previousDayKey } from "@/lib/settings/time";

describe("coarse location", () => {
  it("rounds to one decimal place (≈11 km), like numeric(4,1)", () => {
    expect(coarsenLocation({ lat: 12.9716, lon: 77.5946 })).toEqual({ lat: 13, lon: 77.6 });
    expect(coarsenLocation({ lat: -33.8688, lon: 151.2093 })).toEqual({ lat: -33.9, lon: 151.2 });
  });

  it("clamps latitude, wraps longitude and never produces -0", () => {
    expect(coarsenLocation({ lat: 95, lon: 190 })).toEqual({ lat: 90, lon: -170 });
    expect(coarsenLocation({ lat: -0.01, lon: -0.04 })).toEqual({ lat: 0, lon: 0 });
    expect(coarsenLocation({ lat: 0, lon: 180 })).toEqual({ lat: 0, lon: 180 });
  });

  it("returns null for missing or non-finite input", () => {
    expect(coarsenLocation(null)).toBeNull();
    expect(coarsenLocation({ lat: Number.NaN, lon: 1 })).toBeNull();
  });

  it("formats with hemispheres", () => {
    expect(formatCoarseLocation({ lat: 13, lon: 77.6 })).toBe("13.0° N, 77.6° E");
    expect(formatCoarseLocation({ lat: -33.9, lon: -70.6 })).toBe("33.9° S, 70.6° W");
  });

  it("round-trips through the map projection", () => {
    const loc = { lat: 51.5, lon: -0.1 };
    const { x, y } = projectEquirect(loc);
    expect(unprojectEquirect(x, y)).toEqual(loc);
    expect(unprojectEquirect(0.5, 0.5)).toEqual({ lat: 0, lon: 0 });
  });
});

describe("time formatting", () => {
  const NOW = Date.parse("2026-12-03T06:00:00.000Z");

  it("keys and labels days in the given zone", () => {
    expect(dayKey(NOW, "Asia/Kolkata")).toBe("2026-12-03");
    expect(dayKey(NOW, "America/Los_Angeles")).toBe("2026-12-02");
    expect(previousDayKey("2026-03-01")).toBe("2026-02-28");
    expect(previousDayKey("2027-01-01")).toBe("2026-12-31");
    expect(dayLabel("2026-12-01", "2026-12-03")).toBe("Tuesday 1 December");
  });

  it("formats clocks and dates without locale surprises", () => {
    expect(formatClock(Date.parse("2026-12-03T00:05:00Z"), "UTC")).toBe("12:05 am");
    expect(formatClock(Date.parse("2026-12-03T13:42:00Z"), "UTC")).toBe("1:42 pm");
    expect(formatClock(Date.parse("2026-12-03T12:00:00Z"), "UTC")).toBe("12:00 pm");
    expect(formatDate(NOW, "Asia/Kolkata")).toBe("3 December 2026");
    expect(formatDateTime(NOW, "Asia/Kolkata")).toBe("Thursday 3 December 2026 at 11:30 am");
  });

  it("labels UTC offsets", () => {
    expect(offsetLabel("Asia/Kolkata", NOW)).toBe("GMT+5:30");
    expect(offsetLabel("UTC", NOW)).toBe("GMT");
    expect(offsetLabel("America/St_Johns", NOW)).toBe("GMT−3:30");
  });

  it("validates zones and falls back to UTC for bad ones", () => {
    expect(isValidTimeZone("Europe/Lisbon")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus_Mons")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
    expect(dayKey(NOW, "Mars/Olympus_Mons")).toBe("2026-12-03");
  });
});

describe("friendlyError", () => {
  it("turns database codes into instructions", () => {
    expect(friendlyError("username_taken")).toMatch(/Try another/);
    expect(friendlyError("username_change_cooldown")).toMatch(/30 days/);
    expect(friendlyError("insufficient_funds", { cost: 2500 })).toMatch(/2,500 Spark/);
    expect(friendlyError("self_exclusion_cannot_shorten")).toMatch(/extend it, but not shorten/);
  });

  it("falls back to a generic retry message", () => {
    expect(friendlyError("something odd")).toMatch(/Try again/);
    expect(friendlyError(null, {}, "Custom")).toBe("Custom");
  });
});

import { describe, expect, it } from "vitest";
import { applySettingsPatch, deepMerge, DEFAULT_SETTINGS, normalizeSettings } from "@/lib/settings/defaults";

describe("normalizeSettings", () => {
  it("fills a missing document with defaults", () => {
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings("nonsense")).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings([])).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps valid leaves and replaces invalid ones individually", () => {
    const s = normalizeSettings({
      privacy: { visibility: "private", leaderboard: "nope", locationLight: true },
      notifications: { streak: { email: false, push: 1 } },
      motion: "reduced",
      arena: { sessionReminderMinutes: 20 },
      graphics: "high",
    });
    expect(s.privacy).toEqual({ visibility: "private", leaderboard: true, locationLight: true });
    expect(s.notifications.streak).toEqual({ inApp: true, email: false, push: true });
    expect(s.motion).toBe("reduced");
    expect(s.arena.sessionReminderMinutes).toBe(60);
    expect(s.graphics).toEqual({ no3d: false });
  });

  it("forces account and security notices on, whatever is stored", () => {
    const s = normalizeSettings({ notifications: { system: { inApp: false, email: false, push: true } } });
    expect(s.notifications.system).toEqual({ inApp: true, email: true, push: true });
  });

  it("ignores keys owned by other features", () => {
    const s = normalizeSettings({ theme: "ember", quality: "ultra" }) as unknown as Record<string, unknown>;
    expect(s.theme).toBeUndefined();
  });
});

describe("deepMerge", () => {
  it("merges objects recursively and replaces everything else", () => {
    const base = { a: { b: 1, c: { d: 2 } }, list: [1, 2], keep: true };
    const merged = deepMerge(base, { a: { c: { e: 3 } }, list: [9] });
    expect(merged).toEqual({ a: { b: 1, c: { d: 2, e: 3 } }, list: [9], keep: true });
  });

  it("does not mutate its inputs", () => {
    const base = { a: { b: 1 } };
    const patch = { a: { c: 2 } };
    deepMerge(base, patch);
    expect(base).toEqual({ a: { b: 1 } });
    expect(patch).toEqual({ a: { c: 2 } });
  });

  it("skips undefined values and lets null replace", () => {
    expect(deepMerge({ a: 1, b: 2 }, { a: undefined, b: null })).toEqual({ a: 1, b: null });
  });
});

describe("applySettingsPatch", () => {
  it("applies a nested patch without touching siblings", () => {
    const next = applySettingsPatch(DEFAULT_SETTINGS, { notifications: { task: { email: true } }, privacy: { visibility: "followers" } });
    expect(next.notifications.task).toEqual({ inApp: true, email: true, push: true });
    expect(next.notifications.streak).toEqual(DEFAULT_SETTINGS.notifications.streak);
    expect(next.privacy).toEqual({ ...DEFAULT_SETTINGS.privacy, visibility: "followers" });
    expect(DEFAULT_SETTINGS.privacy.visibility).toBe("public");
  });
});

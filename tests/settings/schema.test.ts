import { describe, expect, it } from "vitest";
import {
  deletionSchema,
  fieldIssues,
  firstIssue,
  profileSchema,
  selfExclusionSchema,
  settingsPatchSchema,
  usernameChangeSchema,
} from "@/lib/settings/schema";

const valid = {
  displayName: "  Riya  ",
  bio: "Balcony gardener.",
  country: "in",
  timezone: "Asia/Kolkata",
  home: { lat: 12.9716, lon: 77.5946 },
  interests: ["water", "transport", "water"],
  dailyGoal: 3,
  companion: "rill",
};

describe("profileSchema", () => {
  it("accepts a complete profile and normalises it", () => {
    const r = profileSchema.safeParse(valid);
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.displayName).toBe("Riya");
    expect(r.data.country).toBe("IN");
    // Coarsened to numeric(4,1) before it ever reaches the database.
    expect(r.data.home).toEqual({ lat: 13, lon: 77.6 });
    expect(r.data.interests).toEqual(["water", "transport"]);
  });

  it("allows an empty display name, country and home location", () => {
    const r = profileSchema.safeParse({ ...valid, displayName: "", country: "", home: null });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.home).toBeNull();
  });

  it.each([
    ["displayName", "x".repeat(41), /40 characters/],
    ["displayName", "two\nlines", /one line/],
    ["bio", "y".repeat(281), /280 characters/],
    ["country", "ZZ", /country from the list/],
    ["timezone", "Mars/Olympus_Mons", /timezone from the list/],
    ["interests", [], /at least one interest/],
    ["interests", ["energy", "crypto"], /./],
    ["dailyGoal", 2, /1, 3 or 6/],
    ["companion", "dragon", /four companions/],
  ])("rejects a bad %s with a message that says how to fix it", (field, value, message) => {
    const r = profileSchema.safeParse({ ...valid, [field]: value });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(fieldIssues(r.error)[field]).toMatch(message);
      expect(firstIssue(r.error)).toMatch(message);
    }
  });

  it("rejects coordinates off the globe", () => {
    expect(profileSchema.safeParse({ ...valid, home: { lat: 91, lon: 0 } }).success).toBe(false);
    expect(profileSchema.safeParse({ ...valid, home: { lat: 0, lon: -181 } }).success).toBe(false);
  });

  it("keeps line breaks in a bio but collapses long runs", () => {
    const r = profileSchema.safeParse({ ...valid, bio: "one\n\n\n\n\ntwo" });
    expect(r.success && r.data.bio).toBe("one\n\ntwo");
  });
});

describe("settingsPatchSchema", () => {
  it("accepts deep partial patches", () => {
    expect(settingsPatchSchema.safeParse({ privacy: { visibility: "followers" } }).success).toBe(true);
    expect(settingsPatchSchema.safeParse({ notifications: { streak: { email: false } } }).success).toBe(true);
    expect(settingsPatchSchema.safeParse({ motion: "reduced", graphics: { no3d: true } }).success).toBe(true);
    expect(settingsPatchSchema.safeParse({ arena: { sessionReminderMinutes: 30 } }).success).toBe(true);
  });

  it.each<[unknown, string]>([
    [{}, "an empty patch"],
    [{ theme: "ember" }, "an unknown section"],
    [{ privacy: { stalkers: true } }, "an unknown privacy key"],
    [{ privacy: { visibility: "everyone" } }, "an unknown visibility"],
    [{ notifications: { gossip: { email: true } } }, "an unknown topic"],
    [{ notifications: { task: { sms: true } } }, "an unknown channel"],
    [{ notifications: { task: { email: "yes" } } }, "a non-boolean toggle"],
    [{ motion: "fast" }, "an unknown motion preference"],
    [{ arena: { sessionReminderMinutes: 20 } }, "an unlisted reminder interval"],
  ])("rejects %j (%s)", (patch) => {
    expect(settingsPatchSchema.safeParse(patch).success).toBe(false);
  });

  it("refuses to switch off account and security notices", () => {
    const r = settingsPatchSchema.safeParse({ notifications: { system: { email: false } } });
    expect(r.success).toBe(false);
    if (!r.success) expect(firstIssue(r.error)).toMatch(/always arrive/);
    expect(settingsPatchSchema.safeParse({ notifications: { system: { push: true } } }).success).toBe(true);
  });
});

describe("usernameChangeSchema", () => {
  it("lowercases and trims", () => {
    const r = usernameChangeSchema.safeParse({ username: "  Riya_Grows2 " });
    expect(r.success && r.data.username).toBe("riya_grows2");
  });

  it.each(["ab", "1sprout", "has-dash", "x".repeat(21)])("rejects %s", (username) => {
    expect(usernameChangeSchema.safeParse({ username }).success).toBe(false);
  });
});

describe("selfExclusionSchema", () => {
  it("accepts the phrase in any case", () => {
    expect(selfExclusionSchema.safeParse({ period: "7d", confirm: "  Exclude Me " }).success).toBe(true);
  });

  it("rejects the wrong phrase or period", () => {
    const wrong = selfExclusionSchema.safeParse({ period: "7d", confirm: "yes" });
    expect(wrong.success).toBe(false);
    if (!wrong.success) expect(firstIssue(wrong.error)).toMatch(/exclude me/);
    expect(selfExclusionSchema.safeParse({ period: "1h", confirm: "exclude me" }).success).toBe(false);
  });
});

describe("deletionSchema", () => {
  it("requires the account's own username", () => {
    const schema = deletionSchema("riya_grows");
    expect(schema.safeParse({ confirm: "RIYA_GROWS" }).success).toBe(true);
    const r = schema.safeParse({ confirm: "riya" });
    expect(r.success).toBe(false);
    if (!r.success) expect(firstIssue(r.error)).toMatch(/riya_grows/);
  });
});

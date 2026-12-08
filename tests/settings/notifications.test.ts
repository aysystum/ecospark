import { describe, expect, it } from "vitest";
import {
  countUnread,
  groupByDay,
  matchesFilter,
  NOTIFICATION_FILTERS,
  NOTIFICATION_KINDS,
  notificationHref,
} from "@/lib/settings/notifications";

// 11:30 in Kolkata on Thursday 3 December 2026.
const NOW = Date.parse("2026-12-03T06:00:00.000Z");
const at = (iso: string, id: string) => ({ id, createdAt: iso });

describe("groupByDay", () => {
  it("buckets by the viewer's calendar day, newest first", () => {
    const groups = groupByDay(
      [
        at("2026-12-02T18:00:00Z", "late-yesterday"), // 23:30 IST, 2 Dec
        at("2026-12-02T19:00:00Z", "just-after-midnight"), // 00:30 IST, 3 Dec
        at("2026-11-30T04:00:00Z", "monday"),
        at("2026-12-03T05:59:00Z", "this-morning"),
      ],
      "Asia/Kolkata",
      NOW,
    );
    expect(groups.map((g) => g.label)).toEqual(["Today", "Yesterday", "Monday 30 November"]);
    expect(groups[0].items.map((i) => i.id)).toEqual(["this-morning", "just-after-midnight"]);
    expect(groups[1].items.map((i) => i.id)).toEqual(["late-yesterday"]);
  });

  it("puts the same instant on different days in different zones", () => {
    // 20:00 UTC: noon on the 3rd in Los Angeles, 01:30 on the 4th in Kolkata.
    const now = Date.parse("2026-12-03T20:00:00.000Z");
    const item = [at("2026-12-03T10:00:00Z", "x")];
    expect(groupByDay(item, "America/Los_Angeles", now)[0].label).toBe("Today");
    expect(groupByDay(item, "Asia/Kolkata", now)[0].label).toBe("Yesterday");
  });

  it("adds the year for notices from another year", () => {
    expect(groupByDay([at("2025-12-24T12:00:00Z", "x")], "UTC", NOW)[0].label).toBe("Wednesday 24 December 2025");
  });

  it("returns nothing for nothing", () => {
    expect(groupByDay([], "UTC", NOW)).toEqual([]);
  });
});

describe("filters", () => {
  it("covers every kind exactly once outside All", () => {
    const covered = NOTIFICATION_FILTERS.filter((f) => f.id !== "all").flatMap((f) => [...f.kinds]);
    expect([...covered].sort()).toEqual([...NOTIFICATION_KINDS].sort());
  });

  it("files rewards and world events under System", () => {
    expect(matchesFilter("reward", "system")).toBe(true);
    expect(matchesFilter("event", "system")).toBe(true);
    expect(matchesFilter("reward", "task")).toBe(false);
    for (const k of NOTIFICATION_KINDS) expect(matchesFilter(k, "all")).toBe(true);
  });
});

describe("notificationHref", () => {
  it("honours safe same-origin paths", () => {
    expect(notificationHref("system", { href: "/settings#account" })).toBe("/settings#account");
    expect(notificationHref("task", { href: "/tasks?tab=completed" })).toBe("/tasks?tab=completed");
  });

  it("refuses anything that could leave the site", () => {
    expect(notificationHref("task", { href: "//evil.example" })).toBe("/tasks");
    expect(notificationHref("task", { href: "https://evil.example" })).toBe("/tasks");
    expect(notificationHref("task", { href: "/\\evil.example" })).toBe("/tasks");
    expect(notificationHref("task", { href: "javascript:alert(1)" })).toBe("/tasks");
  });

  it("links social notices to the person's profile", () => {
    expect(notificationHref("social", { username: "mossy" })).toBe("/u/mossy");
    expect(notificationHref("social", { username: "../admin" })).toBeNull();
    expect(notificationHref("social", null)).toBeNull();
  });
});

describe("countUnread", () => {
  it("counts unread items", () => {
    expect(countUnread([{ read: false }, { read: true }, { read: false }])).toBe(2);
    expect(countUnread([])).toBe(0);
  });
});

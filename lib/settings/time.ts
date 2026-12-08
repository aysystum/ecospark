/**
 * Deterministic date formatting in the viewer's own timezone.
 *
 * Only numeric parts come from Intl (they are identical across ICU builds);
 * words and punctuation are assembled here. That keeps server-rendered and
 * hydrated text byte-identical — Node and browsers disagree on details such
 * as the narrow no-break space before "PM" — and keeps labels stable in tests.
 */

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export interface ZonedParts {
  year: number;
  /** 1–12 */
  month: number;
  day: number;
  /** 0–23 */
  hour: number;
  minute: number;
  /** 0 = Sunday */
  weekday: number;
}

const partFormatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = partFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      hourCycle: "h23",
    });
    partFormatters.set(timeZone, f);
  }
  return f;
}

/** True if Intl accepts the zone. Postgres and ICU share the IANA database. */
export function isValidTimeZone(tz: string): boolean {
  if (!tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function zonedParts(ms: number, timeZone: string): ZonedParts {
  const tz = isValidTimeZone(timeZone) ? timeZone : "UTC";
  const parts = formatterFor(tz).formatToParts(new Date(ms));
  const get = (t: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const year = get("year");
  const month = get("month");
  const day = get("day");
  // Weekday from the calendar date itself, so it can never disagree with day/month.
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return { year, month, day, hour: get("hour") % 24, minute: get("minute"), weekday };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-12-03" in the given zone — a stable grouping key. */
export function dayKey(ms: number, timeZone: string): string {
  const p = zonedParts(ms, timeZone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** The day before a YYYY-MM-DD key. */
export function previousDayKey(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d - 1));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** "Today", "Yesterday", "Monday 30 November", or with the year when it isn't this year. */
export function dayLabel(key: string, todayKey: string): string {
  if (key === todayKey) return "Today";
  if (key === previousDayKey(todayKey)) return "Yesterday";
  const [y, m, d] = key.split("-").map(Number);
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const base = `${weekday} ${d} ${MONTHS[m - 1]}`;
  return y === Number(todayKey.slice(0, 4)) ? base : `${base} ${y}`;
}

/** "9:42 pm" */
export function formatClock(ms: number, timeZone: string): string {
  const p = zonedParts(ms, timeZone);
  const h12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  return `${h12}:${pad(p.minute)} ${p.hour < 12 ? "am" : "pm"}`;
}

/** "3 December 2026" */
export function formatDate(ms: number, timeZone: string): string {
  const p = zonedParts(ms, timeZone);
  return `${p.day} ${MONTHS[p.month - 1]} ${p.year}`;
}

/** "Dec 2026" — compact month and year, for "member since". */
export function formatMonthYear(ms: number, timeZone: string): string {
  const p = zonedParts(ms, timeZone);
  return `${MONTHS[p.month - 1]} ${p.year}`;
}

/** "3 Dec" */
export function formatShortDate(ms: number, timeZone: string): string {
  const p = zonedParts(ms, timeZone);
  return `${p.day} ${MONTHS_SHORT[p.month - 1]}`;
}

/** "Thursday 3 December 2026 at 9:42 pm" */
export function formatDateTime(ms: number, timeZone: string): string {
  const p = zonedParts(ms, timeZone);
  return `${WEEKDAYS[p.weekday]} ${p.day} ${MONTHS[p.month - 1]} ${p.year} at ${formatClock(ms, timeZone)}`;
}

/** UTC offset label for a zone at an instant: "GMT+5:30", "GMT−3", "GMT". */
export function offsetLabel(timeZone: string, ms: number): string {
  const p = zonedParts(ms, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  const minutes = Math.round((asUtc - Math.floor(ms / 60_000) * 60_000) / 60_000);
  if (minutes === 0) return "GMT";
  const sign = minutes > 0 ? "+" : "−";
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `GMT${sign}${h}${m ? `:${pad(m)}` : ""}`;
}

/** Signed offset in minutes, for sorting a timezone list. */
export function offsetMinutes(timeZone: string, ms: number): number {
  const p = zonedParts(ms, timeZone);
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / 60_000) * 60_000) / 60_000);
}

import "server-only";

import { createHash } from "node:crypto";
import { headers } from "next/headers";

/* ── Rate limiting (§6.3, §10.3, §10.6) ─────────────────────────────────── */

/**
 * Sliding-window limiter. In-memory, so it is per server instance — correct
 * for development and a single region. Production swaps the store for
 * Upstash/Redis or a Postgres table behind the same interface.
 */
const buckets = new Map<string, number[]>();

export interface LimitResult {
  ok: boolean;
  retryAfterSec: number;
  remaining: number;
}

export function rateLimit(key: string, limit: number, windowMs: number): LimitResult {
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) {
    buckets.set(key, hits);
    return { ok: false, retryAfterSec: Math.ceil((windowMs - (now - hits[0])) / 1000), remaining: 0 };
  }
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 50_000) buckets.clear(); // crude memory bound
  return { ok: true, retryAfterSec: 0, remaining: limit - hits.length };
}

export function clearLimit(key: string) {
  buckets.delete(key);
}

export async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "local";
}

/* ── Breached-password check (§10.1) ────────────────────────────────────── */

/**
 * Have I Been Pwned k-anonymity range API: only the first five hex chars of
 * the SHA-1 leave this server, with response padding on. Fails open on
 * network error — availability of signup matters more than this one check.
 */
export async function isPasswordBreached(password: string): Promise<boolean> {
  const sha1 = createHash("sha1").update(password).digest("hex").toUpperCase();
  const prefix = sha1.slice(0, 5);
  const suffix = sha1.slice(5);
  try {
    const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { "Add-Padding": "true", "User-Agent": "EcoSpark-signup" },
      signal: AbortSignal.timeout(2500),
      cache: "no-store",
    });
    if (!res.ok) return false;
    const body = await res.text();
    for (const line of body.split("\n")) {
      const [hash, count] = line.trim().split(":");
      if (hash === suffix && Number(count) > 0) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/* ── Disposable email domains (§10.1) ───────────────────────────────────── */

/**
 * Seed list; the weekly refresh job replaces this with the maintained
 * upstream list stored in app_config.
 */
const DISPOSABLE = new Set([
  "mailinator.com", "guerrillamail.com", "10minutemail.com", "tempmail.com", "temp-mail.org", "yopmail.com",
  "trashmail.com", "sharklasers.com", "getnada.com", "dispostable.com", "throwawaymail.com", "maildrop.cc",
  "fakeinbox.com", "mintemail.com", "mohmal.com", "emailondeck.com", "tempail.com", "burnermail.io",
  "moakt.com", "mailnesia.com", "spamgourmet.com", "33mail.com", "inboxkitten.com", "tempr.email",
]);

export function isDisposableEmail(email: string): boolean {
  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  return DISPOSABLE.has(domain) || [...DISPOSABLE].some((d) => domain.endsWith(`.${d}`));
}

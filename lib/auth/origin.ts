import "server-only";

import { headers } from "next/headers";
import { env } from "@/lib/env";

/**
 * The origin this request actually arrived on.
 *
 * Auth emails must come back to the site the person is using: a link that
 * points at localhost is dead for anyone on the deployed site, and a link that
 * points at production is wrong for someone testing locally. Supabase still
 * has to allow the URL (Authentication → URL Configuration), but the app never
 * guesses it from a build-time constant when the request can tell it.
 */
export async function requestOrigin(): Promise<string> {
  try {
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host");
    if (!host) return env.siteUrl;
    const proto = h.get("x-forwarded-proto") ?? (/^(localhost|127\.0\.0\.1|\[::1\])/.test(host) ? "http" : "https");
    return `${proto}://${host}`;
  } catch {
    return env.siteUrl;
  }
}

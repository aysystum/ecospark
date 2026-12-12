import { clientIp, rateLimit } from "@/lib/auth/guards";

/**
 * Publisher thumbnails, proxied.
 *
 * A lot of publishers serve their images only to a same-site referrer, so an
 * `<img>` pointing straight at their CDN renders as a broken slot in our feed
 * even though the bytes are perfectly fetchable. This route fetches the image
 * server-side (no referrer, a normal UA), re-serves it same-origin, and caches
 * it hard at the edge. It is an *allowlisted proxy*, not an open one: only
 * http(s), never a private host, and only image content types come back.
 */

const MAX_BYTES = 4 * 1024 * 1024;
const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"];

/** Refuse anything that could reach inside the network. */
function safeTarget(raw: string): URL | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === "0.0.0.0" ||
    host === "[::1]"
  ) {
    return null;
  }
  return u;
}

export async function GET(request: Request) {
  const limit = rateLimit(`newsimg:${await clientIp()}`, 120, 60_000);
  if (!limit.ok) return new Response("Too many image requests", { status: 429 });

  const src = new URL(request.url).searchParams.get("src");
  if (!src) return new Response("Missing src", { status: 400 });

  const target = safeTarget(src);
  if (!target) return new Response("Bad src", { status: 400 });

  try {
    const upstream = await fetch(target, {
      signal: AbortSignal.timeout(10_000),
      headers: {
        // No referrer: several CDNs only serve a bare request.
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8",
      },
      cache: "no-store",
    });
    if (!upstream.ok) return new Response("Upstream refused", { status: 502 });

    const type = (upstream.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!ALLOWED_TYPES.includes(type)) return new Response("Not an image", { status: 415 });

    const buf = await upstream.arrayBuffer();
    if (buf.byteLength > MAX_BYTES) return new Response("Too large", { status: 413 });

    return new Response(buf, {
      headers: {
        "content-type": type,
        // Immutable enough at these sizes; a week is plenty for a thumbnail.
        "cache-control": "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400",
        "content-length": String(buf.byteLength),
      },
    });
  } catch {
    return new Response("Upstream unreachable", { status: 502 });
  }
}
